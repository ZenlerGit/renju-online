import { PROTOCOL_VERSION, type BotJob, type ChatMessage, type ClientMessage, type RoomView, type ServerMessage } from '@renju/core';
import { computeBotMove } from './engine/bot.ts';
import { engineUsable } from './engine/analyze.ts';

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

/**
 * 房间连接：自动重连（手机切后台、断网后回来会自动恢复），
 * 每次连上都重新 hello + join，服务端按身份恢复座位。
 */
export class RoomClient {
  private ws: WebSocket | null = null;
  private retry = 0;
  private stopped = false;
  private timer: number | undefined;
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
    if (document.visibilityState === 'visible' && !this.stopped && (!this.ws || this.ws.readyState > 1)) {
      this.retry = 0;
      this.connect();
    }
  };

  private connect(): void {
    window.clearTimeout(this.timer);
    this.ev.onState(this.retry === 0 ? 'connecting' : 'reconnecting');
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      const { userId, nickname, avatar } = this.identity();
      this.raw({ t: 'hello', v: PROTOCOL_VERSION, userId, nickname, ...(avatar ? { avatar } : {}), rapfi: engineUsable('renju') });
      this.raw({ t: 'join', roomId: this.roomId });
    };
    ws.onmessage = (e) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(e.data)) as ServerMessage;
      } catch {
        return;
      }
      switch (msg.t) {
        case 'room':
          this.retry = 0;
          this.ev.onState('open');
          this.ev.onRoom(msg.room);
          break;
        case 'error':
          if (msg.code === 'no-room' || msg.code === 'version') return this.fatal(msg.code);
          if (msg.code === 'banned') return this.fatal('kicked');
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
    ws.onclose = () => {
      if (this.ws !== ws || this.stopped) return;
      this.ws = null;
      this.ev.onState('reconnecting');
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      this.timer = window.setTimeout(() => this.connect(), delay);
    };
  }

  /** 服务器请这台设备替机器人算一步：算好交回（同一步只算一次） */
  private lastJob = '';
  private botJob(job: BotJob): void {
    if (job.id === this.lastJob) return;
    this.lastJob = job.id;
    void computeBotMove(job)
      .then((a) => a && this.raw({ t: 'botResult', id: job.id, x: a.move.x, y: a.move.y, ...(a.winrate !== undefined ? { winrate: a.winrate } : {}), ...(a.speed ? { speed: a.speed } : {}) }))
      .catch(() => undefined);
  }

  private fatal(reason: 'no-room' | 'kicked' | 'replaced' | 'version' | 'closed'): void {
    this.stop();
    this.ev.onFatal(reason);
  }

  private raw(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  send(msg: ClientMessage): void {
    this.raw(msg);
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onVisible);
    this.ev.onState('closed');
    this.ws?.close();
    this.ws = null;
  }
}
