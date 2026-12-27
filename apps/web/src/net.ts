import { PROTOCOL_VERSION, type BotJob, type ChatMessage, type ClientMessage, type RoomView, type ServerMessage } from '@renju/core';
import { computeBotMove, type BotAnswer } from './engine/bot.ts';
import { engineUsable, multiLikely } from './engine/analyze.ts';
import { ensureAccount, getDeviceKey, getUserId } from './identity.ts';
import { trackedMode } from './track.ts';
import { debugNote } from './engine/debug.ts';

export type ConnState = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface RoomClientEvents {
  onRoom(room: RoomView): void;
  onState(state: ConnState): void;
  onError(message: string, code: string): void;
  onChat(messages: ChatMessage[], reset: boolean): void;
  /** 有人扔了互动道具 */
  onProp?(from: string, to: string, kind: string): void;
  onEmote?(from: string, kind: string): void;
  /** 无法继续：房间不存在、被请出、在别的页面打开了 */
  onFatal(reason: 'no-room' | 'kicked' | 'replaced' | 'version' | 'closed'): void;
}

/** 多久没连上就关掉重连 */
export const CONNECT_TIMEOUT_MS = 8_000;
/** 连上后多久没收到房间信息就关掉重连 */
export const JOIN_TIMEOUT_MS = 5_000;
/** 心跳间隔 */
export const PING_EVERY_MS = 20_000;
/** 发出心跳后多久没收到任何消息就判定断开 */
export const PONG_TIMEOUT_MS = 10_000;
/** 交了一步棋后多久没收到任何消息就判定断开 */
export const REPLY_TIMEOUT_MS = 3_000;
/** 没交上去的一步棋，多久以内重连上还补交 */
export const RESEND_WITHIN_MS = 60_000;

/**
 * 房间连接：自动重连（手机切后台、断网后回来会自动恢复），
 * 每次连上都重新 hello + join，服务端按身份恢复座位。
 * 连接卡住（连不上、连上了收不到房间信息、心跳没回应、落子没回应）都关掉重连；
 * 断线时没交上去的一步棋，重连后局面没变就补交；
 * 切回页面或网络恢复时，连接不健康就立刻重连，健康就马上发一次心跳确认。
 */
export class RoomClient {
  private ws: WebSocket | null = null;
  /** 当前连接已经收到过房间信息 */
  private joined = false;
  private retry = 0;
  private authRetried = false;
  private stopped = false;
  /** 重连等待 */
  private timer: number | undefined;
  /** 超时判定：到点还没被清掉就断开重连 */
  private watchdog: number | undefined;
  private pinger: number | undefined;
  private readonly roomId: string;
  private readonly identity: () => { userId: string; nickname: string; avatar?: string };
  private readonly ev: RoomClientEvents;

  constructor(roomId: string, identity: () => { userId: string; nickname: string; avatar?: string }, ev: RoomClientEvents) {
    this.roomId = roomId;
    this.identity = identity;
    this.ev = ev;
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onVisible);
    this.connect();
  }

  private onVisible = () => {
    if (document.visibilityState !== 'visible' || this.stopped) return;
    if (this.ws?.readyState === WebSocket.OPEN && this.joined) return this.ping();
    this.retry = 0;
    this.connect();
  };

  private connect(): void {
    this.drop();
    this.ev.onState(this.retry === 0 ? 'connecting' : 'reconnecting');
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;
    const t0 = performance.now();
    const ms = () => `${Math.round(performance.now() - t0)} 毫秒`;
    debugNote('net', `房间 ${this.roomId} ${this.retry === 0 ? '开始连接' : `第 ${this.retry} 次重连`}`);
    this.arm(CONNECT_TIMEOUT_MS, '连接');
    ws.onopen = () => {
      debugNote('net', `连上 ${ms()}`);
      const { userId, nickname, avatar } = this.identity();
      const key = getDeviceKey();
      this.raw({
        t: 'hello',
        v: PROTOCOL_VERSION,
        userId,
        nickname,
        ...(avatar ? { avatar } : {}),
        ...(key ? { key } : {}),
        rapfi: engineUsable('renju'),
        multi: multiLikely(),
      });
      this.raw({ t: 'join', roomId: this.roomId, uiMode: trackedMode() ?? undefined });
      this.arm(JOIN_TIMEOUT_MS, '进房');
    };
    ws.onmessage = (e) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(e.data)) as ServerMessage;
      } catch {
        return;
      }
      if (this.joined) window.clearTimeout(this.watchdog);
      if (this.pingAt) {
        debugNote('net', `延迟 ${Math.round(performance.now() - this.pingAt)} 毫秒`);
        this.pingAt = 0;
      }
      switch (msg.t) {
        case 'room':
          this.resend(msg.room);
          if (!this.joined) {
            this.joined = true;
            debugNote('net', `进房 ${ms()}`);
            window.clearTimeout(this.watchdog);
            this.pinger = window.setInterval(() => this.ping(), PING_EVERY_MS);
            if (this.unsent) this.confirm();
          }
          this.retry = 0;
          this.ev.onState('open');
          this.ev.onRoom(msg.room);
          break;
        case 'error':
          this.unsent = null;
          if (msg.code === 'no-room' || msg.code === 'version') return this.fatal(msg.code);
          if (msg.code === 'banned') return this.fatal('kicked');
          if (msg.code === 'auth' && !this.authRetried) {
            this.authRetried = true;
            const before = this.identity().userId;
            void ensureAccount(true).then((key) => {
              // 没注册上：重连后再试一次注册
              if (!key) this.authRetried = false;
              // 换了新编号：整页重进，页面里的「我」才跟着换
              if (key && getUserId() !== before) location.reload();
              else this.reconnect();
            });
            return;
          }
          this.ev.onError(msg.message, msg.code);
          break;
        case 'chat':
          this.ev.onChat(msg.messages, msg.reset);
          break;
        case 'prop':
          this.ev.onProp?.(msg.from, msg.to, msg.kind);
          break;
        case 'emote':
          this.ev.onEmote?.(msg.from, msg.kind);
          break;
        case 'notice':
          this.ev.onError(msg.text, 'notice');
          break;
        case 'botJob':
          this.botJob(msg.job);
          break;
        case 'kicked':
        case 'replaced':
        case 'closed':
          return this.fatal(msg.t);
      }
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      debugNote('net', `断开 ${ms()}，代码 ${e.code}${e.reason ? ` ${e.reason}` : ''}`);
      this.reconnect();
    };
  }

  /** 服务器请这台设备替机器人算一步：算好交回。断线或超时后会再派同一步：算好了的直接再交一次，算失败的重新算 */
  private job: { id: string; answer: Promise<BotAnswer | null> } | null = null;
  private botJob(job: BotJob): void {
    const cur = this.job?.id === job.id ? this.job : (this.job = { id: job.id, answer: computeBotMove(job) });
    void cur.answer
      .then((a) => {
        if (!a) return;
        this.raw({ t: 'botResult', id: job.id, x: a.move.x, y: a.move.y, ...(a.winrate !== undefined ? { winrate: a.winrate } : {}), ...(a.speed ? { speed: a.speed } : {}), ...(a.ease !== undefined ? { ease: a.ease } : {}) });
        this.confirm();
      })
      .catch(() => {
        if (this.job === cur) this.job = null;
      });
  }

  /** 到点前没被清掉就断开重连；what 是在等什么，记进调试 */
  private arm(ms: number, what: string): void {
    window.clearTimeout(this.watchdog);
    this.watchdog = window.setTimeout(() => {
      debugNote('net', `${what}超时（${ms / 1000} 秒）`);
      this.reconnect();
    }, ms);
  }

  /** 发出 ping 的时间，收到下一条消息时算延迟 */
  private pingAt = 0;
  private ping(timeout = PONG_TIMEOUT_MS, what = '心跳回应'): void {
    this.raw({ t: 'ping' });
    this.pingAt = performance.now();
    this.arm(timeout, what);
  }

  /** 刚交了一步棋：很快就该有回应，没有就是连接断了 */
  private confirm(): void {
    if (this.joined && this.ws?.readyState === WebSocket.OPEN) this.ping(REPLY_TIMEOUT_MS, '落子回应');
  }

  /** 我刚下、还没见到上棋盘的一步，at 是哪一局第几手 */
  private unsent: { msg: ClientMessage; at: string; time: number } | null = null;
  /** 现在是哪一局第几手 */
  private position = '';
  /** 收到房间信息：局面变了说明那步交上了（或作废了），没变又是刚重连上就补交 */
  private resend(room: RoomView): void {
    this.position = `${room.game?.id}#${room.game?.moves.length}`;
    if (!this.unsent) return;
    if (this.unsent.at !== this.position || Date.now() - this.unsent.time > RESEND_WITHIN_MS) this.unsent = null;
    else if (!this.joined) this.raw(this.unsent.msg);
  }

  /** 丢掉当前连接（不再处理它的任何事件），清掉所有计时 */
  private drop(): void {
    window.clearTimeout(this.timer);
    window.clearTimeout(this.watchdog);
    window.clearInterval(this.pinger);
    const ws = this.ws;
    this.ws = null;
    this.joined = false;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
  }

  /** 断开当前连接，按退避时间重连 */
  private reconnect(): void {
    if (this.stopped) return;
    this.drop();
    this.ev.onState('reconnecting');
    const delay = Math.min(10_000, 500 * 2 ** this.retry++);
    debugNote('net', `${delay / 1000} 秒后重连`);
    this.timer = window.setTimeout(() => this.connect(), delay);
  }

  private fatal(reason: 'no-room' | 'kicked' | 'replaced' | 'version' | 'closed'): void {
    debugNote('net', `不再连接：${reason}`);
    this.stop();
    this.ev.onFatal(reason);
  }

  private raw(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  send(msg: ClientMessage): void {
    this.raw(msg);
    if (msg.t !== 'move') return;
    this.unsent = { msg, at: this.position, time: Date.now() };
    this.confirm();
  }

  stop(): void {
    this.stopped = true;
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onVisible);
    this.drop();
    this.ev.onState('closed');
  }
}
