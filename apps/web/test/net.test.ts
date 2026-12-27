import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECT_TIMEOUT_MS, JOIN_TIMEOUT_MS, PING_EVERY_MS, PONG_TIMEOUT_MS, REPLY_TIMEOUT_MS, RESEND_WITHIN_MS, RoomClient } from '../src/net.ts';

import type { BotAnswer } from '../src/engine/bot.ts';

const bot = vi.hoisted(() => ({ compute: vi.fn<() => Promise<unknown>>() }));
vi.mock('../src/engine/bot.ts', () => ({ computeBotMove: bot.compute }));

/**
 * 房间连接的重连逻辑：用假时钟、假 WebSocket、假页面事件驱动 RoomClient，
 * 只看它建了几个连接、发了什么、显示什么状态。
 */

type Timer = { at: number; fn: () => void; every?: number };

class Clock {
  now = 0;
  private seq = 0;
  private timers = new Map<number, Timer>();
  setTimeout = (fn: () => void, ms = 0) => {
    this.timers.set(++this.seq, { at: this.now + ms, fn });
    return this.seq;
  };
  setInterval = (fn: () => void, ms = 0) => {
    this.timers.set(++this.seq, { at: this.now + ms, fn, every: ms });
    return this.seq;
  };
  clearTimeout = (id?: number) => void (id !== undefined && this.timers.delete(id));
  clearInterval = this.clearTimeout;
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      let next: [number, Timer] | undefined;
      for (const e of this.timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      const [id, t] = next;
      this.now = t.at;
      if (t.every) t.at += t.every;
      else this.timers.delete(id);
      t.fn();
    }
    this.now = end;
  }
}

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: { t: string }[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  recv(msg: object): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: '' });
  }
}

const ROOM = { t: 'room', room: {} };
let clock: Clock;
let page: EventTarget & { visibilityState: string };
let states: string[];
let client: RoomClient;
const saved: Record<string, unknown> = {};

function show(state: 'visible' | 'hidden'): void {
  page.visibilityState = state;
  page.dispatchEvent(new Event('visibilitychange'));
}
const last = () => FakeSocket.all[FakeSocket.all.length - 1];
const live = () => FakeSocket.all.filter((s) => !s.closed);

beforeEach(() => {
  clock = new Clock();
  FakeSocket.all = [];
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const win = Object.assign(new EventTarget(), {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
  });
  for (const k of ['window', 'document', 'location', 'WebSocket']) saved[k] = (globalThis as Record<string, unknown>)[k];
  Object.assign(globalThis, { window: win, document: page, location: { protocol: 'https:', host: 'example.test' }, WebSocket: FakeSocket });
  states = [];
  client = new RoomClient('123456', () => ({ userId: 'test-user-a', nickname: 'A' }), {
    onRoom: () => {},
    onState: (s) => states.push(s),
    onError: () => {},
    onChat: () => {},
    onFatal: () => {},
  });
});

afterEach(() => {
  client.stop();
  Object.assign(globalThis, saved);
});

/** 第 i 个连接连上并收到房间信息 */
function join(s = last()): void {
  s.open();
  s.recv(ROOM);
}

describe('房间连接重连', () => {
  it('连上后发 hello 和 join，收到房间信息显示已连接', () => {
    expect(last().url).toBe('wss://example.test/ws');
    join();
    expect(last().sent.map((m) => m.t)).toEqual(['hello', 'join']);
    expect(states[states.length - 1]).toBe('open');
  });

  it('卡在正在连接超过时限就关掉重连', () => {
    clock.advance(CONNECT_TIMEOUT_MS - 1);
    expect(FakeSocket.all).toHaveLength(1);
    clock.advance(1);
    expect(FakeSocket.all[0].closed).toBe(true);
    expect(states[states.length - 1]).toBe('reconnecting');
    clock.advance(500);
    expect(FakeSocket.all).toHaveLength(2);
    expect(live()).toHaveLength(1);
  });

  it('连上了但一直收不到房间信息也重连', () => {
    last().open();
    clock.advance(JOIN_TIMEOUT_MS);
    expect(FakeSocket.all[0].closed).toBe(true);
    clock.advance(500);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('定时发心跳，有回应就保持连接', () => {
    join();
    clock.advance(PING_EVERY_MS);
    expect(last().sent[last().sent.length - 1].t).toBe('ping');
    last().recv({ t: 'pong' });
    clock.advance(PING_EVERY_MS - 1);
    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0].closed).toBe(false);
  });

  it('心跳没回应就判定断开、重连', () => {
    join();
    clock.advance(PING_EVERY_MS + PONG_TIMEOUT_MS);
    expect(FakeSocket.all[0].closed).toBe(true);
    clock.advance(500);
    expect(FakeSocket.all).toHaveLength(2);
    join();
    expect(states[states.length - 1]).toBe('open');
  });

  it('切回页面时卡住的连接立刻重来，不等退避', () => {
    show('hidden');
    show('visible');
    expect(FakeSocket.all).toHaveLength(2);
    expect(FakeSocket.all[0].closed).toBe(true);
    expect(live()).toHaveLength(1);
  });

  it('切回页面时健康的连接不重连，只发一次心跳确认', () => {
    join();
    show('hidden');
    show('visible');
    expect(FakeSocket.all).toHaveLength(1);
    expect(last().sent[last().sent.length - 1].t).toBe('ping');
    clock.advance(PONG_TIMEOUT_MS);
    expect(FakeSocket.all[0].closed).toBe(true);
  });

  it('断线后在退避等待中切回页面，只建一个新连接', () => {
    join();
    last().drop();
    show('visible');
    expect(FakeSocket.all).toHaveLength(2);
    join();
    clock.advance(15_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('重连退避越来越长，最长 10 秒；连上后从头算', () => {
    const gaps: number[] = [];
    for (let i = 0; i < 6; i++) {
      last().drop();
      const before = clock.now;
      const n = FakeSocket.all.length;
      while (FakeSocket.all.length === n) clock.advance(100);
      gaps.push(clock.now - before);
    }
    expect(gaps).toEqual([500, 1000, 2000, 4000, 8000, 10000]);
    join();
    last().drop();
    clock.advance(500);
    expect(FakeSocket.all).toHaveLength(8);
  });

  it('被请出房间后不再重连', () => {
    join();
    last().recv({ t: 'kicked' });
    clock.advance(60_000);
    show('visible');
    expect(FakeSocket.all).toHaveLength(1);
  });
});

describe('下了一步棋，连接其实已经断了', () => {
  const at = (n: number, id = 'g1') => ({ t: 'room', room: { game: { id, moves: Array.from({ length: n }) } } });
  const moves = (s = last()) => s.sent.filter((m) => m.t === 'move');
  const enter = (msg: object) => (last().open(), last().recv(msg));
  const MOVE = { t: 'move', x: 7, y: 7 } as const;
  /** 下一步，没回应，重连上来 */
  const lose = (after: object) => {
    enter(at(4));
    client.send(MOVE);
    clock.advance(REPLY_TIMEOUT_MS + 500);
    expect(FakeSocket.all).toHaveLength(2);
    enter(after);
  };

  it('几秒没回应就重连，局面没变就补交', () => {
    lose(at(4));
    expect(moves()).toEqual([MOVE]);
  });

  it('其实交上了：重连后不再交', () => {
    lose(at(5));
    expect(moves()).toEqual([]);
  });

  it('已经换了一局：不补交', () => {
    lose(at(4, 'g2'));
    expect(moves()).toEqual([]);
  });

  it('有回应就不重连，之后再断线也不重复交', () => {
    enter(at(4));
    client.send(MOVE);
    last().recv(at(5));
    clock.advance(REPLY_TIMEOUT_MS + 1000);
    expect(FakeSocket.all).toHaveLength(1);
    last().drop();
    clock.advance(500);
    enter(at(5));
    expect(moves()).toEqual([]);
  });

  it('服务器说这步不行：不补交', () => {
    enter(at(4));
    client.send(MOVE);
    last().recv({ t: 'error', code: 'bad-request', message: '' });
    last().drop();
    clock.advance(500);
    enter(at(4));
    expect(moves()).toEqual([]);
  });

  it('断线中下的一步重连后补交；隔太久就不交了', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    enter(at(4));
    last().drop();
    client.send(MOVE);
    clock.advance(500);
    enter(at(4));
    expect(moves()).toEqual([MOVE]);
    last().drop();
    now.mockReturnValue(1_000_000 + RESEND_WITHIN_MS + 1);
    clock.advance(500);
    enter(at(4));
    expect(moves()).toEqual([]);
    now.mockRestore();
  });
});

describe('本机账号服务器不认识（换过数据库）', () => {
  const AUTH = { t: 'error', code: 'auth', message: '' };
  let reload: ReturnType<typeof vi.fn>;
  /** 注册接口返回什么：null 表示请求失败 */
  function setup(reply: (body: { userId?: string }) => { userId: string; key: string } | null) {
    const mem = new Map([['renju.userId', 'test-user-a'], ['renju.deviceKey', 'old-key-12345678']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      const data = reply(JSON.parse(init.body) as { userId?: string });
      return { ok: !!data, json: async () => data };
    });
    vi.stubGlobal('fetch', fetchMock);
    reload = vi.fn();
    (location as unknown as { reload: unknown }).reload = reload;
    return fetchMock;
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));
  afterEach(() => vi.unstubAllGlobals());

  it('沿用原编号拿到新钥匙，自动连回房间', async () => {
    setup((b) => ({ userId: b.userId!, key: 'new-key-12345678' }));
    last().open();
    last().recv(AUTH);
    await settle();
    clock.advance(500);
    last().open();
    expect(last().sent[0]).toMatchObject({ t: 'hello', userId: 'test-user-a', key: 'new-key-12345678' });
    last().recv(ROOM);
    expect(states[states.length - 1]).toBe('open');
    expect(reload).not.toHaveBeenCalled();
  });

  it('服务器发了新编号就刷新页面', async () => {
    setup(() => ({ userId: 'test-user-b', key: 'new-key-12345678' }));
    last().open();
    last().recv(AUTH);
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('没注册上，重连后再试', async () => {
    let up = false;
    const fetchMock = setup((b) => (up ? { userId: b.userId!, key: 'new-key-12345678' } : null));
    last().open();
    last().recv(AUTH);
    await settle();
    up = true;
    clock.advance(500);
    last().open();
    last().recv(AUTH);
    await settle();
    clock.advance(1000);
    last().open();
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/account/register')).toHaveLength(2);
    expect(last().sent[0]).toMatchObject({ key: 'new-key-12345678' });
  });
});

describe('替机器人算棋', () => {
  const JOB = { t: 'botJob', job: { id: 'job-1', rule: 'renju', moves: [], level: 5, nodes: 1, maxMs: 1000 } };
  const answers = (s: FakeSocket) => s.sent.filter((m) => m.t === 'botResult');
  const settle = () => new Promise((r) => setImmediate(r));
  beforeEach(() => void bot.compute.mockReset());

  it('算好时正好断线：重连后服务器再派同一步，直接交回算好的点', async () => {
    let done!: (a: BotAnswer) => void;
    bot.compute.mockReturnValue(new Promise((ok) => (done = ok as typeof done)));
    const a = last()!;
    a.open();
    a.recv(ROOM);
    a.recv(JOB);
    a.drop();
    done({ move: { x: 7, y: 7 } });
    await settle();
    clock.advance(1_000);
    const b = last()!;
    expect(b).not.toBe(a);
    b.open();
    b.recv(ROOM);
    b.recv(JOB);
    await settle();
    expect(bot.compute).toHaveBeenCalledTimes(1);
    expect(answers(b)).toEqual([{ t: 'botResult', id: 'job-1', x: 7, y: 7 }]);
  });

  it('交了结果没回应：几秒就重连', async () => {
    bot.compute.mockResolvedValue({ move: { x: 7, y: 7 } });
    const a = last()!;
    a.open();
    a.recv(ROOM);
    a.recv(JOB);
    await settle();
    clock.advance(REPLY_TIMEOUT_MS);
    expect(a.closed).toBe(true);
  });

  it('这次算失败了：服务器再派同一步时重新算', async () => {
    bot.compute.mockRejectedValueOnce(new Error('引擎出错了')).mockResolvedValueOnce({ move: { x: 8, y: 8 } });
    const a = last()!;
    a.open();
    a.recv(ROOM);
    a.recv(JOB);
    await settle();
    expect(answers(a)).toEqual([]);
    a.recv(JOB);
    await settle();
    expect(answers(a)).toEqual([{ t: 'botResult', id: 'job-1', x: 8, y: 8 }]);
  });
});
