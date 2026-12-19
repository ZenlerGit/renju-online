import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { VOICE_MAX_BYTES, normalizeSiteConfig } from '@renju/core';
import { applyAction, createGame, currentTurn, positionFromMoves, type BalancedOpening, type RuleId } from '@renju/core';
import type { Store } from './db.ts';
import { currentSite, currentSiteVersion, setCurrentSite, summarizeChange, validateSiteConfig } from './site.ts';
import { sharedEngine } from './engine.ts';

/**
 * 管理后台：密码登录 + 站点配置的读写、修改记录、退回。
 *
 * 环境变量：
 * - ADMIN_PASSWORD_HASH：`scrypt$<saltHex>$<hashHex>`（用 scripts/hash-password.ts 生成）；没有它后台登录一律拒绝。
 * - ADMIN_SECRET：签登录凭证用的密钥；没有就随机生成一个存进数据库（重启后仍有效）。
 */

const COOKIE = 'renju_admin';
const TOKEN_TTL_MS = 7 * 24 * 3600_000;
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60_000;

/** 按文件头认音频：mp3 / ogg / wav / m4a */
export function audioKind(b: Buffer): 'mp3' | 'ogg' | 'wav' | 'm4a' | null {
  if (b.length < 12) return null;
  if (b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'mp3';
  if (b.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (b.toString('ascii', 4, 8) === 'ftyp') return 'm4a';
  return null;
}

export type Json = (res: ServerResponse, status: number, body: unknown, headers?: Record<string, string>) => void;

/** 校验密码：hash 形如 scrypt$<saltHex>$<hashHex> */
export function verifyPassword(password: string, hash: string | undefined): boolean {
  if (!hash) return false;
  const m = /^scrypt\$([0-9a-f]+)\$([0-9a-f]+)$/i.exec(hash.trim());
  if (!m) return false;
  const salt = Buffer.from(m[1]!, 'hex');
  const want = Buffer.from(m[2]!, 'hex');
  if (!want.length) return false;
  const got = scryptSync(password.normalize('NFC'), salt, want.length);
  return timingSafeEqual(got, want);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize('NFC'), salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export class Admin {
  private readonly store: Store;
  private readonly secret: Buffer;
  private readonly fails = new Map<string, { count: number; lockedUntil: number }>();

  private readonly voiceDir: string;

  constructor(store: Store, voiceDir = 'voices') {
    this.store = store;
    this.voiceDir = voiceDir;
    let s = process.env.ADMIN_SECRET;
    if (!s) {
      s = store.getMeta('admin_secret') ?? undefined;
      if (!s) {
        s = randomBytes(32).toString('hex');
        store.setMeta('admin_secret', s);
      }
    }
    this.secret = Buffer.from(s, 'utf8');
  }

  private sign(payload: string): string {
    return createHmac('sha256', this.secret).update(payload).digest('base64url');
  }

  /** 凭证：`<过期时间>.<签名>` */
  private makeToken(): string {
    const exp = String(Date.now() + TOKEN_TTL_MS);
    return `${exp}.${this.sign(`admin:${exp}`)}`;
  }

  private checkToken(token: string | undefined): boolean {
    if (!token) return false;
    const [exp, sig] = token.split('.');
    if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
    const want = Buffer.from(this.sign(`admin:${exp}`));
    const got = Buffer.from(sig);
    return got.length === want.length && timingSafeEqual(got, want);
  }

  isAuthed(req: IncomingMessage): boolean {
    return this.checkToken(parseCookies(req)[COOKIE]);
  }

  private readBalanced(rule: RuleId): BalancedOpening[] {
    try {
      const raw = this.store.getMeta(`balanced:${rule}`);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed as BalancedOpening[] : [];
    } catch {
      return [];
    }
  }

  private cookie(req: IncomingMessage, value: string, maxAgeSec: number): string {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return `${COOKIE}=${encodeURIComponent(value)}; Path=/api/manage; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
  }

  /**
   * 处理 /api/manage/* 和 GET /api/site。不是这些路径返回 false。
   * readBody 由调用方提供（限制大小、解析 JSON）。
   */
  async handle(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    ip: string,
    json: Json,
    readBody: (limit: number) => Promise<unknown>,
  ): Promise<boolean> {
    const p = url.pathname;
    const m = req.method;
    if (m === 'GET' && p === '/api/site') {
      // 平衡开局库是空的就先不让选那条规则（库在后台「开局名称」里生成）
      json(res, 200, {
        ...currentSite(),
        balancedCounts: { freestyle: this.readBalanced('freestyle').length, renju: this.readBalanced('renju').length },
        vcfPkCounts: this.readVcfPkCounts(),
      });
      return true;
    }
    if (!p.startsWith('/api/manage/')) return false;

    if (m === 'POST' && p === '/api/manage/login') {
      const now = Date.now();
      const f = this.fails.get(ip);
      if (f && f.lockedUntil > now) {
        json(res, 429, { error: `密码错误次数太多，请 ${Math.ceil((f.lockedUntil - now) / 60_000)} 分钟后再试` });
        return true;
      }
      const hash = process.env.ADMIN_PASSWORD_HASH;
      if (!hash) {
        json(res, 403, { error: '后台没有设置密码，暂时不能登录' });
        return true;
      }
      const body = (await readBody(4096)) as { password?: unknown };
      const pw = typeof body.password === 'string' ? body.password : '';
      if (pw && pw.length <= 200 && verifyPassword(pw, hash)) {
        this.fails.delete(ip);
        json(res, 200, { ok: true }, { 'set-cookie': this.cookie(req, this.makeToken(), TOKEN_TTL_MS / 1000) });
        return true;
      }
      const count = (f?.count ?? 0) + 1; // 锁定结束时 count 已经清零
      const locked = count >= MAX_FAILS;
      this.fails.set(ip, { count: locked ? 0 : count, lockedUntil: locked ? now + LOCK_MS : 0 });
      if (this.fails.size > 10_000) for (const [k, v] of this.fails) if (v.lockedUntil < now && v.count === 0) this.fails.delete(k);
      json(res, locked ? 429 : 401, { error: locked ? '密码错误次数太多，请 10 分钟后再试' : `密码不对（还能再试 ${MAX_FAILS - count} 次）` });
      return true;
    }
    if (m === 'POST' && p === '/api/manage/logout') {
      json(res, 200, { ok: true }, { 'set-cookie': this.cookie(req, '', 0) });
      return true;
    }
    if (m === 'GET' && p === '/api/manage/me') {
      json(res, 200, { authed: this.isAuthed(req), configured: !!process.env.ADMIN_PASSWORD_HASH });
      return true;
    }

    // 以下都要登录
    if (!this.isAuthed(req)) {
      json(res, 401, { error: '请先登录' });
      return true;
    }
    if (m === 'GET' && p === '/api/manage/site') {
      json(res, 200, { config: currentSite(), version: currentSiteVersion() });
      return true;
    }
    if (m === 'GET' && p === '/api/manage/balanced') {
      json(res, 200, {
        counts: { freestyle: this.readBalanced('freestyle').length, renju: this.readBalanced('renju').length },
        range: currentSite().balancedWinrate,
        engineReady: sharedEngine().strongAvailable,
      });
      return true;
    }
    if (m === 'POST' && p === '/api/manage/balanced/generate') {
      const body = (await readBody(4096)) as { rule?: unknown; count?: unknown };
      if (body.rule !== 'freestyle' && body.rule !== 'renju') {
        json(res, 400, { error: '请选择无禁手或有禁手规则' });
        return true;
      }
      const rule = body.rule;
      const count = typeof body.count === 'number' && Number.isInteger(body.count) ? Math.max(1, Math.min(20, body.count)) : 20;
      const engine = sharedEngine();
      if (!engine.strongAvailable) {
        json(res, 503, { error: 'Rapfi 引擎当前不可用，无法生成平衡开局库' });
        return true;
      }
      const range = currentSite().balancedWinrate;
      const pool = this.readBalanced(rule);
      let accepted = 0;
      for (let attempt = 0; attempt < count * 6 && accepted < count; attempt++) {
        const seed = randomBalancedSeed(rule);
        if (!seed) continue;
        try {
          const analysis = await engine.analyze(positionFromMoves(rule, seed), { timeMs: 250, nbest: 1 });
          const best = analysis.candidates[0];
          if (analysis.engine !== 'rapfi' || !best) continue;
          const blackWinrate = seed.length % 2 === 0 ? best.winrate : 1 - best.winrate;
          if (blackWinrate < range.min || blackWinrate > range.max) continue;
          const key = seed.map((p) => `${p.x},${p.y}`).join(';');
          if (pool.some((item) => item.stones.map((p) => `${p.x},${p.y}`).join(';') === key)) continue;
          const id = randomUUID();
          pool.push({ id, name: `平衡开局 ${pool.length + 1}`, stones: seed.map((p, i) => ({ ...p, stone: i % 2 === 0 ? 'black' : 'white' })), blackWinrate, engine: analysis.engine, createdAt: Date.now() });
          accepted++;
        } catch {
          // 不可分析的候选继续抽样。
        }
      }
      this.store.setMeta(`balanced:${rule}`, JSON.stringify(pool));
      json(res, 200, { accepted, count: pool.length, range, engineReady: engine.strongAvailable });
      return true;
    }
    // 快捷语语音：传上来存成文件，返回文件名；配到哪句话上要在“快捷短语”里保存才生效
    if (m === 'POST' && p === '/api/manage/voice') {
      const body = (await readBody(Math.ceil(VOICE_MAX_BYTES * 1.4) + 200)) as { data?: unknown };
      const d = typeof body.data === 'string' ? /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(body.data) : null;
      const bytes = d ? Buffer.from(d[1]!, 'base64') : null;
      const ext = bytes ? audioKind(bytes) : null;
      if (!bytes || !ext) {
        json(res, 400, { error: '只支持 mp3、ogg、wav、m4a 格式的音频' });
        return true;
      }
      if (bytes.length > VOICE_MAX_BYTES) {
        json(res, 400, { error: '语音文件太大了，最多 700 KB（导出成 mp3 一般只有几十 KB）' });
        return true;
      }
      const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`;
      await mkdir(this.voiceDir, { recursive: true });
      await writeFile(join(this.voiceDir, name), bytes);
      json(res, 200, { voice: name });
      return true;
    }
    if (m === 'POST' && p === '/api/manage/room-layout') {
      // 调试台「发布」：{ layout, opening }；「恢复默认」：{ layout: null }
      const body = (await readBody(128 * 1024)) as { layout?: unknown; opening?: unknown } | null;
      const roomLayout = body && body.layout ? { layout: body.layout, opening: body.opening ?? null } : null;
      this.save(res, json, { ...currentSite(), roomLayout }, ip);
      return true;
    }
    if (m === 'PUT' && p === '/api/manage/site') {
      const body = await readBody(512 * 1024);
      const raw = body && typeof body === 'object' && 'config' in body ? (body as { config: unknown }).config : body;
      this.save(res, json, raw, ip);
      return true;
    }
    if (m === 'GET' && p === '/api/manage/feedback') {
      json(res, 200, { feedback: this.store.listFeedback(200) });
      return true;
    }
    if (m === 'GET' && p === '/api/manage/vcf') {
      try {
        const data = await this.getVcfPoolStats();
        json(res, 200, data);
      } catch (e) {
        json(res, 500, { error: e instanceof Error ? e.message : '读取题库失败' });
      }
      return true;
    }
    if (m === 'POST' && p === '/api/manage/vcf/apply') {
      try {
        const body = (await readBody(32 * 1024)) as {
          allocation?: Record<string, Partial<Record<VcfKind, unknown>>>;
          shuffle?: unknown;
        };
        const data = await this.applyVcfAllocation(body?.allocation ?? {}, body?.shuffle === true);
        json(res, 200, data);
      } catch (e) {
        json(res, 400, { error: e instanceof Error ? e.message : '保存分配失败' });
      }
      return true;
    }
    if (m === 'POST' && p === '/api/manage/vcf/pk-counts') {
      try {
        const body = (await readBody(4096)) as { options?: unknown };
        const raw = Array.isArray(body?.options) ? body.options : [];
        const cleaned = [...new Set(raw.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 50))].sort((a, b) => a - b);
        if (cleaned.length === 0 || cleaned.length > 8) {
          json(res, 400, { error: '请保留 1 到 8 个题数选项（每项 1–50 的整数）' });
          return true;
        }
        this.store.setMeta('vcf_pk_counts', JSON.stringify(cleaned));
        json(res, 200, { pkCountOptions: cleaned });
      } catch (e) {
        json(res, 400, { error: e instanceof Error ? e.message : '保存题数选项失败' });
      }
      return true;
    }
    if (m === 'GET' && p === '/api/manage/log') {
      json(res, 200, { log: this.store.listSiteLog(50) });
      return true;
    }
    const logItem = /^\/api\/manage\/log\/(\d+)$/.exec(p);
    if (m === 'GET' && logItem) {
      const row = this.store.getSiteLog(Number(logItem[1]));
      if (!row) json(res, 404, { error: '找不到这条记录' });
      else json(res, 200, { ...row, config: normalizeSiteConfig(row.json), json: undefined });
      return true;
    }
    const revert = /^\/api\/manage\/revert\/(\d+)$/.exec(p);
    if (m === 'POST' && revert) {
      const row = this.store.getSiteLog(Number(revert[1]));
      if (!row) {
        json(res, 404, { error: '找不到这条记录' });
        return true;
      }
      this.save(res, json, normalizeSiteConfig(row.json), ip, `退回到 #${row.id}`);
      return true;
    }
    json(res, 404, { error: 'not found' });
    return true;
  }

  private save(res: ServerResponse, json: Json, raw: unknown, ip: string, prefix?: string): void {
    const check = validateSiteConfig(raw);
    if (!check.ok) return json(res, 400, { error: check.error });
    const before = currentSite();
    const summary = summarizeChange(before, check.config);
    const { version, logId } = this.store.saveSiteConfig(check.config, `后台 ${ip}`, prefix ? `${prefix}：${summary}` : summary);
    setCurrentSite(check.config, version);
    json(res, 200, { ok: true, version, logId, config: check.config });
  }

  private vcfPaths() {
    const here = fileURLToPath(new URL('.', import.meta.url));
    return {
      dataDir: process.env.VCF_DATA_DIR ?? resolve(here, '../../../data/vcf'),
      publicDir: process.env.VCF_PUBLIC_DIR ?? resolve(here, '../../../apps/web/public/vcf'),
      distDir: process.env.VCF_DIST_DIR ?? resolve(here, '../../../apps/web/dist/vcf'),
    };
  }

  private async readVcfAll(): Promise<{ challenge: VcfRawPuzzle[]; practice: VcfRawPuzzle[]; dataDir: string; publicDir: string; distDir: string }> {
    const { dataDir, publicDir, distDir } = this.vcfPaths();
    const cPath = join(dataDir, 'challenge.json');
    const pPath = join(dataDir, 'practice.json');
    if (!existsSync(cPath) && !existsSync(pPath)) {
      throw new Error('未找到 data/vcf/challenge.json 或 practice.json，请先运行 build-vcf-pools.mjs 生成题库');
    }
    const [cRaw, pRaw] = await Promise.all([
      existsSync(cPath) ? readFile(cPath, 'utf8') : Promise.resolve('[]'),
      existsSync(pPath) ? readFile(pPath, 'utf8') : Promise.resolve('[]'),
    ]);
    const challenge = JSON.parse(cRaw) as VcfRawPuzzle[];
    const practice = JSON.parse(pRaw) as VcfRawPuzzle[];
    return {
      challenge: Array.isArray(challenge) ? challenge : [],
      practice: Array.isArray(practice) ? practice : [],
      dataDir,
      publicDir,
      distDir,
    };
  }

  private readVcfPkCounts(): number[] {
    try {
      const raw = this.store.getMeta('vcf_pk_counts');
      if (!raw) return [3, 5, 10];
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [3, 5, 10];
      const cleaned = [...new Set(parsed.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 50))].sort((a, b) => a - b);
      return cleaned.length > 0 ? cleaned : [3, 5, 10];
    } catch {
      return [3, 5, 10];
    }
  }

  private async getVcfPoolStats() {
    const { challenge, practice } = await this.readVcfAll();
    const levels: Record<string, {
      level: number;
      label: string;
      total: number;
      challenge: number;
      practice: number;
      totalKinds: Record<VcfKind, number>;
      challengeKinds: Record<VcfKind, number>;
      practiceKinds: Record<VcfKind, number>;
    }> = {};
    for (let lvl = 1; lvl <= 6; lvl++) {
      levels[String(lvl)] = {
        level: lvl,
        label: VCF_LEVEL_LABELS[lvl] ?? `${lvl} 级`,
        total: 0,
        challenge: 0,
        practice: 0,
        totalKinds: { black_five: 0, white_five: 0, white_forbidden: 0 },
        challengeKinds: { black_five: 0, white_five: 0, white_forbidden: 0 },
        practiceKinds: { black_five: 0, white_five: 0, white_forbidden: 0 },
      };
    }
    for (const item of challenge) {
      const l = levels[String(item.level)];
      const k = normalizeVcfKind(item.kind);
      if (!l) continue;
      l.total += 1;
      l.challenge += 1;
      l.totalKinds[k] += 1;
      l.challengeKinds[k] += 1;
    }
    for (const item of practice) {
      const l = levels[String(item.level)];
      const k = normalizeVcfKind(item.kind);
      if (!l) continue;
      l.total += 1;
      l.practice += 1;
      l.totalKinds[k] += 1;
      l.practiceKinds[k] += 1;
    }
    let savedAllocation: Record<string, Record<VcfKind, number>> | null = null;
    try {
      const raw = this.store.getMeta('vcf_allocation');
      if (raw) savedAllocation = JSON.parse(raw) as Record<string, Record<VcfKind, number>>;
    } catch {
      savedAllocation = null;
    }
    return {
      totalUnique: challenge.length + practice.length,
      challengeCount: challenge.length,
      practiceCount: practice.length,
      levels,
      allocation: savedAllocation,
      pkCountOptions: this.readVcfPkCounts(),
    };
  }

  private async applyVcfAllocation(
    allocation: Record<string, Partial<Record<VcfKind, unknown>>>,
    shuffle: boolean,
  ) {
    const { challenge, practice, dataDir, publicDir, distDir } = await this.readVcfAll();
    const byBucket = new Map<string, { challenge: VcfRawPuzzle[]; practice: VcfRawPuzzle[] }>();
    for (let lvl = 1; lvl <= 6; lvl++) {
      for (const k of VCF_KINDS) {
        byBucket.set(`${lvl}:${k}`, { challenge: [], practice: [] });
      }
    }
    for (const item of challenge) {
      const b = byBucket.get(`${item.level}:${normalizeVcfKind(item.kind)}`);
      if (b) b.challenge.push(item);
    }
    for (const item of practice) {
      const b = byBucket.get(`${item.level}:${normalizeVcfKind(item.kind)}`);
      if (b) b.practice.push(item);
    }

    const nextChallenge: VcfRawPuzzle[] = [];
    const nextPractice: VcfRawPuzzle[] = [];
    const normalizedAlloc: Record<string, Record<VcfKind, number>> = {};
    const manifestLevels: Record<string, {
      level: number;
      label: string;
      challenge: number;
      practice: number;
      challengeKinds: Record<VcfKind, number>;
      practiceKinds: Record<VcfKind, number>;
    }> = {};

    for (let lvl = 1; lvl <= 6; lvl++) {
      const lk = String(lvl);
      normalizedAlloc[lk] = { black_five: 0, white_five: 0, white_forbidden: 0 };
      const cKinds: Record<VcfKind, number> = { black_five: 0, white_five: 0, white_forbidden: 0 };
      const pKinds: Record<VcfKind, number> = { black_five: 0, white_five: 0, white_forbidden: 0 };
      let cCount = 0;
      let pCount = 0;

      for (const k of VCF_KINDS) {
        const b = byBucket.get(`${lvl}:${k}`)!;
        const total = b.practice.length + b.challenge.length;
        const reqRaw = allocation[lk]?.[k];
        const reqNum = reqRaw === undefined ? b.practice.length : Number(reqRaw);
        if (!Number.isInteger(reqNum) || reqNum < 0 || reqNum > total) {
          throw new Error(`${lvl} 级「${VCF_KIND_LABELS[k]}」练习数量必须是 0 到 ${total} 之间的整数`);
        }
        normalizedAlloc[lk]![k] = reqNum;

        const ordered: VcfRawPuzzle[] = shuffle
          ? fisherYatesShuffle([...b.practice, ...b.challenge])
          : [...b.practice, ...b.challenge];

        const pSlice = ordered.slice(0, reqNum).map((item) => ({ ...item, pool: 'practice' as const }));
        const cSlice = ordered.slice(reqNum).map((item) => ({ ...item, pool: 'challenge' as const }));

        nextPractice.push(...pSlice);
        nextChallenge.push(...cSlice);
        pKinds[k] = pSlice.length;
        cKinds[k] = cSlice.length;
        pCount += pSlice.length;
        cCount += cSlice.length;
      }

      manifestLevels[lk] = {
        level: lvl,
        label: VCF_LEVEL_LABELS[lvl] ?? `${lvl} 级`,
        challenge: cCount,
        practice: pCount,
        challengeKinds: cKinds,
        practiceKinds: pKinds,
      };
    }

    const manifest = {
      version: 1,
      generatedAt: new Date().toISOString(),
      totalUnique: nextChallenge.length + nextPractice.length,
      challengeCount: nextChallenge.length,
      practiceCount: nextPractice.length,
      levels: manifestLevels,
    };

    await mkdir(dataDir, { recursive: true });
    await Promise.all([
      writeFile(join(dataDir, 'challenge.json'), JSON.stringify(nextChallenge)),
      writeFile(join(dataDir, 'practice.json'), JSON.stringify(nextPractice)),
      writeFile(join(dataDir, 'allocation.json'), JSON.stringify(normalizedAlloc, null, 2)),
    ]);

    const writeShards = async (dir: string) => {
      await mkdir(dir, { recursive: true });
      const tasks: Promise<void>[] = [
        writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest)),
      ];
      for (let lvl = 1; lvl <= 6; lvl++) {
        const cShard = nextChallenge.filter((x) => x.level === lvl).map(toShardPuzzle);
        const pShard = nextPractice.filter((x) => x.level === lvl).map(toShardPuzzle);
        tasks.push(writeFile(join(dir, `challenge-${lvl}.json`), JSON.stringify(cShard)));
        tasks.push(writeFile(join(dir, `practice-${lvl}.json`), JSON.stringify(pShard)));
      }
      await Promise.all(tasks);
    };

    await writeShards(publicDir);
    if (existsSync(distDir) || existsSync(resolve(distDir, '..'))) {
      await writeShards(distDir);
    }

    this.store.setMeta('vcf_allocation', JSON.stringify(normalizedAlloc));
    return await this.getVcfPoolStats();
  }
}

type VcfKind = 'black_five' | 'white_five' | 'white_forbidden';

interface VcfRawPuzzle {
  id: string;
  level: number;
  depth: number;
  ply?: number;
  side: 'black' | 'white';
  rule?: string;
  kind: string;
  black: string[];
  white: string[];
  title: string;
  hint?: string;
  source: string;
  pool?: 'challenge' | 'practice';
}

const VCF_KINDS: VcfKind[] = ['black_five', 'white_five', 'white_forbidden'];
const VCF_KIND_LABELS: Record<VcfKind, string> = {
  black_five: '黑先VCF',
  white_five: '白先VCF',
  white_forbidden: '白先抓禁',
};
const VCF_LEVEL_LABELS: Record<number, string> = {
  1: '3 手（d=2）',
  2: '5 手（d=3）',
  3: '7 手（d=4）',
  4: '9 手（d=5）',
  5: '11 手（d=6）',
  6: '13 手+（d≥7）',
};

function normalizeVcfKind(kind: string): VcfKind {
  if (kind === 'white_forbidden') return 'white_forbidden';
  if (kind === 'white_five') return 'white_five';
  return 'black_five';
}

function toShardPuzzle(p: VcfRawPuzzle) {
  return {
    id: p.id,
    level: p.level,
    depth: p.depth,
    ply: p.ply ?? p.depth * 2 - 1,
    side: p.side,
    kind: normalizeVcfKind(p.kind),
    black: p.black,
    white: p.white,
    title: p.title,
    hint: p.hint ?? '',
    source: p.source,
  };
}

function fisherYatesShuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i]!;
    a[i] = a[j]!;
    a[j] = tmp;
  }
  return a;
}

/** 生成 3–5 手、中心 7×7 内且按规则合法的随机候选。 */
function randomBalancedSeed(rule: RuleId): { x: number; y: number }[] | null {
  const count = 3 + Math.floor(Math.random() * 3);
  const points: { x: number; y: number }[] = [];
  const game = createGame({
    teamSizes: [1, 1], rule, opening: 'none', firstTeam: 0,
    clock: { gameSeconds: 600, moveSeconds: 60, incrementSeconds: 0 },
    chatMode: 'single', undoLimit: 0, autoStart: false,
  }, [['seed-black'], ['seed-white']], 0);
  let state = game;
  for (let i = 0; i < count; i++) {
    let p: { x: number; y: number } | undefined;
    for (let tries = 0; tries < 40; tries++) {
      const candidate = { x: 4 + Math.floor(Math.random() * 7), y: 4 + Math.floor(Math.random() * 7) };
      if (!points.some((q) => q.x === candidate.x && q.y === candidate.y)) { p = candidate; break; }
    }
    if (!p) return null;
    const turn = currentTurn(state);
    if (!turn) return null;
    try {
      state = applyAction(state, { type: 'move', by: turn.userId, ...p, at: 0 }, false);
    } catch {
      return null;
    }
    if (state.result) return null;
    points.push(p);
  }
  return points;
}
