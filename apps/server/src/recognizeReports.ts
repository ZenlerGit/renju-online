import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { zipSync } from 'fflate';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { RECOGNIZE_IMAGE_MAX, RECOGNIZE_STATUS, type RecognizeReportInput, type RecognizeReportRow, type RecognizeLabel, type RecognizeStatus } from '@renju/core';
import type { AccountService } from './account/routes.ts';
import { clientIp, readJson, router, send, userAgent } from './http.ts';
import { RateLimiter } from './ratelimit.ts';
import { imageKind } from './routes/rooms.ts';

/**
 * 图片识谱「识别不准」的上报：玩家点一个原因，网页把原图和识别结果传上来。
 * 原图存数据目录（文件名是内容的哈希，同一张图只收一次），别的存 recognize_reports 表。
 * 后台看图、标采用 / 误报 / 丢弃、摆正确盘面；采用的打包成训练集下载。
 */

const DAY = 86_400_000;
/** 每个玩家（没有就按网络）每天最多上报几张 */
export const REPORTS_PER_DAY = 20;

const cell = z.number().int().min(0).max(14);
const stone = z.object({ x: cell, y: cell, stone: z.enum(['black', 'white']), n: z.number().int().min(1).max(225).nullable().optional() });
const stones = z.array(stone).max(225);
const short = (n: number) => z.string().max(n);
const grid = z.object({ originX: z.number(), originY: z.number(), spacingX: z.number().positive(), spacingY: z.number().positive() });
const canvas = z.object({ width: z.number().positive(), height: z.number().positive() });
const labelSchema = z.object({ grid: grid.nullable(), canvas: canvas.nullable(), stones }) satisfies z.ZodType<RecognizeLabel>;
const inputSchema = z.object({
  userId: z.string().max(64).optional(),
  reason: z.enum(['count', 'order', 'missing', 'fail']),
  read: z
    .object({
      stones,
      grid: grid.nullable(),
      canvas: canvas.nullable(),
      gridFallback: z.boolean(),
      confidence: z.number(),
      numbered: z.boolean(),
    })
    .nullable(),
  edited: stones.nullable(),
  meta: z.object({ model: short(40), version: short(40), commit: short(40), page: short(120), screen: short(40) }),
}) satisfies z.ZodType<RecognizeReportInput>;

const STATUSES = Object.keys(RECOGNIZE_STATUS) as RecognizeStatus[];

function rowOf(r: Record<string, unknown>): RecognizeReportRow {
  const json = <T>(v: unknown): T | null => (typeof v === 'string' ? (JSON.parse(v) as T) : null);
  return {
    id: Number(r.id),
    at: Number(r.at),
    userId: (r.user_id as string | null) ?? null,
    image: String(r.image),
    reason: r.reason as RecognizeReportRow['reason'],
    read: json(r.read),
    edited: json(r.edited),
    meta: json(r.meta)!,
    status: r.status as RecognizeStatus,
    label: json(r.label),
    ua: (r.ua as string | null) ?? null,
  };
}

/** recognize_reports 表 */
export class RecognizeStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  has(image: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM recognize_reports WHERE image = ?').get(image);
  }

  /** 这个玩家（没有就按网络）从 since 起上报了几张 */
  countSince(who: { userId: string | null; ip: string }, since: number): number {
    const r = who.userId
      ? this.db.prepare('SELECT COUNT(*) AS n FROM recognize_reports WHERE user_id = ? AND at > ?').get(who.userId, since)
      : this.db.prepare('SELECT COUNT(*) AS n FROM recognize_reports WHERE ip = ? AND at > ?').get(who.ip, since);
    return (r as { n: number }).n;
  }

  insert(row: { at: number; userId: string | null; ip: string; ua: string | null; image: string; input: RecognizeReportInput }): void {
    const { input } = row;
    this.db
      .prepare('INSERT INTO recognize_reports (at, user_id, ip, ua, image, reason, read, edited, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.at, row.userId, row.ip, row.ua, row.image, input.reason, input.read ? JSON.stringify(input.read) : null, input.edited ? JSON.stringify(input.edited) : null, JSON.stringify(input.meta));
  }

  list(opts: { status?: RecognizeStatus; reason?: string; limit?: number } = {}): RecognizeReportRow[] {
    const where: string[] = [];
    const args: string[] = [];
    if (opts.status) (where.push('status = ?'), args.push(opts.status));
    if (opts.reason) (where.push('reason = ?'), args.push(opts.reason));
    const sql = `SELECT * FROM recognize_reports ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...args, opts.limit ?? 200) as Record<string, unknown>[]).map(rowOf);
  }

  counts(): Record<RecognizeStatus, number> {
    const out = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<RecognizeStatus, number>;
    for (const r of this.db.prepare('SELECT status, COUNT(*) AS n FROM recognize_reports GROUP BY status').all() as { status: RecognizeStatus; n: number }[]) out[r.status] = r.n;
    return out;
  }

  mark(id: number, status: RecognizeStatus): boolean {
    return this.db.prepare('UPDATE recognize_reports SET status = ? WHERE id = ?').run(status, id).changes > 0;
  }

  /** 后台标的正确答案；null 清掉 */
  setLabel(id: number, label: RecognizeLabel | null): boolean {
    return this.db.prepare('UPDATE recognize_reports SET label = ? WHERE id = ?').run(label ? JSON.stringify(label) : null, id).changes > 0;
  }
}

export class RecognizeReports {
  private readonly store: RecognizeStore;
  private readonly dir: string;
  private readonly account: AccountService;

  constructor(store: RecognizeStore, dir: string, account: AccountService) {
    this.store = store;
    this.dir = dir;
    this.account = account;
  }

  /** 收一条上报；同一张图已经收过就当成功，不再存 */
  async add(input: RecognizeReportInput, bytes: Buffer, who: { userId: string | null; ip: string; ua: string | null }, now = Date.now()): Promise<'ok' | 'dup' | 'limit' | 'bad-image'> {
    const ext = imageKind(bytes);
    if (!ext || bytes.length > RECOGNIZE_IMAGE_MAX) return 'bad-image';
    const image = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`;
    if (this.store.has(image)) return 'dup';
    if (this.store.countSince(who, now - DAY) >= REPORTS_PER_DAY) return 'limit';
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, image), bytes);
    this.store.insert({ at: now, userId: who.userId, ip: who.ip, ua: who.ua, image, input });
    return 'ok';
  }

  /**
   * 采用的打成一个 zip：images/ 下是原图，labels.jsonl 一行一张图。
   * 答案用后台标的；没标就用玩家改过的盘面和识别出的网格；两样都没有的不进训练集，列在 skipped 里。
   */
  async exportZip(): Promise<{ zip: Uint8Array; count: number; skipped: number[] }> {
    const files: Record<string, Uint8Array> = {};
    const lines: string[] = [];
    const skipped: number[] = [];
    for (const r of this.store.list({ status: 'adopted', limit: 100_000 })) {
      const truth: RecognizeLabel | null = r.label ?? (r.edited ? { grid: r.read?.grid ?? null, canvas: r.read?.canvas ?? null, stones: r.edited } : null);
      if (!truth) {
        skipped.push(r.id);
        continue;
      }
      files[`images/${r.image}`] = await readFile(join(this.dir, r.image));
      lines.push(JSON.stringify({ id: r.id, image: `images/${r.image}`, reason: r.reason, ...truth, from: r.label ? 'admin' : 'player', read: r.read, meta: r.meta }));
    }
    files['labels.jsonl'] = new TextEncoder().encode(lines.join('\n') + (lines.length ? '\n' : ''));
    // 图片本身已经压过，不再压
    return { zip: zipSync(files, { level: 0 }), count: lines.length, skipped };
  }

  async image(name: string): Promise<Buffer | null> {
    if (!/^[0-9a-f]{32}\.(webp|jpg|png)$/.test(name)) return null;
    if (!this.store.has(name)) return null;
    return readFile(join(this.dir, name)).catch(() => null);
  }

  /** 玩家上报：multipart，image 是原图，data 是 JSON */
  routes() {
    const ipLimiter = new RateLimiter(60, 60 * 60_000);
    const r = router();
    r.post('/api/recognize/report', bodyLimit({ maxSize: RECOGNIZE_IMAGE_MAX + 256 * 1024, onError: (c) => send(c, 413, { error: 'too-large' }) }), async (c) => {
      if (!ipLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
      const form = await c.req.parseBody().catch(() => null);
      const image = form?.image;
      const data = typeof form?.data === 'string' ? (() => { try { return JSON.parse(form.data as string) as unknown; } catch { return null; } })() : null;
      const input = inputSchema.safeParse(data);
      if (!(image instanceof File) || !input.success) return send(c, 400, { error: 'bad-request' });
      const keyed = c.req.header('x-device-key') ? this.account.authUserId(c.env.incoming) : null;
      const userId = keyed ?? (input.data.userId && /^[\w-]{8,64}$/.test(input.data.userId) ? input.data.userId : null);
      const got = await this.add(input.data, Buffer.from(await image.arrayBuffer()), { userId, ip: clientIp(c), ua: userAgent(c) });
      if (got === 'bad-image') return send(c, 400, { error: 'bad-image' });
      if (got === 'limit') return send(c, 429, { error: 'rate-limit' });
      return send(c, 200, { ok: true });
    });
    return r;
  }

  /** /api/manage/recognize 开头的，挂在后台的登录检查后面 */
  manageRoutes() {
    const r = router();
    r.get('/api/manage/recognize', (c) => {
      const status = STATUSES.find((s) => s === c.req.query('status'));
      const reason = c.req.query('reason') || undefined;
      return send(c, 200, { reports: this.store.list({ status, reason }), counts: this.store.counts() });
    });
    r.get('/api/manage/recognize/image/:name', async (c) => {
      const name = c.req.param('name');
      const b = await this.image(name);
      if (!b) return send(c, 404, { error: 'not-found' });
      const type = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      return new Response(new Uint8Array(b), { headers: { 'content-type': type, 'cache-control': 'private, max-age=86400' } });
    });
    r.post('/api/manage/recognize/mark', async (c) => {
      const body = (await readJson(c)) as { id?: unknown; status?: unknown };
      const status = STATUSES.find((s) => s === body.status);
      if (!Number.isInteger(body.id) || !status) return send(c, 400, { error: 'bad-request' });
      return send(c, 200, { ok: this.store.mark(body.id as number, status) });
    });
    r.post('/api/manage/recognize/label', async (c) => {
      const body = (await readJson(c, 32 * 1024)) as { id?: unknown; label?: unknown };
      const label = body.label === null ? { success: true as const, data: null } : labelSchema.safeParse(body.label);
      if (!Number.isInteger(body.id) || !label.success) return send(c, 400, { error: 'bad-request' });
      return send(c, 200, { ok: this.store.setLabel(body.id as number, label.data) });
    });
    r.get('/api/manage/recognize/export', async (c) => {
      const { zip, count, skipped } = await this.exportZip();
      return new Response(new Blob([new Uint8Array(zip)]), {
        headers: {
          'content-type': 'application/zip',
          'content-disposition': `attachment; filename="recognize-train-${new Date().toISOString().slice(0, 10)}.zip"`,
          'x-count': String(count),
          'x-skipped': skipped.join(','),
        },
      });
    });
    return r;
  }
}
