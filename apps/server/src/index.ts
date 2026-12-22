import { createServer, type Server } from 'node:http';
import { rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdaptorServer } from '@hono/node-server';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  isRoomId,
  isBotLevel,
  PROTOCOL_VERSION,
  sanitizeNickname,
  sanitizeAvatar,
  sanitizeChat,
  type ClientMessage,
  type ErrorCode,
  type ServerMessage,
} from '@renju/core';
import { Store } from './db.ts';
import { RoomManager } from './rooms.ts';
import type { Conn, Room } from './room.ts';
import { RateLimiter } from './ratelimit.ts';
import { closeEngine, sharedEngine } from './engine.ts';
import { createApp } from './app.ts';
import { loadSiteFromStore } from './site.ts';
import { VcfPool } from './vcfPool.ts';
import { SanshouPool } from './sanshouPool.ts';
import { setDebugLogFile } from './debugAnalyze.ts';
import { AccountService } from './account/routes.ts';
import { CustomPuzzleService } from './customPuzzles.ts';
import { ERROR_TEXT } from './errorText.ts';
import { uiModeOf } from './routes/rooms.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_FILE = process.env.DB_FILE ?? resolve(here, '../data/renju.db');
const WEB_DIST = resolve(here, '../../web/dist');
/** 用户上传的头像（已在浏览器里压成小图） */
const AVATAR_DIR = process.env.AVATAR_DIR ?? join(dirname(DB_FILE), 'avatars');

const store = await Store.open(DB_FILE);
setDebugLogFile(join(dirname(DB_FILE), 'debug.log'));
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
const account = new AccountService(store);
const customPuzzles = new CustomPuzzleService(store, account);
customPuzzles.cleanup();
setInterval(() => customPuzzles.cleanup(), 60 * 60_000).unref();
sharedEngine();
const app = createApp({ store, rooms, vcf: vcfPool, sanshou: sanshouPool, account, customPuzzles, avatarDir: AVATAR_DIR, voiceDir: VOICE_DIR, webDist: WEB_DIST });
const server = createAdaptorServer({ fetch: app.fetch }) as Server;

// ---------- WebSocket：房间内的一切实时操作 ----------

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
        err = room.botResult(userId, msg.id, Number(msg.x), Number(msg.y), typeof msg.winrate === 'number' ? msg.winrate : undefined, typeof msg.speed === 'number' ? msg.speed : undefined);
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
  console.log(`五子棋多人混战服务已启动：http://${HOST}:${PORT}`);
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
  closeEngine();
  wss.close();
  control.close();
  // 不手动关闭数据库：退出时由进程释放（在 Windows 上手动关闭 node:sqlite 曾导致退出时崩溃）
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
