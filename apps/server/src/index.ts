import { createServer, type Server } from 'node:http';
import { createAdaptorServer } from '@hono/node-server';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  isRoomId,
  PROTOCOL_VERSION,
  sanitizeNickname,
  sanitizeAvatar,
  sanitizeChat,
  type ClientMessage,
  type ErrorCode,
  type ServerMessage,
} from '@renju/core';
import { parseClientMessage } from '@renju/core/client-message';
import { Store } from './db.ts';
import { RoomManager } from './rooms.ts';
import type { Conn, Room } from './room.ts';
import { RateLimiter } from './ratelimit.ts';
import { closeEngine, sharedEngine, strongAnalyze } from './engine.ts';
import { Admin } from './admin.ts';
import { currentSite, loadSiteFromStore } from './site.ts';
import { VcfPool } from './vcfPool.ts';
import { SanshouPool } from './sanshouPool.ts';
import { setDebugLogFile } from './debugAnalyze.ts';
import { AccountService } from './account/routes.ts';
import { Mailer } from './account/mail.ts';
import { CustomPuzzleService } from './customPuzzles.ts';
import { onError, router, send } from './http.ts';
import { ERROR_TEXT } from './errorText.ts';
import { roomRoutes, uiModeOf } from './routes/rooms.ts';
import { gameRoutes } from './routes/games.ts';
import { shareImageRoutes } from './routes/shareImage.ts';
import { fileRoutes } from './routes/files.ts';
import { engineRoutes } from './routes/engine.ts';
import { webRoutes } from './routes/web.ts';
import { setOpeningBookFile } from './openingBook.ts';
import { OpeningImages } from './openingImages.ts';
import { LearnService } from './learn/service.ts';
import { AssetManifest } from './assets.ts';
import { PersonaService } from './match/personas.ts';
import { MatchService } from './match/service.ts';
import { RecognizeReports } from './recognizeReports.ts';
import { EconomyService } from './economy/service.ts';
import { OnlinePlayers } from './online.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_FILE = process.env.DB_FILE ?? resolve(here, '../data/renju.db');
const WEB_DIST = resolve(here, '../../web/dist');
/** 用户上传的头像（已在浏览器里压成小图） */
const AVATAR_DIR = process.env.AVATAR_DIR ?? join(dirname(DB_FILE), 'avatars');

const store = await Store.open(DB_FILE);
setDebugLogFile(join(dirname(DB_FILE), 'debug.log'));
setOpeningBookFile(join(dirname(DB_FILE), 'opening-book.json'));
loadSiteFromStore(store);
const rooms = new RoomManager(store);
const VOICE_DIR = process.env.VOICE_DIR ?? join(dirname(DB_FILE), 'voices');
/** 残局题库：基础题库、上传的题都在数据目录（后台传，部署不覆盖） */
const VCF_DIR = process.env.VCF_DIR ?? join(dirname(DB_FILE), 'vcf');
const SANSHOU_DIR = process.env.SANSHOU_DIR ?? join(dirname(DB_FILE), 'sanshou');
const OPENING_IMG_DIR = process.env.OPENING_IMG_DIR ?? join(dirname(DB_FILE), 'opening-book-imgs');
/**
 * 一次性：内容搬出代码包后的第一次部署。deploy/update.sh 换上新版时旧版还留在 <代码目录>.old，等新版起来才删，
 * 数据目录里还没有的就从那里拷过来，不用手动传。测试站、正式站都换过以后删掉这一段。
 */
{
  const old = `${resolve(here, '../../..')}.old`;
  for (const [from, to] of [
    ['data/vcf/gomoku_quest_solved.json', join(VCF_DIR, 'base.json')],
    ['data/sanshou/puzzles.json', join(SANSHOU_DIR, 'base.json')],
    ['apps/web/public/opening-book/sxg-v1.json', join(dirname(DB_FILE), 'opening-book.json')],
    ['apps/web/public/opening-book/imgs', OPENING_IMG_DIR],
  ] as const) {
    if (existsSync(to) || !existsSync(join(old, from))) continue;
    cpSync(join(old, from), to, { recursive: true });
    console.log(`从旧版拷过来：${to}`);
  }
}
const vcfPool = new VcfPool(store, VCF_DIR, join(VCF_DIR, 'base.json'));
/** 三手胜题库：同上 */
const sanshouPool = new SanshouPool(store, SANSHOU_DIR, join(SANSHOU_DIR, 'base.json'));
/** 开局指南截图，后台「开局」页传 zip */
const openingImages = new OpeningImages(OPENING_IMG_DIR);
/** 发验证码的邮箱，后台「配置」里填 */
const mailer = new Mailer(store);
const account = new AccountService(store, mailer);
const customPuzzles = new CustomPuzzleService(store, account);
const personas = new PersonaService(store, rooms);
const match = new MatchService(store, rooms, account, personas);
customPuzzles.cleanup();
setInterval(() => customPuzzles.cleanup(), 60 * 60_000).unref();
const cleanFair = () => store.fair.cleanup(Date.now() - currentSite().fair.keepDays * 86_400_000);
cleanFair();
setInterval(cleanFair, 60 * 60_000).unref();
/** 学习模块：语音、开局谱和发布出去的文件都在数据目录，部署不覆盖 */
const learn = new LearnService(store, process.env.LEARN_DIR ?? join(dirname(DB_FILE), 'learn'), (req) => account.authUserId(req), strongAnalyze);
/** 后台上传的首页配图（轮播、快捷入口、资讯封面） */
const HOME_IMAGE_DIR = process.env.HOME_IMAGE_DIR ?? join(dirname(DB_FILE), 'home-images');
/** 后台上传的 App 开屏文件 */
/** 自带的开屏动画，跟着仓库走 */
const BUILTIN_SPLASH_DIR = resolve(here, '../../../data/splash');
const SPLASH_DIR = process.env.SPLASH_DIR ?? join(dirname(DB_FILE), 'splash');
/** 图片识谱「识别不准」上报的原图 */
const recognize = new RecognizeReports(store.recognize, process.env.RECOGNIZE_DIR ?? join(dirname(DB_FILE), 'recognize-reports'), account);
const online = new OnlinePlayers(store, rooms, account);
/** 钻石、积分、商城、通行证 */
const economy = new EconomyService(store, (req) => account.authUserId(req));
const admin = new Admin(store, vcfPool, sanshouPool, customPuzzles, learn, personas, openingImages, recognize, online, mailer, VOICE_DIR, HOME_IMAGE_DIR, SPLASH_DIR);
/** ASSET_URL_BASE：App 的资源文件放在别处（私有存储、CDN）时的地址前缀，不设就从网站下 */
const assets = new AssetManifest(WEB_DIST, [BUILTIN_SPLASH_DIR, SPLASH_DIR], process.env.ASSET_URL_BASE);
sharedEngine();

// ---------- HTTP：各组接口在 routes/ 和各个服务的 routes()，最后是打包好的网页 ----------

const app = router();
app.onError(onError);
app.route('/', account.routes());
app.route('/', roomRoutes({ store, rooms, account, avatarDir: AVATAR_DIR }));
app.route('/', shareImageRoutes());
app.route('/', gameRoutes(store));
app.route('/', engineRoutes());
app.route('/', economy.manageRoutes((c) => admin.isAuthed(c)));
app.route('/', admin.routes());
app.route('/', economy.routes());
app.route('/', learn.routes());
app.route('/', customPuzzles.routes());
app.route('/', match.routes());
app.route('/', recognize.routes());
app.route('/', online.routes());
app.route('/', fileRoutes({ store, vcf: vcfPool, sanshou: sanshouPool, openingImages, assets, dirs: { avatarDir: AVATAR_DIR, homeImageDir: HOME_IMAGE_DIR, voiceDir: VOICE_DIR, builtinSplashDir: BUILTIN_SPLASH_DIR, splashDir: SPLASH_DIR } }));
app.route('/', webRoutes(WEB_DIST));
app.notFound((c) => send(c, 404, { error: 'not found' }));
const server = createAdaptorServer({ fetch: app.fetch }) as Server;

// ---------- WebSocket：房间内的一切实时操作 ----------

/** 匹配的对局里不能做的：换座位、改规则、加减机器人、请人出去 */
const MATCH_LOCKED = new Set<ClientMessage['t']>(['sit', 'stand', 'ready', 'config', 'propose', 'start', 'addBot', 'removeBot', 'kick', 'unseat', 'substitute', 'transferHost', 'aiControl']);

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
    let raw: unknown;
    try {
      raw = JSON.parse(String(data));
    } catch {
      return fail('bad-request');
    }
    // 版本不对的老网页先提示刷新，不管别的字段
    if ((raw as { t?: unknown } | null)?.t === 'hello' && (raw as { v?: unknown }).v !== PROTOCOL_VERSION) return fail('version');
    const msg = parseClientMessage(raw);
    if (!msg) return fail('bad-request');
    if (msg.t === 'ping') return conn.send({ t: 'pong' });
    if (msg.t === 'hello') {
      if (!/^[\w-]{8,64}$/.test(msg.userId)) return fail('bad-request');
      if (!account.verifyWsHello(msg.userId, msg.key)) return fail('auth');
      userId = msg.userId;
      nickname = sanitizeNickname(msg.nickname) ?? '棋手';
      avatar = sanitizeAvatar(msg.avatar);
      rapfi = !!msg.rapfi;
      multi = !!msg.multi;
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
        err = room.sit(userId, msg.team, msg.seat);
        break;
      case 'stand':
        err = room.stand(userId);
        break;
      case 'ready':
        err = room.setReady(userId, msg.ready);
        break;
      case 'config':
        err = room.setConfig(userId, msg.patch);
        break;
      case 'propose':
        err = room.propose(userId, msg.patch);
        break;
      case 'vote':
        err = room.castVote(userId, msg.accept);
        break;
      case 'start':
        err = room.start(userId);
        break;
      case 'move':
        err = room.move(userId, msg.x, msg.y);
        break;
      case 'duoPoint':
        err = room.duoPoint(userId, msg.key, msg.x, msg.y);
        break;
      case 'duoReady':
        err = room.duoReady(userId, msg.key, msg.place);
        break;
      case 'duoAim':
        err = room.duoAim(userId, msg.key, msg.x, msg.y);
        break;
      case 'duoPower':
        err = room.duoPower(userId, msg.key, msg.x === undefined || msg.y === undefined ? null : { x: msg.x, y: msg.y });
        break;
      case 'resign':
        err = room.resign(userId);
        break;
      case 'auto':
        err = room.setAuto(userId, msg.on, !!msg.premium);
        break;
      case 'undo':
        err = room.requestUndo(userId);
        break;
      case 'draw':
        err = room.offerDraw(userId);
        break;
      case 'free':
        err = room.freeOp(userId, msg.op, msg.rev);
        break;
      case 'opening':
        err = room.openingAction(userId, msg.action);
        break;
      case 'answer':
        err = room.answer(userId, msg.accept);
        break;
      case 'addBot':
        err = room.addBot(userId, msg.team, msg.seat, msg.level);
        break;
      case 'removeBot':
        err = room.removeBot(userId, msg.team, msg.seat);
        break;
      case 'botResult':
        err = room.botResult(userId, msg.id, msg.x, msg.y, msg.winrate, msg.speed, msg.ease);
        if (!err) return;
        break;
      case 'aiControl':
        err = room.aiControl(userId, msg.op, msg.x, msg.y);
        break;
      case 'kick':
        err = room.kick(userId, msg.userId);
        break;
      case 'unseat':
        err = room.unseat(userId, msg.userId);
        break;
      case 'substitute':
        err = room.substitute(userId, msg.userId, msg.by);
        break;
      case 'mute':
        err = room.mute(userId, msg.userId, msg.muted);
        break;
      case 'chat': {
        const text = sanitizeChat(msg.text);
        if (!text) return fail('bad-request');
        err = room.sendChat(userId, msg.channel, text);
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
        err = room.emote(userId, msg.kind);
        if (!err) {
          room.markActive();
          return;
        }
        break;
      case 'prop':
        err = room.throwProp(userId, msg.to, msg.kind);
        if (!err) {
          room.markActive();
          return;
        }
        break;
      case 'transferHost':
        err = room.transferHost(userId, msg.userId);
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
