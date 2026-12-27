import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { rmSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  AVATAR_MAX_BYTES,
  isRoomId,
  isBotLevel,
  type GameSummary,
  replay,
  positionFromMoves,
  matchOpeningLabel,
  packAnalysis,
  unpackAnalysis,
  PROTOCOL_VERSION,
  sanitizeNickname,
  sanitizeAvatar,
  sanitizeChat,
  type ClientMessage,
  type ConfigPatch,
  type ErrorCode,
  type ServerMessage,
  SHELF_KEY,
  SPLASH_FILE,
  SPLASH_KINDS,
  SPLASH_URL,
  splashExt,
  splashFileUrl,
  splashFor,
  splashNow,
} from '@renju/core';
import { Store } from './db.ts';
import { RoomManager } from './rooms.ts';
import type { Conn, Room } from './room.ts';
import { RateLimiter } from './ratelimit.ts';
import { closeEngine, sharedEngine, strongAnalyze } from './engine.ts';
import { Admin } from './admin.ts';
import { currentSite, loadSiteFromStore } from './site.ts';
import { handleGameShare, toSharedGame } from './gameShare.ts';
import { analysisKey, packPoints, parsePosition, unpackPoints, type StoredPoint } from './analysis.ts';
import { VcfPool } from './vcfPool.ts';
import { SanshouPool } from './sanshouPool.ts';
import { debugAnalyze, debugAnalyzeEnabled, debugLog, debugModeOn, setDebugLogFile } from './debugAnalyze.ts';
import { AccountService } from './account/routes.ts';
import { mailFromEnv } from './account/mail.ts';
import { CustomPuzzleService } from './customPuzzles.ts';
import { sendBody } from './compress.ts';
import { openingBookFile, setOpeningBookFile } from './openingBook.ts';
import { LearnService } from './learn/service.ts';
import { PersonaService } from './match/personas.ts';
import { MatchService } from './match/service.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_FILE = process.env.DB_FILE ?? resolve(here, '../data/renju.db');
const WEB_DIST = resolve(here, '../../web/dist');
/** 用户上传的头像（已在浏览器里压成小图） */
const AVATAR_DIR = process.env.AVATAR_DIR ?? join(dirname(DB_FILE), 'avatars');

const store = new Store(DB_FILE);
setDebugLogFile(join(dirname(DB_FILE), 'debug.log'));
setOpeningBookFile(join(dirname(DB_FILE), 'opening-book.json'));
loadSiteFromStore(store);
const rooms = new RoomManager(store);
const VOICE_DIR = process.env.VOICE_DIR ?? join(dirname(DB_FILE), 'voices');
/** 残局题库：基础题库在仓库里，上传的题和后台设置在数据目录，部署不覆盖 */
const vcfPool = new VcfPool(
  store,
  process.env.VCF_DIR ?? join(dirname(DB_FILE), 'vcf'),
  process.env.VCF_BASE_FILE ?? resolve(here, '../../../data/vcf/gomoku_quest_solved.json'),
);
/** 三手胜题库：同上 */
const sanshouPool = new SanshouPool(
  store,
  process.env.SANSHOU_DIR ?? join(dirname(DB_FILE), 'sanshou'),
  process.env.SANSHOU_BASE_FILE ?? resolve(here, '../../../data/sanshou/puzzles.json'),
);
const account = new AccountService(store, mailFromEnv());
const customPuzzles = new CustomPuzzleService(store, account);
const personas = new PersonaService(store, rooms);
const match = new MatchService(store, rooms, account, personas);
customPuzzles.cleanup();
setInterval(() => customPuzzles.cleanup(), 60 * 60_000).unref();
/** 学习模块：语音、开局谱和发布出去的文件都在数据目录，部署不覆盖 */
const learn = new LearnService(store, process.env.LEARN_DIR ?? join(dirname(DB_FILE), 'learn'), (req) => account.authUserId(req), strongAnalyze);
/** 后台上传的首页配图（轮播、快捷入口、资讯封面） */
const HOME_IMAGE_DIR = process.env.HOME_IMAGE_DIR ?? join(dirname(DB_FILE), 'home-images');
/** 后台上传的 App 开屏文件 */
/** 自带的开屏动画，跟着仓库走 */
const BUILTIN_SPLASH_DIR = resolve(here, '../../../data/splash');
const SPLASH_DIR = process.env.SPLASH_DIR ?? join(dirname(DB_FILE), 'splash');
const admin = new Admin(store, vcfPool, sanshouPool, customPuzzles, learn, personas, VOICE_DIR, HOME_IMAGE_DIR, SPLASH_DIR);
sharedEngine();
const createLimiter = new RateLimiter(20, 60 * 60_000); // 每个网络每小时最多建 20 个房间
const visitLimiter = new RateLimiter(120, 60 * 60_000); // 进站上报：每个网络每小时最多 120 次
const eventLimiter = new RateLimiter(600, 60 * 60_000); // 做题等操作上报：每个网络每小时最多 600 次
const feedbackLimiter = new RateLimiter(5, 60 * 60_000); // 每个网络每小时最多提交 5 条意见
const FEEDBACK_MAX = 500;
const analysisLimiter = new RateLimiter(120, 60 * 60_000); // 存复盘分析结果：每个网络每小时最多 120 次
const engineLimiter = new RateLimiter(600, 60 * 60_000); // 服务器代算：每个网络每小时最多 600 步
const ENGINE_JOBS_PER_IP = 3; // 同一个网络最多同时有几步在算或排队
const engineJobs = new Map<string, number>();
const avatarLimiter = new RateLimiter(30, 60 * 60_000); // 上传头像：每个网络每小时最多 30 次

// ---------- HTTP：建房、开放房间列表、静态文件 ----------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

/** 首页房间列表的缓存（GET /api/rooms/open） */
let openCache: { at: number; body: string; etag: string } | null = null;

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  sendBody(res, status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }, JSON.stringify(body));
}

function clientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  return (typeof fwd === 'string' ? fwd.split(',')[0]!.trim() : null) ?? req.socket.remoteAddress ?? 'unknown';
}

class BadBody extends Error {}

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const VOICE_MIME: Record<string, string> = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };
const AVATAR_MIME: Record<string, string> = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const CLIENT_EVENTS = new Set([
  'endgame_challenge', 'endgame_practice', 'endgame_pk',
  'mode_switch', 'share', 'answer_view', 'review', 'rule_change', 'add_bot',
  'undo', 'draw_offer', 'resign', 'recognize', 'endgame_right', 'endgame_wrong',
]);
const uiModeOf = (v: unknown): string | null => (v === 'simple' || v === 'full' ? v : null);

/** 按文件头认图片：只收 webp / jpg / png */
function imageKind(b: Buffer): 'webp' | 'jpg' | 'png' | null {
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'png';
  return null;
}

async function readBody(req: IncomingMessage, limit = 4096): Promise<unknown> {
  // 一个汉字可能被切在两块之间，用流式解码接起来
  const decoder = new TextDecoder();
  let raw = '';
  for await (const chunk of req) {
    raw += decoder.decode(chunk as Buffer, { stream: true });
    if (raw.length > limit) throw new BadBody('too large');
  }
  raw += decoder.decode();
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new BadBody('bad json');
  }
}

/** 页面里写上网页现在该放的开屏，一打开就开始下文件，不等页面代码；App（UA 带 RenjuApp）自己放，不写 */
function homeSplash(html: Buffer, ua: string): Buffer {
  const now = Date.now();
  const item = /\bRenjuApp\b/.test(ua) ? undefined : splashNow(splashFor('web', currentSite().splash, now).items, now);
  if (!item) return html;
  const tags = `<script>splash={item:${JSON.stringify(item)},file:fetch("${splashFileUrl(item.file)}").then(r=>r.ok&&r.blob().then(()=>true)).catch(()=>false)}</script>`;
  return Buffer.from(html.toString().replace('</head>', () => `${tags}</head>`));
}

/** 请求头 Range 里的一段（只认一段），返回首尾字节位置；没给返回 null，超出文件返回 'bad' */
function byteRange(header: string | undefined, size: number): [number, number] | null | 'bad' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  const [start, end] = m[1] ? [Number(m[1]), m[2] ? Math.min(Number(m[2]), size - 1) : size - 1] : [Math.max(0, size - Number(m[2])), size - 1];
  return start > end || start >= size ? 'bad' : [start, end];
}

async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://x');
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return json(res, 400, { error: 'bad-request' });
  }
  const rel = normalize(path).replace(/^([/\\])+/, '');
  let file = join(WEB_DIST, rel);
  if (!file.startsWith(WEB_DIST)) return void json(res, 400, { error: 'bad path' });
  let route = false;
  try {
    if (!(await stat(file)).isFile()) throw new Error();
  } catch {
    file = join(WEB_DIST, 'index.html'); // 前端路由：/ 和 /r/123456 都返回首页文件
    route = true;
  }
  try {
    const body = await readFile(file);
    // 首页放开屏；房间、题目这些分享链接打开的页面，后台开了「分享链接也放开屏」才放
    if (url.pathname === '/' || (route && currentSite().splash.share)) return sendBody(res, 200, { 'content-type': MIME['.html']!, 'cache-control': 'no-cache' }, homeSplash(body, req.headers['user-agent'] ?? ''));
    // assets 文件名带哈希；rapfi/ 按引擎版本分目录（见 scripts/rapfi-wasm/build.sh），recognize/ 按模型和运行库版本分目录，内容不会变
    const isAsset = file.includes(`${join('dist', 'assets')}`) || file.includes(`${join('dist', 'rapfi')}`) || file.includes(`${join('dist', 'recognize')}`);
    const headers = {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    sendBody(res, 200, headers, body, file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('前端还没有构建：先运行 npm run build');
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    if (req.method === 'GET' && url.pathname === '/api/opening-book') {
      const book = openingBookFile();
      if (!book) return json(res, 404, { error: '没有开局库' });
      const headers = { etag: book.etag, 'cache-control': 'no-cache' };
      if (req.headers['if-none-match'] === book.etag) {
        res.writeHead(304, headers);
        return void res.end();
      }
      return sendBody(res, 200, { 'content-type': 'application/json; charset=utf-8', ...headers }, book.body, 'opening-book');
    }
    if (await admin.handle(req, res, url, clientIp(req), json, (limit) => readBody(req, limit))) return;
    if (await account.handle(req, res, url, clientIp(req), json, (r, limit) => readBody(r, limit))) return;
    if (await learn.handle(req, res, url, clientIp(req), json)) return;
    if (await customPuzzles.handle(req, res, url, clientIp(req), json, (limit) => readBody(req, limit))) return;
    if (await match.handle(req, res, url, json, (limit) => readBody(req, limit))) return;
    if (req.method === 'POST' && url.pathname === '/api/rooms') {
      if (!createLimiter.hit(clientIp(req))) return json(res, 429, { error: 'rate-limit' });
      const body = (await readBody(req)) as { userId?: unknown; config?: unknown; bot?: unknown; client?: unknown; uiMode?: unknown };
      if (typeof body.userId !== 'string' || body.userId.length > 64) return json(res, 400, { error: 'bad-request' });
      const patch = body.config && typeof body.config === 'object' && !Array.isArray(body.config) ? (body.config as ConfigPatch) : {};
      const room = rooms.create(body.userId, patch, body.client === 'minigame' ? 'minigame' : 'web');
      if (!room) return json(res, 400, { error: 'rule-disabled', message: ERROR_TEXT['rule-disabled'] });
      // 对面先坐一个机器人；这个难度后台没开、或规则用不了，就开空房
      if (isBotLevel(body.bot)) room.addBot(body.userId, 1, 0, body.bot);
      store.addUserEvent({
        event: 'room_create',
        userId: body.userId,
        nickname: null,
        roomId: room.id,
        mode: room.config.rule,
        uiMode: uiModeOf(body.uiMode),
        detail: JSON.stringify({
          client: body.client === 'minigame' ? 'minigame' : 'web',
          teamSizes: room.config.teamSizes,
          rule: room.config.rule,
          opening: room.config.opening,
          mainTimeSec: room.config.clock.gameSeconds,
          moveTimeSec: room.config.clock.moveSeconds,
        }),
        ip: clientIp(req),
        ua: String(req.headers['user-agent'] ?? '').slice(0, 200) || null,
        at: Date.now(),
      });
      return json(res, 200, { roomId: room.id });
    }
    // 玩家进站 / 访问日志（前端每次会话上报一次，后台「用户日志」查看）
    if (req.method === 'POST' && url.pathname === '/api/rooms/visit') {
      if (!visitLimiter.hit(clientIp(req))) return json(res, 429, { error: 'rate-limit' });
      const body = (await readBody(req)) as { userId?: unknown; nickname?: unknown; path?: unknown; client?: unknown; uiMode?: unknown };
      const userId = typeof body.userId === 'string' && /^[\w-]{8,64}$/.test(body.userId) ? body.userId : null;
      const path = typeof body.path === 'string' ? body.path.slice(0, 120) : '/';
      const client = body.client === 'android' || body.client === 'pwa' || body.client === 'wechat' ? body.client : 'web';
      store.addUserEvent({
        event: 'visit',
        userId,
        nickname: sanitizeNickname(body.nickname) ?? null,
        roomId: null,
        mode: null,
        uiMode: uiModeOf(body.uiMode),
        detail: JSON.stringify({ path, client }),
        ip: clientIp(req),
        ua: String(req.headers['user-agent'] ?? '').slice(0, 200) || null,
        at: Date.now(),
      });
      return json(res, 200, { ok: true });
    }
    // 残局等前端模式事件上报（后台「用户日志」报表统计）
    if (req.method === 'POST' && url.pathname === '/api/rooms/event') {
      if (!eventLimiter.hit(clientIp(req))) return json(res, 429, { error: 'rate-limit' });
      const body = (await readBody(req)) as { event?: unknown; userId?: unknown; nickname?: unknown; mode?: unknown; uiMode?: unknown; detail?: unknown };
      const ev = typeof body.event === 'string' && CLIENT_EVENTS.has(body.event) ? body.event : null;
      if (!ev) return json(res, 400, { error: 'bad-request' });
      const userId = typeof body.userId === 'string' && /^[\w-]{8,64}$/.test(body.userId) ? body.userId : null;
      const mode = typeof body.mode === 'string' ? body.mode.slice(0, 60) : null;
      const detail = body.detail && typeof body.detail === 'object' ? JSON.stringify(body.detail).slice(0, 300) : null;
      store.addUserEvent({
        event: ev,
        userId,
        nickname: sanitizeNickname(body.nickname) ?? null,
        roomId: null,
        mode,
        uiMode: uiModeOf(body.uiMode),
        detail,
        ip: clientIp(req),
        ua: String(req.headers['user-agent'] ?? '').slice(0, 200) || null,
        at: Date.now(),
      });
      return json(res, 200, { ok: true });
    }
    // 玩家意见反馈：所有人都能看到没隐藏的，任何人都能提交（后台查看、可隐藏）
    if (req.method === 'GET' && url.pathname === '/api/rooms/feedback') {
      return json(res, 200, { feedback: store.listPublicFeedback(account.authUserId(req)) });
    }
    if (req.method === 'POST' && url.pathname === '/api/rooms/feedback') {
      if (req.headers['x-device-key'] && !account.authUserId(req)) return json(res, 401, { error: 'bad-key' });
      if (!feedbackLimiter.hit(clientIp(req))) return json(res, 429, { error: 'rate-limit' });
      const body = (await readBody(req)) as { userId?: unknown; nickname?: unknown; text?: unknown; unlock?: unknown };
      const text = typeof body.text === 'string' ? body.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
      if (!text || Array.from(text).length > FEEDBACK_MAX) return json(res, 400, { error: 'bad-request' });
      const userId = typeof body.userId === 'string' && /^[\w-]{8,64}$/.test(body.userId) ? body.userId : null;
      const unlock = typeof body.unlock === 'string' && SHELF_KEY.test(body.unlock) ? body.unlock : null;
      store.addFeedback({ userId, nickname: sanitizeNickname(body.nickname) ?? '棋手', text, at: Date.now(), unlock });
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/rooms/open') {
      // 首页每人每 10 秒取一次：整份列表缓存 2 秒，内容没变回 304
      const now = Date.now();
      if (!openCache || now - openCache.at > 2000) {
        const body = JSON.stringify({ rooms: rooms.openList() });
        openCache = { at: now, body, etag: openCache?.body === body ? openCache.etag : `"${now.toString(36)}"` };
      }
      if (req.headers['if-none-match'] === openCache.etag) {
        res.writeHead(304, { etag: openCache.etag, 'cache-control': 'no-cache' });
        return void res.end();
      }
      return sendBody(res, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', etag: openCache.etag }, openCache.body, 'rooms-open');
    }
    // 房间还开着没有（输房间号加入前先问）
    const roomPath = /^\/api\/rooms\/(\d{6})$/.exec(url.pathname);
    if (req.method === 'GET' && roomPath) return json(res, 200, { alive: !!rooms.get(roomPath[1]!) });
    // 本房间历史对局列表（复盘用）
    const gamesPath = /^\/api\/rooms\/(\d{6})\/games$/.exec(url.pathname);
    if (req.method === 'GET' && gamesPath) {
      const list = store.listGames(gamesPath[1]!, 50);
      const analyzed = store.analyzedGames(list.map((g) => g.id));
      const games: GameSummary[] = list.map((g) => {
        let game: ReturnType<typeof replay> | null = null;
        try { game = replay(g.config, g.roster, g.actions, g.startedAt); } catch { /* 坏记录也不阻塞其余历史对局 */ }
        return {
          id: g.id,
          number: g.number,
          nicknames: g.nicknames,
          roster: g.roster,
          result: g.result,
          moves: game?.moves.length ?? 0,
          startedAt: g.startedAt,
          endedAt: g.endedAt,
          openingName: g.config.balancedOpening?.name ?? (game ? matchOpeningLabel(game.moves, currentSite().openingLabels)?.name : undefined),
          ...(analyzed.has(g.id) ? { analyzed: true as const } : {}),
        };
      });
      return json(res, 200, { games });
    }
    // 复盘局面分析的结果：玩家浏览器里算好存上来，别人看同一局面直接读
    if (url.pathname === '/api/games/analysis' && req.method === 'GET') {
      const p = parsePosition(url.searchParams.get('rule'), url.searchParams.get('moves') ?? '');
      if (!p) return json(res, 400, { error: 'bad-request' });
      const hit = store.getAnalysis(analysisKey(p.rule, p.moves));
      return hit ? json(res, 200, { points: unpackPoints(JSON.parse(hit) as StoredPoint[]) }) : json(res, 404, { error: 'not-found' });
    }
    if (url.pathname === '/api/games/analysis' && req.method === 'POST') {
      if (!analysisLimiter.hit(clientIp(req))) return json(res, 429, { error: 'rate-limit' });
      const body = (await readBody(req, 8192)) as { rule?: unknown; moves?: unknown; points?: unknown };
      const p = parsePosition(body.rule, body.moves);
      const points = p && packPoints(p.rule, p.moves, body.points);
      if (!p || !points) return json(res, 400, { error: 'bad-request' });
      store.putAnalysis(analysisKey(p.rule, p.moves), JSON.stringify(points));
      return json(res, 200, { ok: true });
    }
    // 历史对局的整盘分析：看棋的人浏览器里算好存上来，别人打开同一盘直接读；重新分析覆盖
    const gameAnalysisPath = /^\/api\/games\/([\w-]{8,64})\/analysis$/.exec(url.pathname);
    if (gameAnalysisPath && (req.method === 'GET' || req.method === 'POST')) {
      const rec = store.getGame(gameAnalysisPath[1]!);
      const shared = rec ? toSharedGame(rec, false) : null;
      if (!rec || !shared) return json(res, 404, { error: 'not-found' });
      if (req.method === 'GET') {
        const hit = store.getGameAnalysis(rec.id);
        return hit ? json(res, 200, { analysis: JSON.parse(hit) as unknown }) : json(res, 404, { error: 'not-found' });
      }
      if (!analysisLimiter.hit(clientIp(req))) return json(res, 429, { error: 'rate-limit' });
      const body = (await readBody(req, 32 * 1024)) as { analysis?: unknown };
      const a = unpackAnalysis(shared.rule, shared.moves, body.analysis);
      if (!a) return json(res, 400, { error: 'bad-request' });
      store.putGameAnalysis(rec.id, JSON.stringify(packAnalysis(a)));
      return json(res, 200, { ok: true });
    }
    if (handleGameShare(req.method, url, res, store, json)) return; // 分享的一盘棋 /api/games/:id
    // 上传头像：放在 /api/rooms/ 下，线上 nginx 只把几个固定前缀转给本服务
    if (req.method === 'POST' && url.pathname === '/api/rooms/avatar') {
      if (!avatarLimiter.hit(clientIp(req))) return json(res, 429, { error: 'rate-limit', message: '上传太频繁，过一会儿再试' });
      const body = (await readBody(req, Math.ceil(AVATAR_MAX_BYTES * 1.4) + 200)) as { data?: unknown };
      const m = typeof body.data === 'string' ? /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(body.data) : null;
      if (!m) return json(res, 400, { error: 'bad-request', message: '图片格式不对' });
      const bytes = Buffer.from(m[2]!, 'base64');
      const ext = imageKind(bytes);
      if (!ext || bytes.length > AVATAR_MAX_BYTES) return json(res, 400, { error: 'bad-request', message: '图片格式不对或太大' });
      const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}`;
      await mkdir(AVATAR_DIR, { recursive: true });
      await writeFile(join(AVATAR_DIR, name), bytes);
      return json(res, 200, { avatar: `u:${name}` });
    }
    const avatarPath = /^\/avatars\/([0-9a-f]{16}\.(?:webp|jpg|png))$/.exec(url.pathname);
    if (req.method === 'GET' && avatarPath) {
      try {
        const bytes = await readFile(join(AVATAR_DIR, avatarPath[1]!));
        res.writeHead(200, { 'content-type': AVATAR_MIME[extname(avatarPath[1]!)]!, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
        return void res.end(bytes);
      } catch {
        return json(res, 404, { error: 'not-found' });
      }
    }
    // 首页资讯：已发布的，按后台顺序；列表不带正文
    if (req.method === 'GET' && url.pathname === '/api/news') {
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
      const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
      const category = url.searchParams.get('category') ?? undefined;
      return json(res, 200, { items: store.news.listPublished({ now: Date.now(), limit, offset, category: category && /^[\w-]{1,40}$/.test(category) ? category : undefined }) });
    }
    const newsPath = /^\/api\/news\/(n-[0-9a-f]{12})$/.exec(url.pathname);
    if (req.method === 'GET' && newsPath) {
      const item = store.news.getPublished(newsPath[1]!, Date.now());
      return item ? json(res, 200, { item }) : json(res, 404, { error: 'not-found' });
    }
    const homeImage = /^\/api\/home\/image\/([0-9a-f]{16}\.(?:png|jpg|webp))$/.exec(url.pathname);
    if (req.method === 'GET' && homeImage) {
      try {
        const bytes = await readFile(join(HOME_IMAGE_DIR, homeImage[1]!));
        res.writeHead(200, { 'content-type': IMAGE_MIME[extname(homeImage[1]!)]!, 'content-length': bytes.length, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
        return void res.end(bytes);
      } catch {
        return json(res, 404, { error: 'not-found' });
      }
    }
    // App 每次打开拉一次；文件名带内容哈希，一台手机一个文件只下一次。网页的写在首页里（homeSplash）
    if (req.method === 'GET' && url.pathname === SPLASH_URL) return json(res, 200, splashFor('app', currentSite().splash, Date.now()));
    const splashFile = url.pathname.startsWith(`${SPLASH_URL}/`) ? url.pathname.slice(SPLASH_URL.length + 1) : '';
    if (req.method === 'GET' && SPLASH_FILE.test(splashFile)) {
      try {
        const bytes = await readFile(join(BUILTIN_SPLASH_DIR, splashFile)).catch(() => readFile(join(SPLASH_DIR, splashFile)));
        const head = { 'content-type': SPLASH_KINDS[splashExt(splashFile)].mime, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' };
        // 视频要能按段取：iPhone（含微信）不给段就不放
        const part = byteRange(req.headers.range, bytes.length);
        if (part === 'bad') {
          res.writeHead(416, { ...head, 'content-range': `bytes */${bytes.length}` });
          return void res.end();
        }
        if (part) {
          res.writeHead(206, { ...head, 'content-range': `bytes ${part[0]}-${part[1]}/${bytes.length}`, 'content-length': part[1] - part[0] + 1 });
          return void res.end(bytes.subarray(part[0], part[1] + 1));
        }
        res.writeHead(200, { ...head, 'content-length': bytes.length });
        return void res.end(bytes);
      } catch {
        return json(res, 404, { error: 'not-found' });
      }
    }
    const voicePath = /^\/api\/rooms\/voice\/([0-9a-f]{16}\.(?:mp3|ogg|wav|m4a))$/.exec(url.pathname);
    if (req.method === 'GET' && voicePath) {
      try {
        const bytes = await readFile(join(VOICE_DIR, voicePath[1]!));
        res.writeHead(200, { 'content-type': VOICE_MIME[extname(voicePath[1]!)]!, 'content-length': bytes.length, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
        return void res.end(bytes);
      } catch {
        return json(res, 404, { error: 'not-found' });
      }
    }
    const vcfPath = /^\/vcf\/((?:challenge|practice)-[1-9][0-9]?|hard|manifest)\.json$/.exec(url.pathname);
    if (req.method === 'GET' && vcfPath) {
      const body = vcfPool.file(`${vcfPath[1]}.json`);
      if (body === null) return json(res, 404, { error: 'not-found' });
      return sendBody(res, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }, body, url.pathname);
    }
    const sanshouPath = /^\/sanshou\/(index|set-[0-9a-f]{8})\.json$/.exec(url.pathname);
    if (req.method === 'GET' && sanshouPath) {
      const body = sanshouPool.file(`${sanshouPath[1]}.json`);
      if (body === null) return json(res, 404, { error: 'not-found' });
      return sendBody(res, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }, body, url.pathname);
    }
    if (req.method === 'POST' && url.pathname === '/api/engine/analyze') {
      const sa = currentSite().bots.serverAssist;
      if (!sa.review && !sa.room) return json(res, 403, { error: '服务器代算没有开' });
      const b = (await readBody(req, 16_384)) as Record<string, unknown>;
      const parsed = parsePosition(b.rule, b.code);
      const nodes = Number(b.nodes);
      const maxSeconds = Number(b.maxSeconds);
      const nbest = Number(b.nbest);
      if (!parsed || !Number.isInteger(nodes) || nodes < 1000 || nodes > 100_000_000 || !(maxSeconds >= 1 && maxSeconds <= 120) || !Number.isInteger(nbest) || nbest < 1 || nbest > 5) return json(res, 400, { error: '参数不对' });
      const ip = clientIp(req);
      const running = engineJobs.get(ip) ?? 0;
      if (running >= ENGINE_JOBS_PER_IP || !engineLimiter.hit(ip)) return json(res, 429, { error: 'rate-limit' });
      // 算多深不超过后台给复盘定的
      const { analysisNodes, analysisMaxSeconds, gameAnalysis: ga } = currentSite().bots;
      const maxNodes = Math.min(nodes, Math.max(analysisNodes, ga.scanNodes, ga.deepNodes));
      const timeMs = Math.min(maxSeconds, Math.max(analysisMaxSeconds, ga.scanMaxSeconds, ga.deepMaxSeconds)) * 1000;
      engineJobs.set(ip, running + 1);
      try {
        const a = await sharedEngine().analyze(positionFromMoves(parsed.rule, parsed.moves), { timeMs, nbest, maxNodes });
        return json(res, 200, { engine: a.engine, candidates: a.candidates });
      } finally {
        const left = engineJobs.get(ip)! - 1;
        if (left > 0) engineJobs.set(ip, left);
        else engineJobs.delete(ip);
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/debug/log' && debugModeOn()) {
      await debugLog(await readBody(req, 9_000), String(req.headers['user-agent'] ?? ''));
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/debug/analyze' && debugAnalyzeEnabled()) {
      const r = await debugAnalyze(await readBody(req, 16_384));
      return json(res, r.status, r.data);
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true });
    if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(req, res);
    json(res, 404, { error: 'not found' });
  } catch (e) {
    if (e instanceof BadBody) return void (!res.headersSent && json(res, 400, { error: '请求内容不对或太大' }));
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: 'server' });
  }
});

// ---------- WebSocket：房间内的一切实时操作 ----------

/** 匹配的对局里不能做的：换座位、改规则、加减机器人、请人出去 */
const MATCH_LOCKED = new Set<ClientMessage['t']>(['sit', 'stand', 'ready', 'config', 'propose', 'start', 'addBot', 'removeBot', 'kick', 'unseat', 'substitute', 'transferHost', 'aiControl']);
const ERROR_TEXT: Record<ErrorCode, string> = {
  'match-locked': '匹配的对局不能改设置和座位',
  'bad-request': '请求无效',
  version: '页面版本过旧，请刷新',
  'no-room': '房间不存在',
  'not-host': '只有房主可以这样做',
  'seat-taken': '这个座位已经有人了',
  'cyber-mode': '赛博斗蛐蛐模式下不能上座',
  'not-seated': '还有座位没坐满',
  'not-ready': '还有人没准备',
  'in-game': '对局进行中，不能这样做',
  'room-full': '房间人数已满',
  banned: '你已被房主请出这个房间',
  'players-silenced': '对局中棋手不能聊天',
  'not-your-turn': '还没轮到你',
  occupied: '这里已经有棋子了',
  'out-of-board': '超出棋盘',
  forbidden: '禁手',
  forced: '反向五子棋有强制着法，这里现在不能下',
  'duo-ban': '这里是禁点，现在不能下',
  'game-over': '对局已经结束',
  'not-in-game': '你不在这局对局中',
  'rate-limit': '操作太频繁，请稍后',
  'time-up': '已超时',
  'undo-limit': '本局悔棋次数已用完',
  'undo-empty': '你还没有下过棋，不能悔棋',
  'request-pending': '正在等待对方回应',
  'no-request': '这个请求已经结束了',
  muted: '你已被房主禁言',
  'not-offline': '只能替换掉线超过 60 秒的队员',
  'bad-channel': '现在不能在这个频道发言',
  opening: '现在是开局阶段，请按开局规则操作',
  'opening-wrong-step': '现在不是这一步，或操作不完整',
  'opening-bad-move': '这个位置不能下',
  'opening-bad-area': '这一手必须下在规定的中心区域内',
  'opening-bad-count': '数量不对',
  'opening-symmetric': '打点之间不能互相对称',
  stale: '别人先动了一步，已按最新棋盘显示',
  'no-game': '找不到这一局',
  'analysis-busy': '正在分析，稍等几秒再点',
  'position-over': '这个局面已经分出胜负了',
  'rule-disabled': '这个规则已经停用了，请换一个',
  'balanced-pool-empty': '平衡开局库暂时为空，请联系管理员生成开局库',
  'analysis-off': '局面分析暂时关闭了',
  'bot-level-off': '这个难度的机器人暂时不开放',
  'auto-off': '托管只在本队有队友时可用',
  'props-off': '道具已经关闭了',
  'emotes-off': '表情已经关闭了',
  'vote-cooldown': '提议刚被拒绝，过一会儿再发',
  'counting-down': '马上要开局了，不能再改规则',
  'no-vote': '没有进行中的投票',
  'no-change': '规则和现在一样',
  auth: '身份验证失败，请刷新重试',
};

// 压缩：每次广播都是完整房间快照，150 手时约 10KB；相邻两次快照几乎一样，保留压缩上下文后每次只剩几十到几百字节。
// 弱网下手数越多越慢就是因为这个。小于 512 字节的消息（pong、出错提示）不压缩。
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 8 * 1024,
  perMessageDeflate: { threshold: 512, zlibDeflateOptions: { level: 6, memLevel: 7 }, concurrencyLimit: 10 },
});

wss.on('connection', (ws: WebSocket) => {
  let userId: string | null = null;
  let nickname = '棋手';
  let avatar = '';
  /** 这台设备能不能跑 Rapfi 网页版（hello 里报的） */
  let rapfi = false;
  let multi = false;
  let room: Room | null = null;
  const msgLimiter = new RateLimiter(30, 5_000);
  let alive = true;
  ws.on('pong', () => (alive = true));
  const ping = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 25_000);

  const conn: Conn = {
    send: (msg: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    },
    close: () => ws.close(),
  };
  const fail = (code: ErrorCode) => conn.send({ t: 'error', code, message: ERROR_TEXT[code] });

  ws.on('message', (data) => {
    try {
      handle(data);
    } catch (e) {
      // 单条消息出错不能让整个服务退出
      console.error(e);
      fail('bad-request');
    }
  });

  const handle = (data: unknown) => {
    if (!msgLimiter.hit('m')) return fail('rate-limit');
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data)) as ClientMessage;
    } catch {
      return fail('bad-request');
    }
    if (msg.t === 'ping') return conn.send({ t: 'pong' });
    if (msg.t === 'hello') {
      if (msg.v !== PROTOCOL_VERSION) return fail('version');
      if (typeof msg.userId !== 'string' || !/^[\w-]{8,64}$/.test(msg.userId)) return fail('bad-request');
      if (!account.verifyWsHello(msg.userId, msg.key)) return fail('auth');
      userId = msg.userId;
      nickname = sanitizeNickname(msg.nickname) ?? '棋手';
      avatar = sanitizeAvatar(msg.avatar);
      rapfi = msg.rapfi === true;
      multi = msg.multi === true;
      return conn.send({ t: 'welcome', userId });
    }
    if (!userId) return fail('bad-request');

    if (msg.t === 'join') {
      if (room) return fail('bad-request');
      const r = isRoomId(msg.roomId) ? rooms.get(msg.roomId) : null;
      if (!r) return fail('no-room');
      const err = r.join(userId, nickname, conn, avatar, rapfi, multi);
      if (err) return fail(err);
      room = r;
      room.markActive();
      store.addUserEvent({
        event: 'room_join',
        userId,
        nickname,
        roomId: room.id,
        mode: room.config.rule,
        uiMode: uiModeOf(msg.uiMode),
        detail: JSON.stringify({ status: room.status, teamSizes: room.config.teamSizes }),
        ip: null,
        ua: null,
        at: Date.now(),
      });
      return room.broadcast();
    }
    if (!room) return fail('bad-request');
    if (room.matchLocked && MATCH_LOCKED.has(msg.t)) return fail('match-locked');

    let err: ErrorCode | undefined;
    switch (msg.t) {
      case 'rename': {
        const n = sanitizeNickname(msg.nickname);
        if (!n) return fail('bad-request');
        nickname = n;
        if (msg.avatar !== undefined) avatar = sanitizeAvatar(msg.avatar);
        err = room.rename(userId, n, msg.avatar === undefined ? undefined : avatar);
        break;
      }
      case 'sit':
        err = msg.team === 0 || msg.team === 1 ? room.sit(userId, msg.team, msg.seat) : 'bad-request';
        break;
      case 'stand':
        err = room.stand(userId);
        break;
      case 'ready':
        err = room.setReady(userId, !!msg.ready);
        break;
      case 'config':
        err = msg.patch && typeof msg.patch === 'object' ? room.setConfig(userId, msg.patch) : 'bad-request';
        break;
      case 'propose':
        err = msg.patch && typeof msg.patch === 'object' ? room.propose(userId, msg.patch) : 'bad-request';
        break;
      case 'vote':
        err = room.castVote(userId, !!msg.accept);
        break;
      case 'start':
        err = room.start(userId);
        break;
      case 'move':
        err = room.move(userId, Number(msg.x), Number(msg.y));
        break;
      case 'duoPoint':
        err = room.duoPoint(userId, String(msg.key), Number(msg.x), Number(msg.y));
        break;
      case 'duoReady':
        err = room.duoReady(userId, String(msg.key), !!msg.place);
        break;
      case 'duoAim':
        err = room.duoAim(userId, String(msg.key), Number(msg.x), Number(msg.y));
        break;
      case 'duoPower':
        err = room.duoPower(userId, String(msg.key), msg.x === undefined ? null : { x: Number(msg.x), y: Number(msg.y) });
        break;
      case 'resign':
        err = room.resign(userId);
        break;
      case 'auto':
        err = room.setAuto(userId, !!msg.on, !!msg.premium);
        break;
      case 'undo':
        err = room.requestUndo(userId);
        break;
      case 'draw':
        err = room.offerDraw(userId);
        break;
      case 'free':
        err = msg.op && typeof msg.op === 'object' && typeof msg.op.op === 'string' && Number.isInteger(msg.rev) ? room.freeOp(userId, msg.op, msg.rev) : 'bad-request';
        break;
      case 'opening':
        err = msg.action && typeof msg.action === 'object' ? room.openingAction(userId, msg.action) : 'bad-request';
        break;
      case 'answer':
        err = room.answer(userId, !!msg.accept);
        break;
      case 'addBot':
        err = (msg.team === 0 || msg.team === 1) && isBotLevel(msg.level) ? room.addBot(userId, msg.team, Number(msg.seat), msg.level) : 'bad-request';
        break;
      case 'removeBot':
        err = msg.team === 0 || msg.team === 1 ? room.removeBot(userId, msg.team, Number(msg.seat)) : 'bad-request';
        break;
      case 'botResult':
        if (typeof msg.id !== 'string') return fail('bad-request');
        err = room.botResult(userId, msg.id, Number(msg.x), Number(msg.y), typeof msg.winrate === 'number' ? msg.winrate : undefined, typeof msg.speed === 'number' ? msg.speed : undefined, typeof msg.ease === 'number' ? msg.ease : undefined);
        if (!err) return;
        break;
      case 'aiControl':
        err = ['pause', 'resume', 'stop', 'back', 'forward', 'play', 'enterCyber', 'exitCyber'].includes(String(msg.op))
          ? room.aiControl(userId, msg.op, typeof msg.x === 'number' ? msg.x : undefined, typeof msg.y === 'number' ? msg.y : undefined)
          : 'bad-request';
        break;
      case 'kick':
        err = room.kick(userId, String(msg.userId));
        break;
      case 'unseat':
        err = room.unseat(userId, String(msg.userId));
        break;
      case 'substitute':
        err = room.substitute(userId, String(msg.userId), String(msg.by));
        break;
      case 'mute':
        err = room.mute(userId, String(msg.userId), !!msg.muted);
        break;
      case 'chat': {
        const text = sanitizeChat(msg.text);
        const ch = msg.channel;
        if (!text || (ch !== 'public' && ch !== 'players' && ch !== 'team0' && ch !== 'team1')) return fail('bad-request');
        err = room.sendChat(userId, ch, text);
        if (!err) {
          // 聊天单独推送，不需要广播房间快照；正在预告解散时要广播一次，让倒计时消失
          const warned = room.closeAt !== null;
          room.markActive();
          if (warned) room.broadcast();
          return;
        }
        break;
      }
      case 'emote':
        err = room.emote(userId, String(msg.kind));
        if (!err) {
          room.markActive();
          return;
        }
        break;
      case 'prop':
        err = room.throwProp(userId, String(msg.to), String(msg.kind));
        if (!err) {
          room.markActive();
          return;
        }
        break;
      case 'transferHost':
        err = room.transferHost(userId, String(msg.userId));
        break;
      case 'alive':
        break;
      case 'leave':
        room.leave(userId);
        room.broadcast();
        room = null;
        return ws.close();
      default:
        err = 'bad-request';
    }
    if (err) return fail(err);
    room.markActive();
    room.broadcast();
  };

  ws.on('close', () => {
    clearInterval(ping);
    if (room && userId) {
      room.disconnect(userId, conn);
      room.broadcast();
    }
  });
});

setInterval(() => {
  const s = store.getEventSettings();
  if (s.autoCompact) store.compactUserEvents(Date.now() - s.retainDays * 86_400_000);
}, 60 * 60_000);

server.listen(PORT, HOST, () => {
  console.log(`群弈五子棋服务已启动：http://${HOST}:${PORT}`);
});

// ---------- 本机控制接口：数据目录里的 unix socket，外网访问不到 ----------
// GET /active-games 返回有真人在线的进行中对局数，服务器更新脚本等它为 0 再重启。

const CONTROL_SOCKET = process.env.CONTROL_SOCKET ?? join(dirname(DB_FILE), 'control.sock');
const control = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/active-games') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return void res.end(String(rooms.activeGames()));
  }
  res.writeHead(404);
  res.end();
});
control.on('error', (e) => console.error('本机控制接口没有打开：', e.message));
if (process.platform !== 'win32') {
  rmSync(CONTROL_SOCKET, { force: true });
  control.listen(CONTROL_SOCKET);
}

const shutdown = () => {
  rooms.stop();
  match.stop();
  closeEngine();
  wss.close();
  control.close();
  // 不手动关闭数据库：退出时由进程释放（在 Windows 上手动关闭 node:sqlite 曾导致退出时崩溃）
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
