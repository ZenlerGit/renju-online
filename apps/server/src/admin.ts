import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_FAIR_CONFIG, DEFAULT_MATCH_CONFIG, SPLASH_LIMITS, VOICE_MAX_BYTES, splashKind, normalizeMatch, normalizeNewsInput, normalizeSiteConfig, type HomeConfig } from '@renju/core';
import { applyAction, createGame, currentTurn, positionFromMoves, type BalancedCounts, type BalancedOpening, type RuleId } from '@renju/core';
import type { Store } from './db.ts';
import { balancedCounts, readBalanced } from './balancedPool.ts';
import { readPersona, type PersonaService } from './match/personas.ts';
import { rateSamples } from './match/rate.ts';
import { playerCard } from './match/service.ts';
import { currentSite, currentSiteVersion, setCurrentSite, summarizeChange, validateSiteConfig } from './site.ts';
import { SITE_MODULES, applySiteModules, diffSiteModules, exportSiteModules, parseSiteModules } from './siteModules.ts';
import { sharedEngine } from './engine.ts';
import { debugLogClear, debugLogTail } from './debugAnalyze.ts';
import type { RecognizeReports } from './recognizeReports.ts';
import type { OnlinePlayers } from './online.ts';
import type { EconomyService } from './economy/service.ts';
import type { Mailer } from './account/mail.ts';
import { animError, videoToAnim } from './splashAnim.ts';
import { changeBookPoint, openingBookFile, replaceOpeningBook } from './openingBook.ts';
import type { VcfPool } from './vcfPool.ts';
import type { SanshouPool } from './sanshouPool.ts';
import type { LearnService } from './learn/service.ts';
import { ADOPTED_PERM, learnPerm } from './perms.ts';
import type { CustomPuzzleService } from './customPuzzles.ts';
import { OPENING_IMAGES_MAX, type OpeningImages } from './openingImages.ts';
import { clientIp, readBytes, readJson, router, send, type Ctx } from './http.ts';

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
const TG_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/;

function maskTgToken(token: string): string {
  if (!TG_TOKEN.test(token)) return '';
  return `${token.slice(0, token.indexOf(':') + 4)}…${token.slice(-4)}`;
}

async function tgCall(token: string, method: string, body?: Record<string, unknown>): Promise<unknown> {
  const r = await fetch(`${process.env.TG_API || 'https://api.telegram.org'}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(10_000),
  });
  const d = (await r.json().catch(() => ({}))) as { ok?: boolean; description?: string; result?: unknown };
  if (!d.ok) throw new Error(d.description ? `Telegram：${d.description}` : `Telegram 返回 ${r.status}`);
  return d.result;
}

/** 按文件头认音频：mp3 / ogg / wav / m4a */
export function audioKind(b: Buffer): 'mp3' | 'ogg' | 'wav' | 'm4a' | null {
  if (b.length < 12) return null;
  if (b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0)) return 'mp3';
  if (b.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (b.toString('ascii', 4, 8) === 'ftyp') return 'm4a';
  return null;
}

/** 首页配图：认 png、jpg、webp */
export function imageKind(b: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
export const HOME_IMAGE_MAX_BYTES = 400 * 1024;

/** 给玩家的首页设置：去掉没上架和已经过了下架时间的（没到上架时间的留着，前端按时间显示） */
function publicHome(h: HomeConfig, now: number): HomeConfig {
  return {
    ...h,
    carousel: { ...h.carousel, items: h.carousel.items.filter((x) => x.enabled && !(x.endAt && x.endAt <= now)) },
    quick: h.quick.filter((x) => x.enabled),
  };
}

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

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // 编码不完整的 Cookie 当作没有
    }
  }
  return out;
}

export class Admin {
  private readonly store: Store;
  private readonly secret: Buffer;
  private readonly fails = new Map<string, { count: number; lockedUntil: number }>();

  private readonly voiceDir: string;
  private readonly homeImageDir: string;
  private readonly splashDir: string;
  private readonly vcf: VcfPool;
  private readonly sanshou: SanshouPool;
  private readonly customPuzzles: CustomPuzzleService;
  private readonly learn: LearnService;
  private readonly personas: PersonaService;
  private readonly openingImages: OpeningImages;
  private readonly recognize: RecognizeReports;
  private readonly online: OnlinePlayers;
  private readonly mailer: Mailer;
  private readonly economy: EconomyService;

  constructor(store: Store, vcf: VcfPool, sanshou: SanshouPool, customPuzzles: CustomPuzzleService, learn: LearnService, personas: PersonaService, openingImages: OpeningImages, recognize: RecognizeReports, online: OnlinePlayers, mailer: Mailer, economy: EconomyService, voiceDir = 'voices', homeImageDir = 'home-images', splashDir = 'splash') {
    this.store = store;
    this.economy = economy;
    this.openingImages = openingImages;
    this.homeImageDir = homeImageDir;
    this.splashDir = splashDir;
    this.vcf = vcf;
    this.sanshou = sanshou;
    this.customPuzzles = customPuzzles;
    this.learn = learn;
    this.personas = personas;
    this.recognize = recognize;
    this.online = online;
    this.mailer = mailer;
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

  private isAuthed(c: Ctx): boolean {
    return this.checkToken(parseCookies(c.req.header('cookie'))[COOKIE]);
  }

  private cookie(c: Ctx, value: string, maxAgeSec: number): string {
    const secure = c.req.header('x-forwarded-proto') === 'https' ? '; Secure' : '';
    return `${COOKIE}=${encodeURIComponent(value)}; Path=/api/manage; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
  }

  /** /api/site 和后台的 /api/manage/*；登录、退出、看登没登录以外都要先登录 */
  routes() {
    const r = router();
    r.get('/api/site', async (c) => {
      // 平衡开局库是空的就先不让选那条规则（库在后台「开局名称」里生成）
      const site = currentSite();
      return send(c, 200, {
        ...site,
        match: { ...site.match, bot: DEFAULT_MATCH_CONFIG.bot, botAfterSeconds: DEFAULT_MATCH_CONFIG.botAfterSeconds },
        fair: DEFAULT_FAIR_CONFIG,
        home: publicHome(site.home, Date.now()),
        balancedCounts: balancedCounts(this.store),
        vcfPkCounts: this.readVcfPkCounts(),
      });
    });
    r.post('/api/manage/login', async (c) => {
      const now = Date.now();
      const ip = clientIp(c);
      const f = this.fails.get(ip);
      if (f && f.lockedUntil > now) {
        return send(c, 429, { error: `密码错误次数太多，请 ${Math.ceil((f.lockedUntil - now) / 60_000)} 分钟后再试` });
      }
      const hash = process.env.ADMIN_PASSWORD_HASH;
      if (!hash) {
        return send(c, 403, { error: '后台没有设置密码，暂时不能登录' });
      }
      const body = (await readJson(c, 4096)) as { password?: unknown };
      const pw = typeof body.password === 'string' ? body.password : '';
      if (pw && pw.length <= 200 && verifyPassword(pw, hash)) {
        this.fails.delete(ip);
        return send(c, 200, { ok: true }, { 'set-cookie': this.cookie(c, this.makeToken(), TOKEN_TTL_MS / 1000) });
      }
      const count = (f?.count ?? 0) + 1; // 锁定结束时 count 已经清零
      const locked = count >= MAX_FAILS;
      this.fails.set(ip, { count: locked ? 0 : count, lockedUntil: locked ? now + LOCK_MS : 0 });
      if (this.fails.size > 10_000) for (const [k, v] of this.fails) if (v.lockedUntil < now && v.count === 0) this.fails.delete(k);
      return send(c, locked ? 429 : 401, { error: locked ? '密码错误次数太多，请 10 分钟后再试' : `密码不对（还能再试 ${MAX_FAILS - count} 次）` });
    });
    r.post('/api/manage/logout', async (c) => {
      return send(c, 200, { ok: true }, { 'set-cookie': this.cookie(c, '', 0) });
    });
    r.get('/api/manage/me', async (c) => {
      return send(c, 200, { authed: this.isAuthed(c), configured: !!process.env.ADMIN_PASSWORD_HASH });
    });

    // 以下都要登录
    r.use('/api/manage/*', async (c, next) => {
      if (!this.isAuthed(c)) return send(c, 401, { error: '请先登录' });
      await next();
    });
    r.route('/', this.learn.manageRoutes());
    r.route('/', this.recognize.manageRoutes());
    r.route('/', this.online.manageRoutes());
    r.route('/', this.mailer.manageRoutes());
    r.route('/', this.economy.manageRoutes());
    r.get('/api/manage/site', async (c) => {
      return send(c, 200, { config: currentSite(), version: currentSiteVersion() });
    });
    // 开局库：看现在用的、整份换、改一个打点，都是马上生效
    r.on(['GET', 'PUT'], '/api/manage/opening-book', async (c) => {
      const errors = c.req.method === 'PUT' ? replaceOpeningBook(await readJson(c, 512 * 1024)) : [];
      const now = openingBookFile();
      if (errors.length) return send(c, 400, { error: `${errors.slice(0, 5).join('；')}${errors.length > 5 ? `；还有 ${errors.length - 5} 处` : ''}` });
      return send(c, 200, { file: now?.file ?? null });
    });
    // 开局指南截图：整包 zip 换，马上生效
    r.get('/api/manage/opening-book/imgs', (c) => send(c, 200, { count: this.openingImages.count() }));
    r.post('/api/manage/opening-book/imgs', async (c) => {
      const zip = await readBytes(c, OPENING_IMAGES_MAX);
      if (!zip) return send(c, 400, { error: `文件太大了，最多 ${OPENING_IMAGES_MAX / 1024 / 1024} MB` });
      const r = await this.openingImages.replace(zip);
      return send(c, 'error' in r ? 400 : 200, r);
    });
    r.post('/api/manage/opening-book/point', async (c) => {
      const error = changeBookPoint(await readJson(c, 4096));
      return send(c, error ? 400 : 200, error ? { error } : { file: openingBookFile()!.file });
    });
    r.get('/api/manage/site/modules', async (c) => {
      return send(c, 200, { modules: SITE_MODULES.map((mod) => ({ id: mod.id, name: mod.name, desc: mod.desc })) });
    });
    r.get('/api/manage/site/export', async (c) => {
      const ids = (c.req.query('modules') ?? '').split(',').filter(Boolean);
      if (ids.length === 0 || ids.some((id) => !SITE_MODULES.some((mod) => mod.id === id))) {
        return send(c, 400, { error: '要选哪些模块' });
      }
      return send(c, 200, exportSiteModules(currentSite(), ids));
    });
    r.post('/api/manage/site/import/diff', async (c) => {
      const parsed = parseSiteModules(await readJson(c, 2 * 1024 * 1024));
      if (!parsed.ok) {
        return send(c, 400, { error: parsed.error });
      }
      return send(c, 200, { modules: diffSiteModules(currentSite(), parsed.modules) });
    });
    r.post('/api/manage/site/import/apply', async (c) => {
      const body = (await readJson(c, 2 * 1024 * 1024)) as { file?: unknown; picks?: unknown } | null;
      const parsed = parseSiteModules(body?.file);
      if (!parsed.ok) {
        return send(c, 400, { error: parsed.error });
      }
      const picks: Record<string, string[]> = {};
      if (body?.picks && typeof body.picks === 'object' && !Array.isArray(body.picks)) {
        for (const [id, keys] of Object.entries(body.picks)) {
          if (Array.isArray(keys) && keys.every((k) => typeof k === 'string')) picks[id] = keys;
        }
      }
      if (Object.values(picks).every((keys) => keys.length === 0)) {
        return send(c, 400, { error: '还没选要导入的内容' });
      }
      return this.save(c, applySiteModules(currentSite(), parsed.modules, picks), '导入');
    });
    r.get('/api/manage/balanced', async (c) => {
      return send(c, 200, {
        counts: balancedCounts(this.store),
        range: currentSite().balancedWinrate,
        engineReady: sharedEngine().strongAvailable,
      });
    });
    r.post('/api/manage/balanced/clear', async (c) => {
      const body = (await readJson(c, 1024)) as { rule?: unknown; moves?: unknown };
      if ((body.rule !== 'freestyle' && body.rule !== 'renju') || (body.moves !== 3 && body.moves !== 5)) {
        return send(c, 400, { error: '请选择规则和手数' });
      }
      const pool = readBalanced(this.store, body.rule);
      const next = pool.filter((x) => x.stones.length !== body.moves);
      const removed = pool.length - next.length;
      this.store.setMeta(`balanced:${body.rule}`, JSON.stringify(next));
      return send(c, 200, { removed, counts: balancedCounts(this.store) });
    });
    r.post('/api/manage/balanced/generate', async (c) => {
      const body = (await readJson(c, 4096)) as { rule?: unknown; count?: unknown; moves?: unknown };
      if ((body.rule !== 'freestyle' && body.rule !== 'renju') || (body.moves !== 3 && body.moves !== 5)) {
        return send(c, 400, { error: '请选择规则和手数' });
      }
      const moves = body.moves;
      const rule = body.rule;
      const count = typeof body.count === 'number' && Number.isInteger(body.count) ? Math.max(1, Math.min(20, body.count)) : 5;
      const engine = sharedEngine();
      if (!engine.strongAvailable) {
        return send(c, 503, { error: 'Rapfi 引擎当前不可用，无法生成平衡开局库' });
      }
      const range = currentSite().balancedWinrate;
      const pool = readBalanced(this.store, rule);
      let accepted = 0;
      let attempts = 0;
      let lastError = '';
      const deadline = Date.now() + 25_000;
      const maxAttempts = Math.max(count * 4, 12);
      while (attempts < maxAttempts && accepted < count && Date.now() < deadline) {
        attempts++;
        const seed = await generateBalancedMoves(rule, engine, moves);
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
          pool.push({ id, name: `平衡 ${moves} 手 ${pool.filter((x) => x.stones.length === moves).length + 1}`, stones: seed.map((p, i) => ({ ...p, stone: i % 2 === 0 ? 'black' : 'white' })), blackWinrate, engine: analysis.engine, createdAt: Date.now() });
          accepted++;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
      this.store.setMeta(`balanced:${rule}`, JSON.stringify(pool));
      return send(c, 200, {
        accepted,
        attempts,
        timedOut: Date.now() >= deadline && accepted < count,
        counts: balancedCounts(this.store),
        range,
        engineReady: engine.strongAvailable,
        ...(accepted === 0 && lastError ? { error: lastError } : {}),
      });
    });
    // 快捷语语音：传上来存成文件，返回文件名；配到哪句话上要在“快捷短语”里保存才生效
    r.post('/api/manage/voice', async (c) => {
      const body = (await readJson(c, Math.ceil(VOICE_MAX_BYTES * 1.4) + 200)) as { data?: unknown };
      const d = typeof body.data === 'string' ? /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(body.data) : null;
      const bytes = d ? Buffer.from(d[1]!, 'base64') : null;
      const ext = bytes ? audioKind(bytes) : null;
      if (!bytes || !ext) {
        return send(c, 400, { error: '只支持 mp3、ogg、wav、m4a 格式的音频' });
      }
      if (bytes.length > VOICE_MAX_BYTES) {
        return send(c, 400, { error: '语音文件太大了，最多 700 KB（导出成 mp3 一般只有几十 KB）' });
      }
      const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`;
      await mkdir(this.voiceDir, { recursive: true });
      await writeFile(join(this.voiceDir, name), bytes);
      return send(c, 200, { voice: name });
    });
    // 首页配图：传上来存成文件，返回文件名；用到哪条上要在「首页」里保存才生效
    r.post('/api/manage/home-image', async (c) => {
      const body = (await readJson(c, Math.ceil(HOME_IMAGE_MAX_BYTES * 1.4) + 200)) as { data?: unknown };
      const d = typeof body.data === 'string' ? /^data:[^;,]*;base64,([A-Za-z0-9+/=]+)$/.exec(body.data) : null;
      const bytes = d ? Buffer.from(d[1]!, 'base64') : null;
      const ext = bytes ? imageKind(bytes) : null;
      if (!bytes || !ext) {
        return send(c, 400, { error: '只支持 png、jpg、webp 格式的图片' });
      }
      if (bytes.length > HOME_IMAGE_MAX_BYTES) {
        return send(c, 400, { error: '图片太大了，最多 400 KB（轮播图 750×400 左右就够）' });
      }
      const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`;
      await mkdir(this.homeImageDir, { recursive: true });
      await writeFile(join(this.homeImageDir, name), bytes);
      return send(c, 200, { file: name });
    });
    // 开屏文件：请求体就是文件本身，存好返回文件名（视频再带上转好的动图）；用到哪条上要在「开屏」里保存才生效
    r.post('/api/manage/splash-file', async (c) => {
      const bytes = await readBytes(c, SPLASH_LIMITS.bytes);
      if (!bytes) return send(c, 400, { error: '文件太大了，最多 2 MB' });
      const kind = splashKind(bytes);
      if ('error' in kind) {
        return send(c, 400, kind);
      }
      const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${kind.ext}`;
      await mkdir(this.splashDir, { recursive: true });
      await writeFile(join(this.splashDir, name), bytes);
      if (kind.ext !== 'mp4') {
        return send(c, 200, { file: name });
      }
      // 网页只放动图：视频当场转一份
      try {
        const { bytes: webp, anim } = await videoToAnim(bytes);
        await writeFile(join(this.splashDir, anim.file), webp);
        return send(c, 200, { file: name, anim });
      } catch (e) {
        return send(c, 200, { file: name, anim: null, animError: animError(e) });
      }
    });
    // 首页资讯：每条单独存，不跟站点配置的「保存」走
    r.get('/api/manage/news', async (c) => {
      return send(c, 200, { items: this.store.news.listAll() });
    });
    r.post('/api/manage/news', async (c) => {
      const input = normalizeNewsInput(await readJson(c, 64 * 1024));
      if (!input) {
        return send(c, 400, { error: '标题不能为空' });
      }
      return send(c, 200, { item: this.store.news.create(input, Date.now()) });
    });
    r.post('/api/manage/news/order', async (c) => {
      const body = (await readJson(c, 32 * 1024)) as { ids?: unknown };
      if (!Array.isArray(body.ids) || !body.ids.every((x) => typeof x === 'string')) {
        return send(c, 400, { error: '顺序格式不对' });
      }
      this.store.news.reorder(body.ids as string[]);
      return send(c, 200, { items: this.store.news.listAll() });
    });
    r.put('/api/manage/news/:id{n-[0-9a-f]{12}}', async (c) => {
      const newsId = c.req.param('id');
      const input = normalizeNewsInput(await readJson(c, 64 * 1024));
      if (!input) {
        return send(c, 400, { error: '标题不能为空' });
      }
      const item = this.store.news.update(newsId, input, Date.now());
      return send(c, item ? 200 : 404, item ? { item } : { error: '这条资讯已经删掉了' });
    });
    r.delete('/api/manage/news/:id{n-[0-9a-f]{12}}', (c) => send(c, 200, { ok: this.store.news.remove(c.req.param('id')) }));
    r.post('/api/manage/room-layout', async (c) => {
      // 调试台「发布」：{ layout, opening }；「恢复默认」：{ layout: null }；带 simple: true 时存成简易模式的布局
      const body = (await readJson(c, 128 * 1024)) as { layout?: unknown; opening?: unknown; simple?: boolean } | null;
      const roomLayout = body && body.layout ? { layout: body.layout, opening: body.opening ?? null } : null;
      const site = currentSite();
      return this.save(c, body?.simple ? { ...site, simple: { ...site.simple, roomLayout } } : { ...site, roomLayout });
    });
    r.put('/api/manage/site', async (c) => {
      const body = await readJson(c, 512 * 1024);
      const raw = body && typeof body === 'object' && 'config' in body ? (body as { config: unknown }).config : body;
      return this.save(c, raw);
    });
    r.get('/api/manage/puzzles', async (c) => {
      return send(c, 200, this.customPuzzles.adminList(Math.max(0, Number(c.req.query('offset')) || 0)));
    });
    r.post('/api/manage/puzzles/delete', async (c) => {
      const body = (await readJson(c, 1024)) as { id?: unknown } | null;
      const ok = this.customPuzzles.adminRemove(body?.id);
      return send(c, ok ? 200 : 404, ok ? { ok: true } : { error: '没有这道题' });
    });
    // 全部删除：页面上确认过，请求里还要带上确认的字，防止误发
    r.post('/api/manage/puzzles/delete-all', async (c) => {
      const body = (await readJson(c, 1024)) as { confirm?: unknown } | null;
      if (body?.confirm !== '全部删除') {
        return send(c, 400, { error: '没有确认' });
      }
      return send(c, 200, { removed: this.customPuzzles.adminRemoveAll() });
    });
    r.post('/api/manage/puzzles/hide', async (c) => {
      const body = (await readJson(c, 1024)) as { id?: unknown; hidden?: unknown } | null;
      const ok = this.customPuzzles.adminHide(body?.id, !!body?.hidden);
      return send(c, ok ? 200 : 404, ok ? { ok: true } : { error: '没有这道题' });
    });
    r.get('/api/manage/debug/log', async (c) => {
      return send(c, 200, { lines: await debugLogTail(300), on: currentSite().bots.debugMode });
    });
    r.post('/api/manage/debug/clear', async (c) => {
      await debugLogClear();
      return send(c, 200, { ok: true });
    });
    r.get('/api/manage/events/settings', async (c) => {
      return send(c, 200, { settings: this.store.getEventSettings() });
    });
    r.put('/api/manage/events/settings', async (c) => {
      const body = (await readJson(c, 4096)) as { autoCompact?: unknown; retainDays?: unknown };
      const retainDays = typeof body.retainDays === 'number' && Number.isInteger(body.retainDays) ? Math.max(1, Math.min(3650, body.retainDays)) : null;
      if (typeof body.autoCompact !== 'boolean' || retainDays === null) {
        return send(c, 400, { error: '自动清理的开关和保留天数不对' });
      }
      this.store.setEventSettings({ autoCompact: body.autoCompact, retainDays });
      return send(c, 200, { settings: this.store.getEventSettings() });
    });
    r.post('/api/manage/events/compact', async (c) => {
      const body = (await readJson(c, 4096)) as { days?: unknown };
      if (typeof body.days !== 'number' || !Number.isInteger(body.days) || body.days < 1) {
        return send(c, 400, { error: '要填几天以前的明细（至少 1 天）' });
      }
      const removed = this.store.compactUserEvents(Date.now() - body.days * 86_400_000);
      return send(c, 200, { removed });
    });
    r.get('/api/manage/feedback', async (c) => {
      return send(c, 200, { feedback: this.store.listFeedback(c.req.query('adopted') === '1') });
    });
    // 采纳一条意见：为了解锁提的，写它的人就能看那一把锁后面的内容；取消采纳就收回
    r.post('/api/manage/feedback/adopt', async (c) => {
      const body = (await readJson(c, 1024)) as { id?: unknown; adopted?: unknown } | null;
      const who = Number.isInteger(body?.id) ? this.store.feedbackUser(body!.id as number) : null;
      if (!who) {
        return send(c, 404, { error: '这条意见不知道是谁写的，不能采纳' });
      }
      if (body!.adopted) this.store.perms.give(who.user, who.unlock ? learnPerm(who.unlock) : ADOPTED_PERM, 'feedback', String(body!.id));
      else this.store.perms.revoke('feedback', String(body!.id));
      return send(c, 200, { ok: true });
    });
    r.post('/api/manage/feedback/hide', async (c) => {
      const body = (await readJson(c, 1024)) as { id?: unknown; hidden?: unknown } | null;
      const ok = Number.isInteger(body?.id) && this.store.setFeedbackHidden(body!.id as number, !!body?.hidden);
      return send(c, ok ? 200 : 404, ok ? { ok: true } : { error: '没有这条反馈' });
    });
    r.post('/api/manage/match/samples', async (c) => {
      return send(c, 200, { samples: rateSamples(normalizeMatch({ rating: await readJson(c, 16 * 1024) }).rating) });
    });
    r.get('/api/manage/match', async (c) => {
      return send(c, 200, { stats: this.store.match.stats(Date.now() - 30 * 86_400_000), counts: balancedCounts(this.store) });
    });
    r.get('/api/manage/fair', async (c) => {
      return send(c, 200, this.store.fair.report(Date.now() - 30 * 86_400_000));
    });
    r.get('/api/manage/personas', async (c) => {
      return send(c, 200, { model: this.personas.ready, list: this.store.personas.list().map((x) => ({ ...x, card: playerCard(this.store, x.id) })) });
    });
    r.post('/api/manage/personas', async (c) => {
      const one = readPersona(await readJson(c, 4096));
      if (!one) return send(c, 400, { error: '名字空着，或者有不能用的字' });
      if (!this.store.personas.save(one)) return send(c, 404, { error: '没有这个分身' });
      return send(c, 200, { ok: true });
    });
    r.post('/api/manage/personas/model', async (c) => {
      const ok = this.personas.install(await readJson(c, 600 * 1024));
      return send(c, ok ? 200 : 400, ok ? { ok: true } : { error: '这不是分身的模型文件' });
    });
    r.get('/api/manage/events', async (c) => {
      const limit = Math.min(1000, Math.max(10, Number(c.req.query('limit') ?? 200) || 200));
      const event = (c.req.query('event') ?? '').trim() || undefined;
      const fromRaw = Number(c.req.query('from'));
      const toRaw = Number(c.req.query('to'));
      const from = Number.isFinite(fromRaw) && fromRaw > 0 ? fromRaw : undefined;
      const to = Number.isFinite(toRaw) && toRaw > 0 ? toRaw : undefined;
      return send(c, 200, { events: this.store.listUserEvents({ limit, event, from, to }), stats: this.store.userEventStats({ from, to }) });
    });
    r.get('/api/manage/events/export', async (c) => {
      const event = (c.req.query('event') ?? '').trim() || undefined;
      const fromRaw = Number(c.req.query('from'));
      const toRaw = Number(c.req.query('to'));
      const from = Number.isFinite(fromRaw) && fromRaw > 0 ? fromRaw : undefined;
      const to = Number.isFinite(toRaw) && toRaw > 0 ? toRaw : undefined;
      const rows = this.store.listUserEvents({ limit: 50000, event, from, to });
      const esc = (v: unknown) => {
        const s = v == null ? '' : String(v);
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = ['时间,事件,昵称,用户ID,房间号,模式,详情,IP,UA'];
      for (const r of rows) {
        lines.push([
          new Date(r.at).toISOString(),
          r.event,
          r.nickname ?? '',
          r.userId ?? '',
          r.roomId ?? '',
          r.mode ?? '',
          r.detail ?? '',
          r.ip ?? '',
          r.ua ?? '',
        ].map(esc).join(','));
      }
      const csv = '\uFEFF' + lines.join('\r\n');
      return new Response(csv, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="user-events-${new Date().toISOString().slice(0, 10)}.csv"`,
          'cache-control': 'no-store',
        },
      });
    });
    r.get('/api/manage/tg', async (c) => {
      const token = (this.store.getMeta('tg_token') ?? '').trim();
      const chatId = (this.store.getMeta('tg_chat_id') ?? '').trim();
      const bot = (this.store.getMeta('tg_bot') ?? '').trim();
      return send(c, 200, {
        hasToken: TG_TOKEN.test(token),
        tokenMask: maskTgToken(token),
        chatId: /^-?\d{3,20}$/.test(chatId) ? chatId : '',
        bot,
      });
    });
    r.post('/api/manage/tg/detect', async (c) => {
      const body = (await readJson(c, 4096)) as { tgToken?: unknown };
      const input = typeof body?.tgToken === 'string' ? body.tgToken.trim() : '';
      const token = input || (this.store.getMeta('tg_token') ?? '').trim();
      if (!TG_TOKEN.test(token)) {
        return send(c, 400, { error: 'Token 格式不对，应该像 123456789:AAH…，从 @BotFather 复制' });
      }
      try {
        const me = (await tgCall(token, 'getMe')) as { username?: string };
        const ups = (await tgCall(token, 'getUpdates', { limit: 50, allowed_updates: ['message'] })) as {
          message?: { chat?: { id?: number; type?: string; first_name?: string; last_name?: string } };
        }[];
        const msg = ups.map((u) => u.message).filter((x) => x?.chat?.type === 'private' && x.chat.id != null).pop();
        if (!msg?.chat?.id) {
          return send(c, 404, { error: `还没收到消息：在 Telegram 里搜 @${me.username ?? ''}，点「开始」或随便发一句话，再点这个按钮。` });
        }
        const chatId = String(msg.chat.id);
        const bot = String(me.username ?? '');
        this.store.setMeta('tg_token', token);
        this.store.setMeta('tg_chat_id', chatId);
        this.store.setMeta('tg_bot', bot);
        await tgCall(token, 'sendMessage', {
          chat_id: chatId,
          text: '✅ 已绑定 renju-online 后台。以后每次自动部署完成或失败会在这里通知你。',
        });
        return send(c, 200, {
          ok: true,
          chatId,
          bot,
          tokenMask: maskTgToken(token),
          name: [msg.chat.first_name, msg.chat.last_name].filter(Boolean).join(' '),
        });
      } catch (e) {
        return send(c, 502, { error: e instanceof Error ? e.message : 'Telegram 调用失败' });
      }
    });
    r.post('/api/manage/tg/test', async (c) => {
      const token = (this.store.getMeta('tg_token') ?? '').trim();
      const chatId = (this.store.getMeta('tg_chat_id') ?? '').trim();
      if (!TG_TOKEN.test(token) || !/^-?\d{3,20}$/.test(chatId)) {
        return send(c, 400, { error: '还没绑定 Telegram' });
      }
      try {
        await tgCall(token, 'sendMessage', {
          chat_id: chatId,
          text: '🔔 测试通知\nrenju-online 后台：Telegram 通知设置成功。',
          disable_web_page_preview: true,
        });
        return send(c, 200, { ok: true });
      } catch (e) {
        return send(c, 502, { error: e instanceof Error ? e.message : '发送失败' });
      }
    });
    r.delete('/api/manage/tg', async (c) => {
      this.store.setMeta('tg_token', '');
      this.store.setMeta('tg_chat_id', '');
      this.store.setMeta('tg_bot', '');
      return send(c, 200, { ok: true });
    });
    r.get('/api/manage/vcf', async (c) => {
      return send(c, 200, { ...this.vcf.stats(), pkCountOptions: this.readVcfPkCounts() });
    });
    r.post('/api/manage/vcf/apply', async (c) => {
      try {
        const body = (await readJson(c, 128 * 1024)) as {
          buckets?: unknown;
          reshuffle?: unknown;
          challengeMaxLevel?: unknown;
          levelDefs?: unknown;
          rematchLevels?: unknown;
        };
        const buckets = body?.buckets && typeof body.buckets === 'object' ? (body.buckets as Record<string, { level?: unknown; challengePct?: unknown }>) : {};
        this.vcf.apply(buckets, body?.reshuffle === true, body?.challengeMaxLevel, body?.levelDefs, body?.rematchLevels === true);
        return send(c, 200, { ...this.vcf.stats(), pkCountOptions: this.readVcfPkCounts() });
      } catch (e) {
        return send(c, 400, { error: e instanceof Error ? e.message : '保存失败' });
      }
    });
    // 整份换掉基础题库：请求体就是题库文件
    r.post('/api/manage/vcf/base', async (c) => {
      const r = await this.vcf.replaceBase(await readJson(c, 7 * 1024 * 1024));
      return send(c, 'error' in r ? 400 : 200, 'error' in r ? r : { ...r, ...this.vcf.stats(), pkCountOptions: this.readVcfPkCounts() });
    });
    // 上传求解结果：浏览器把文件拆成小块发，先 check 预览，再 add 选中的组
    r.post('/api/manage/vcf/upload/:step{check|add}', async (c) => {
      const check = c.req.param('step') === 'check';
      try {
        const body = (await readJson(c, 2 * 1024 * 1024)) as { items?: unknown; fileName?: unknown; levels?: unknown; flush?: unknown; hard?: unknown };
        const items = Array.isArray(body?.items) ? body.items.slice(0, 2000) : [];
        const fileName = typeof body?.fileName === 'string' && body.fileName.trim() ? body.fileName.trim().slice(0, 60) : '上传';
        if (body?.hard === true) {
          return send(c, 200, check ? { results: await this.vcf.checkHard(items, fileName) } : await this.vcf.addHard(items, fileName));
        } else if (check) {
          return send(c, 200, { results: this.vcf.check(items, fileName) });
        } else {
          const levels = body?.levels && typeof body.levels === 'object' ? (body.levels as Record<string, unknown>) : {};
          const flush = body?.flush !== false;
          return send(c, 200, await this.vcf.add(items, fileName, levels, flush));
        }
      } catch (e) {
        return send(c, 400, { error: e instanceof Error ? e.message : '上传处理失败' });
      }
    });
    r.post('/api/manage/vcf/upload/clear', async (c) => {
      try {
        const body = (await readJson(c, 16 * 1024)) as { source?: unknown; bucketKey?: unknown; hard?: unknown };
        const source = typeof body?.source === 'string' && body.source.trim() ? body.source.trim() : undefined;
        const bucketKey = typeof body?.bucketKey === 'string' && body.bucketKey.trim() ? body.bucketKey.trim() : undefined;
        const result = body?.hard === true ? await this.vcf.clearHard() : await this.vcf.removeUploads({ source, bucketKey });
        return send(c, 200, { ...result, ...this.vcf.stats(), pkCountOptions: this.readVcfPkCounts() });
      } catch (e) {
        return send(c, 400, { error: e instanceof Error ? e.message : '清理失败' });
      }
    });
    r.post('/api/manage/vcf/pk-counts', async (c) => {
      try {
        const body = (await readJson(c, 4096)) as { options?: unknown };
        const raw = Array.isArray(body?.options) ? body.options : [];
        const cleaned = [...new Set(raw.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 50))].sort((a, b) => a - b);
        if (cleaned.length === 0 || cleaned.length > 8) {
          return send(c, 400, { error: '请保留 1 到 8 个题数选项（每项 1–50 的整数）' });
        }
        this.store.setMeta('vcf_pk_counts', JSON.stringify(cleaned));
        return send(c, 200, { pkCountOptions: cleaned });
      } catch (e) {
        return send(c, 400, { error: e instanceof Error ? e.message : '保存题数选项失败' });
      }
    });
    r.get('/api/manage/sanshou', async (c) => {
      return send(c, 200, this.sanshou.stats());
    });
    r.get('/api/manage/sanshou/set', async (c) => {
      const set = c.req.query('name') ?? '';
      return send(c, 200, { puzzles: this.sanshou.setPuzzles(set) });
    });
    r.post('/api/manage/sanshou/apply', async (c) => {
      try {
        const body = (await readJson(c, 64 * 1024)) as { sets?: Record<string, { on?: unknown }>; order?: unknown; answersPerDay?: unknown; defendNodes?: unknown; defendSeconds?: unknown };
        this.sanshou.apply({ sets: body?.sets, order: body?.order, answersPerDay: body?.answersPerDay, defendNodes: body?.defendNodes, defendSeconds: body?.defendSeconds });
        return send(c, 200, this.sanshou.stats());
      } catch (e) {
        return send(c, 400, { error: e instanceof Error ? e.message : '保存失败' });
      }
    });
    // 上传题集：先 check 识别预览（可改题集属性），再 add
    r.post('/api/manage/sanshou/base', async (c) => {
      const r = await this.sanshou.replaceBase(await readJson(c, 4 * 1024 * 1024));
      return send(c, 'error' in r ? 400 : 200, r);
    });
    r.post('/api/manage/sanshou/upload/:step{check|add}', async (c) => {
      const check = c.req.param('step') === 'check';
      try {
        const body = (await readJson(c, 4 * 1024 * 1024)) as { data?: unknown; fileName?: unknown; meta?: unknown };
        const fileName = typeof body?.fileName === 'string' && body.fileName.trim() ? body.fileName.trim().slice(0, 80) : '上传';
        const meta = body?.meta && typeof body.meta === 'object' ? (body.meta as Record<string, string>) : undefined;
        if (check) {
          const r = this.sanshou.check(body?.data, fileName, meta);
          return send(c, 'error' in r ? 400 : 200, r);
        } else {
          return send(c, 200, { ...(await this.sanshou.add(body?.data, fileName, meta)), ...this.sanshou.stats() });
        }
      } catch (e) {
        return send(c, 400, { error: e instanceof Error ? e.message : '上传处理失败' });
      }
    });
    r.post('/api/manage/sanshou/remove', async (c) => {
      try {
        const body = (await readJson(c, 4096)) as { set?: unknown };
        const r = await this.sanshou.removeSet(typeof body?.set === 'string' ? body.set : '');
        return send(c, 200, { ...r, ...this.sanshou.stats() });
      } catch (e) {
        return send(c, 400, { error: e instanceof Error ? e.message : '删除失败' });
      }
    });
    r.get('/api/manage/log', async (c) => {
      return send(c, 200, { log: this.store.listSiteLog(50) });
    });
    r.get('/api/manage/log/:id{\\d+}', (c) => {
      const row = this.store.getSiteLog(Number(c.req.param('id')));
      if (!row) return send(c, 404, { error: '找不到这条记录' });
      return send(c, 200, { ...row, config: normalizeSiteConfig(row.json), json: undefined });
    });
    r.post('/api/manage/revert/:id{\\d+}', (c) => {
      const row = this.store.getSiteLog(Number(c.req.param('id')));
      if (!row) {
        return send(c, 404, { error: '找不到这条记录' });
      }
      return this.save(c, normalizeSiteConfig(row.json), `退回到 #${row.id}`);
    });
    r.all('/api/manage/*', (c) => send(c, 404, { error: 'not found' }));
    return r;
  }

  private save(c: Ctx, raw: unknown, prefix?: string): Response {
    const check = validateSiteConfig(raw);
    if (!check.ok) return send(c, 400, { error: check.error });
    const before = currentSite();
    const summary = summarizeChange(before, check.config);
    const { version, logId } = this.store.saveSiteConfig(check.config, `后台 ${clientIp(c)}`, prefix ? `${prefix}：${summary}` : summary);
    setCurrentSite(check.config, version);
    return send(c, 200, { ok: true, version, logId, config: check.config });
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
}

/** 由 AI（Rapfi）下出前 moves 手、全盘 15×15 不限落子范围且按规则合法的平衡候选。 */
async function generateBalancedMoves(
  rule: RuleId,
  engine: ReturnType<typeof sharedEngine>,
  moves: number,
): Promise<{ x: number; y: number }[] | null> {
  const TARGET_MOVES = moves;
  const points: { x: number; y: number }[] = [];
  let state = createGame({
    teamSizes: [1, 1], rule, opening: 'none', firstTeam: 0,
    clock: { gameSeconds: 600, moveSeconds: 60, incrementSeconds: 0 },
    chatMode: 'single', undoLimit: 0, autoStart: false,
  }, [['seed-black'], ['seed-white']], 0);

  // 第 1 手全盘随机，给开局库增加多样性
  const first = { x: Math.floor(Math.random() * 15), y: Math.floor(Math.random() * 15) };
  try {
    const turn0 = currentTurn(state);
    if (!turn0) return null;
    state = applyAction(state, { type: 'move', by: turn0.userId, ...first, at: 0 }, false);
    if (state.result) return null;
    points.push(first);
  } catch {
    return null;
  }

  // 之后每手由 Rapfi 从靠前的候选点里选（带轻微随机性，避免每局都一模一样）
  for (let i = 1; i < TARGET_MOVES; i++) {
    const turn = currentTurn(state);
    if (!turn) return null;
    let pick: { x: number; y: number } | undefined;
    try {
      const res = await engine.analyze(positionFromMoves(rule, points), { timeMs: 80, nbest: 5 });
      const cands = res.candidates.filter((c) => !points.some((q) => q.x === c.move.x && q.y === c.move.y));
      if (cands.length > 0) {
        // 偏向选接近 50% 或前 3 个高质候选点
        const pool = [...cands].sort((a, b) => Math.abs(a.winrate - 0.5) - Math.abs(b.winrate - 0.5)).slice(0, Math.min(3, cands.length));
        const chosen = pool[Math.floor(Math.random() * pool.length)]!;
        pick = { x: chosen.move.x, y: chosen.move.y };
      }
    } catch {
      // ignore and fall back to unrestricted random point
    }
    if (!pick) {
      for (let tries = 0; tries < 60; tries++) {
        const candidate = { x: Math.floor(Math.random() * 15), y: Math.floor(Math.random() * 15) };
        if (!points.some((q) => q.x === candidate.x && q.y === candidate.y)) { pick = candidate; break; }
      }
    }
    if (!pick) return null;
    try {
      state = applyAction(state, { type: 'move', by: turn.userId, ...pick, at: 0 }, false);
    } catch {
      return null;
    }
    if (state.result) return null;
    points.push(pick);
  }
  return points;
}
