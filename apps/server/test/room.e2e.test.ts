import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type ChatMessage, type ClientMessage, type RoomView, type ServerMessage } from '@renju/core';

/**
 * 服务端端到端测试：启动真正的服务进程（临时数据库），用 WebSocket 客户端模拟多个玩家。
 * 只通过协议交互，不依赖 room.ts 的内部实现。
 */

const PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'renju-test-'));
  server = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/index.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_FILE: join(dir, 'test.db') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  await new Promise<void>((ok, fail) => {
    const t = setTimeout(() => fail(new Error('服务没有启动：' + log)), 15000);
    const on = (b: Buffer) => {
      log += b.toString();
      if (log.includes('已启动')) {
        clearTimeout(t);
        ok();
      }
    };
    server.stdout!.on('data', on);
    server.stderr!.on('data', on);
    server.on('exit', (code) => fail(new Error(`服务退出 ${code}：${log}`)));
  });
}, 20000);

afterAll(() => {
  server?.kill();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 上数据库文件可能还被占用 */
  }
});

let ipSeq = 1;
/** 服务端要求身份至少 8 位 */
const uid = (s: string) => `test-user-${s}`;
async function createRoom(userId: string, config?: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${BASE}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${ipSeq++}` },
    body: JSON.stringify({ userId: uid(userId), config: { firstTeam: 0, ...config } }), // 后台默认“随机先后手”，测试固定房主先手
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { roomId: string }).roomId;
}

class Player {
  ws!: WebSocket;
  room: RoomView | null = null;
  chat: ChatMessage[] = [];
  errors: string[] = [];
  notices: string[] = [];
  fatal: string | null = null;
  private waiters: (() => void)[] = [];

  readonly userId: string;
  readonly nickname: string;
  constructor(id: string, nickname: string) {
    this.userId = uid(id);
    this.nickname = nickname;
  }

  static async join(roomId: string, userId: string, nickname = userId): Promise<Player> {
    const p = new Player(userId, nickname);
    await p.connect(roomId);
    return p;
  }

  async connect(roomId: string): Promise<void> {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { perMessageDeflate: false });
    this.ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as ServerMessage;
      if (msg.t === 'room') this.room = msg.room;
      else if (msg.t === 'chat') this.chat = msg.reset ? msg.messages : [...this.chat, ...msg.messages];
      else if (msg.t === 'error') this.errors.push(msg.code);
      else if (msg.t === 'notice') this.notices.push(msg.text);
      else if (msg.t === 'kicked' || msg.t === 'replaced') this.fatal = msg.t;
      for (const w of this.waiters.splice(0)) w();
    });
    await new Promise<void>((ok, fail) => {
      this.ws.once('open', () => ok());
      this.ws.once('error', fail);
    });
    this.send({ t: 'hello', v: PROTOCOL_VERSION, userId: this.userId, nickname: this.nickname });
    this.send({ t: 'join', roomId });
    await this.until((r) => r !== null);
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  /** 等到房间快照满足条件（最多 3 秒） */
  async until(pred: (r: RoomView) => boolean, what = '条件', ms = 3000): Promise<RoomView> {
    const deadline = Date.now() + ms;
    while (!(this.room && pred(this.room))) {
      if (Date.now() > deadline) throw new Error(`${this.userId} 等待超时：${what}；最后错误 ${this.errors.join(',')}`);
      await new Promise<void>((ok) => {
        this.waiters.push(ok);
        setTimeout(ok, 100);
      });
    }
    return this.room!;
  }

  async untilError(code: string): Promise<void> {
    const deadline = Date.now() + 3000;
    while (!this.errors.includes(code)) {
      if (Date.now() > deadline) throw new Error(`${this.userId} 没有收到错误 ${code}，收到 ${this.errors.join(',')}`);
      await new Promise((ok) => setTimeout(ok, 50));
    }
  }

  async untilChat(pred: (m: ChatMessage) => boolean, what = '聊天'): Promise<ChatMessage> {
    const deadline = Date.now() + 3000;
    for (;;) {
      const m = this.chat.find(pred);
      if (m) return m;
      if (Date.now() > deadline) throw new Error(`${this.userId} 没有收到${what}；现有：${this.chat.map((c) => c.text).join(' | ')}`);
      await new Promise((ok) => setTimeout(ok, 50));
    }
  }

  close(): void {
    this.ws.close();
  }
}

const seatedIds = (r: RoomView) => r.seats.flat().map((s) => s?.userId ?? null);
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** 建房 → 入座 → 全员准备 → 房主开始。players[0] 是房主。 */
async function startGame(players: Player[], layout: [number, number][], host: Player): Promise<void> {
  players.forEach((p, i) => p.send({ t: 'sit', team: layout[i]![0] as 0 | 1, seat: layout[i]![1] }));
  await host.until((r) => seatedIds(r).filter(Boolean).length === players.length, '全员入座');
  players.forEach((p) => p.send({ t: 'ready', ready: true }));
  await host.until((r) => r.seats.flat().every((s) => s?.ready), '全员准备');
  host.send({ t: 'start' });
  await Promise.all(players.map((p) => p.until((r) => r.status === 'playing', '开局')));
}

async function move(p: Player, x: number, y: number): Promise<void> {
  // 先等到自己的快照里轮到自己，避免上一手的广播还没到就发出
  const before = await p.until((r) => r.status !== 'playing' || r.game?.turn?.userId === p.userId, `轮到 ${p.userId}`);
  const n = before.game!.moves.length;
  p.send({ t: 'move', x, y });
  await p.until((r) => (r.game?.moves.length ?? 0) > n || r.status !== 'playing', `落子 ${x},${y}`);
}

describe('房间流程（端到端）', () => {
  it('入座、准备、开局、轮次校验、五连获胜、再来一局交换先手', async () => {
    const id = await createRoom('a1');
    const a = await Player.join(id, 'a1', '甲');
    const b = await Player.join(id, 'b1', '乙');
    expect(a.room!.hostId).toBe(uid('a1'));
    await startGame([a, b], [[0, 0], [1, 0]], a);

    // 不是自己的回合不能下
    b.send({ t: 'move', x: 0, y: 0 });
    await b.untilError('not-your-turn');

    for (let i = 0; i < 4; i++) {
      await move(a, 3 + i, 7);
      await move(b, 3 + i, 9);
    }
    // 已有子的位置不能下
    a.send({ t: 'move', x: 3, y: 9 });
    await a.untilError('occupied');
    await move(a, 7, 7);
    const r = await b.until((r) => r.status === 'waiting', '对局结束');
    expect(r.game!.result).toMatchObject({ kind: 'win', winner: 0 });
    await b.untilChat((m) => m.userId === null && m.text.includes('甲队获胜'), '结束系统消息');

    // 再来一局：玩家留在座位上，先手方交换
    expect(seatedIds(r)).toEqual([uid('a1'), uid('b1')]);
    a.send({ t: 'ready', ready: true });
    b.send({ t: 'ready', ready: true });
    await a.until((r) => r.seats.flat().every((s) => s?.ready));
    a.send({ t: 'start' });
    const g2 = await a.until((r) => r.status === 'playing' && r.game!.number === 2);
    expect(g2.game!.turn!.userId).toBe(uid('b1'));
    a.close();
    b.close();
  });

  it('悔棋：对方同意撤回两手；被拒绝也消耗次数；发起方不能自己回应', async () => {
    const id = await createRoom('u1');
    const a = await Player.join(id, 'u1');
    const b = await Player.join(id, 'u2');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    await move(a, 7, 7);
    await move(b, 8, 8);

    a.send({ t: 'undo' });
    await b.until((r) => r.request?.kind === 'undo');
    a.send({ t: 'answer', accept: true });
    await a.untilError('no-request');
    // 请求期间不能落子
    a.send({ t: 'move', x: 1, y: 1 });
    await a.untilError('request-pending');
    b.send({ t: 'answer', accept: true });
    let r = await a.until((r) => r.request === null && r.game!.moves.length === 0, '悔棋成功');
    expect(r.game!.undoUsed).toEqual([1, 0]);
    expect(r.game!.turn!.userId).toBe(uid('u1'));

    await move(a, 7, 7);
    await move(b, 8, 8);
    a.send({ t: 'undo' });
    await b.until((r) => r.request?.kind === 'undo');
    b.send({ t: 'answer', accept: false });
    r = await a.until((r) => r.request === null, '悔棋被拒');
    expect(r.game!.moves.length).toBe(2);
    expect(r.game!.undoUsed).toEqual([2, 0]);
    a.close();
    b.close();
  });

  it('2v2 认输需要队友同意；对方不能代答', async () => {
    const id = await createRoom('h');
    const p = await Promise.all(['h', 'h2', 'g1', 'g2'].map((u) => Player.join(id, u)));
    {
      p[0]!.send({ t: 'config', patch: { teamSizes: [2, 2] } });
      await p[0]!.until((r) => r.config.teamSizes[0] === 2);
    }
    await startGame(p, [[0, 0], [0, 1], [1, 0], [1, 1]], p[0]!);
    const [h, h2, g1] = p as [Player, Player, Player, Player];

    h.send({ t: 'resign' });
    await h2.until((r) => r.request?.kind === 'resign');
    g1.send({ t: 'answer', accept: true });
    await g1.untilError('no-request');
    // 认输请求只给本队看
    expect(g1.room!.request).toBeNull();
    h2.send({ t: 'answer', accept: true });
    const r = await g1.until((r) => r.status === 'waiting', '认输生效');
    expect(r.game!.result).toMatchObject({ kind: 'win', winner: 1 });
    p.forEach((x) => x.close());
  });

  it('和棋：只能在本方回合提出，对方同意后和棋', async () => {
    const id = await createRoom('d1');
    const a = await Player.join(id, 'd1');
    const b = await Player.join(id, 'd2');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    b.send({ t: 'draw' });
    await b.untilError('not-your-turn');
    a.send({ t: 'draw' });
    await b.until((r) => r.request?.kind === 'draw');
    b.send({ t: 'answer', accept: true });
    const r = await a.until((r) => r.status === 'waiting');
    expect(r.game!.result).toMatchObject({ kind: 'draw' });
    a.close();
    b.close();
  });
});

describe('约战房：建房带设置、坐满也要准备', () => {
  it('建房时的规则、先手、局时生效；进房先在观战席，坐满不开局，全员准备才开', async () => {
    const id = await createRoom('q1', { rule: 'renju', firstTeam: 1, clock: { gameSeconds: 300 }, autoStart: true, bogus: 1 });
    const a = await Player.join(id, 'q1', '房主');
    expect(a.room!.config).toMatchObject({ rule: 'renju', firstTeam: 1, clock: { gameSeconds: 300 } });
    a.send({ t: 'sit', team: 0, seat: 0 });
    await a.until((r) => r.seats[0][0]?.userId === uid('q1'));
    const b = await Player.join(id, 'q2', '好友');
    // 进房在观战席，不自动上座
    expect(b.room!.seats[1][0]).toBeNull();
    b.send({ t: 'sit', team: 1, seat: 0 });
    await a.until((r) => r.seats[1][0]?.userId === uid('q2'));
    await new Promise((res) => setTimeout(res, 200));
    expect(a.room!.status).toBe('waiting');
    a.send({ t: 'ready', ready: true });
    b.send({ t: 'ready', ready: true });
    const r = await a.until((r) => r.status === 'playing', '全员准备后开局', 8000);
    // 乙队先手：好友执黑先走
    expect(r.game!.turn!.userId).toBe(uid('q2'));
    a.close();
    b.close();
  });

  it('约战房 1 对 1 加机器人坐满，房主没准备就不开局', async () => {
    const id = await createRoom('q5', { autoStart: true });
    const a = await Player.join(id, 'q5', '房主');
    a.send({ t: 'sit', team: 0, seat: 0 });
    await a.until((r) => r.seats[0][0]?.userId === uid('q5'));
    a.send({ t: 'addBot', team: 1, seat: 0, level: 1 });
    await a.until((r) => !!r.seats[1][0]?.bot, '机器人入座');
    await new Promise((res) => setTimeout(res, 200));
    expect(a.room!.status).toBe('waiting');
    a.close();
  });

  it('没开自动开局的房间坐满后仍要准备', async () => {
    const id = await createRoom('q3');
    const a = await Player.join(id, 'q3', '甲');
    const b = await Player.join(id, 'q4', '乙');
    a.send({ t: 'sit', team: 0, seat: 0 });
    b.send({ t: 'sit', team: 1, seat: 0 });
    const r = await a.until((r) => r.seats.flat().every((s) => !!s));
    expect(r.status).toBe('waiting');
    a.close();
    b.close();
  });
});

describe('房主、座位与连接', () => {
  it('非房主不能改设置；离开房间立即转交房主；系统消息', async () => {
    const id = await createRoom('o1');
    const a = await Player.join(id, 'o1', '房主甲');
    const b = await Player.join(id, 'o2', '路人乙');
    b.send({ t: 'config', patch: { teamSizes: [2, 2] } });
    await b.untilError('not-host');

    b.send({ t: 'sit', team: 1, seat: 0 });
    await a.untilChat((m) => m.text.includes('路人乙 坐到了乙队 1 号位'), '入座消息');
    await a.untilChat((m) => m.text.includes('路人乙 进入了房间'), '进入消息');

    // 房主在观战席、有人坐下：房主交给座位上的人
    await b.until((r) => r.hostId === uid('o2'), '房主跟座位走');
    await a.untilChat((m) => m.text.includes('房主交给了 路人乙'), '转交消息');

    a.send({ t: 'leave' });
    const r = await b.until((r) => !r.spectators.some((s) => s.userId === uid('o1')), '离开');
    expect(r.hostId).toBe(uid('o2'));
    await b.untilChat((m) => m.text.includes('房主甲 离开了房间'), '离开消息');
    b.close();
  });

  it('座位上的人都准备好：3 秒倒计时后自动开局，取消准备就停', async () => {
    const id = await createRoom('cd1');
    const a = await Player.join(id, 'cd1');
    const b = await Player.join(id, 'cd2');
    a.send({ t: 'sit', team: 0, seat: 0 });
    b.send({ t: 'sit', team: 1, seat: 0 });
    await a.until((r) => r.seats.flat().every((s) => !!s));
    a.send({ t: 'ready', ready: true });
    b.send({ t: 'ready', ready: true });
    await a.until((r) => r.startAt !== null, '开始倒计时');
    b.send({ t: 'ready', ready: false });
    await a.until((r) => r.startAt === null, '取消准备停止倒计时');
    b.send({ t: 'ready', ready: true });
    const r = await a.until((r) => r.startAt !== null, '重新倒计时');
    expect(r.startAt! - r.now).toBeGreaterThan(2000);
    const g = await a.until((r) => r.status === 'playing', '自动开局', 6000);
    expect(g.startAt).toBeNull();
    a.close();
    b.close();
  });

  it('同一身份在第二个页面进入，前一个页面被断开', async () => {
    const id = await createRoom('r1');
    const first = await Player.join(id, 'r1');
    const second = await Player.join(id, 'r1');
    await sleep(200);
    expect(first.fatal).toBe('replaced');
    expect(second.room!.spectators.filter((s) => s.userId === uid('r1')).length).toBe(1);
    second.close();
  });

  it('对局中玩家不能起身；断线重连回到原座位', async () => {
    const id = await createRoom('s1');
    const a = await Player.join(id, 's1');
    const b = await Player.join(id, 's2');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    b.send({ t: 'stand' });
    await b.untilError('in-game');
    b.close();
    await a.until((r) => r.seats[1][0]?.online === false, '显示掉线');
    const b2 = await Player.join(id, 's2');
    const r = await b2.until((r) => r.seats[1][0]?.online === true, '重连');
    expect(r.seats[1][0]!.userId).toBe(uid('s2'));
    expect(r.status).toBe('playing');
    a.close();
    b2.close();
  });
});

describe('聊天（端到端）', () => {
  it('分开模式：对局中玩家看不到观众频道；切换模式只影响之后的消息；禁言', async () => {
    const id = await createRoom('c1');
    const a = await Player.join(id, 'c1');
    const b = await Player.join(id, 'c2');
    const watcher = await Player.join(id, 'w1', '观众丙');
    await startGame([a, b], [[0, 0], [1, 0]], a);

    // 一个频道模式下观众说话，玩家能看到
    watcher.send({ t: 'chat', channel: 'public', text: '加油' });
    await a.untilChat((m) => m.text === '加油');

    a.send({ t: 'config', patch: { chatMode: 'split' } });
    await a.until((r) => r.config.chatMode === 'split', '对局中切换模式');
    await sleep(1100); // 每人每秒 1 条
    watcher.send({ t: 'chat', channel: 'public', text: '场外指导' });
    await watcher.untilChat((m) => m.text === '场外指导');
    await sleep(300);
    expect(a.chat.some((m) => m.text === '场外指导')).toBe(false);
    // 玩家在观众频道发言不合法
    a.send({ t: 'chat', channel: 'public', text: 'x' });
    await a.untilError('bad-channel');
    // 观众能看到玩家频道
    await sleep(1100);
    a.send({ t: 'chat', channel: 'players', text: '我先下了' });
    await watcher.untilChat((m) => m.text === '我先下了');

    // 发送太快
    watcher.send({ t: 'chat', channel: 'public', text: '1' });
    watcher.send({ t: 'chat', channel: 'public', text: '2' });
    await watcher.untilError('rate-limit');

    // 禁言
    a.send({ t: 'mute', userId: uid('w1'), muted: true });
    await watcher.until((r) => r.muted.includes(uid('w1')));
    await sleep(1100);
    watcher.send({ t: 'chat', channel: 'public', text: '还能说吗' });
    await watcher.untilError('muted');

    // 对局结束后观众频道公开
    a.send({ t: 'resign' });
    await a.until((r) => r.status === 'waiting');
    await a.untilChat((m) => m.text === '场外指导', '赛后公开');
    [a, b, watcher].forEach((p) => p.close());
  });
});

describe('机器人补位（端到端）', () => {
  it('只有房主能加机器人；机器人自动应手、同意悔棋；机器人执先时开局就落子', async () => {
    const id = await createRoom('k1');
    const a = await Player.join(id, 'k1');
    const b = await Player.join(id, 'k2');
    b.send({ t: 'addBot', team: 1, seat: 0, level: 1 });
    await b.untilError('not-host');
    a.send({ t: 'addBot', team: 1, seat: 0, level: 1 });
    let r = await a.until((r) => r.seats[1][0]?.bot === 1, '机器人入座');
    expect(r.seats[1][0]!.ready).toBe(true);
    // 机器人的座位别人不能坐
    b.send({ t: 'sit', team: 1, seat: 0 });
    await b.untilError('seat-taken');

    a.send({ t: 'sit', team: 0, seat: 0 });
    a.send({ t: 'ready', ready: true });
    await a.until((r) => r.seats[0][0]?.ready === true);
    a.send({ t: 'start' });
    await a.until((r) => r.status === 'playing', '开局');
    await move(a, 7, 7);
    r = await a.until((r) => r.game!.moves.length === 2, '机器人应手');
    expect(r.game!.turn!.userId).toBe(uid('k1'));

    // 悔棋：机器人同意，撤回两手后又轮到人
    a.send({ t: 'undo' });
    r = await a.until((r) => r.request === null && r.game!.moves.length === 0, '机器人同意悔棋');
    expect(r.game!.undoUsed).toEqual([1, 0]);

    a.send({ t: 'resign' });
    await a.until((r) => r.status === 'waiting', '认输');
    // 再来一局交换先手：机器人执先，开局后自己落子
    expect(seatedIds(a.room!)[1]).toMatch(/^bot:1:/);
    a.send({ t: 'ready', ready: true });
    await a.until((r) => r.seats[0][0]?.ready === true);
    a.send({ t: 'start' });
    r = await a.until((r) => r.status === 'playing' && r.game!.moves.length === 1, '机器人执先落子');
    // 对局中不能移除机器人
    a.send({ t: 'removeBot', team: 1, seat: 0 });
    await a.untilError('in-game');
    a.send({ t: 'resign' });
    await a.until((r) => r.status === 'waiting');
    a.send({ t: 'removeBot', team: 1, seat: 0 });
    await a.until((r) => r.seats[1][0] === null, '移除机器人');
    a.close();
    b.close();
  });
});

describe('开局规则（端到端）', () => {
  it('一手交换：先手方摆三颗，对方选颜色；开局中不能直接落子、不能悔棋', async () => {
    const id = await createRoom('o1');
    const a = await Player.join(id, 'o1');
    const b = await Player.join(id, 'o2');
    a.send({ t: 'config', patch: { opening: 'swap1' } });
    await a.until((r) => r.config.opening === 'swap1');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    let r = await a.until((r) => r.game?.turn?.opening?.kind === 'place');
    expect(r.game!.turn!.userId).toBe(uid('o1'));
    a.send({ t: 'move', x: 7, y: 7 });
    await a.untilError('opening');
    a.send({ t: 'opening', action: { type: 'place', points: [{ x: 7, y: 7 }, { x: 8, y: 8 }, { x: 6, y: 6 }] } });
    r = await b.until((r) => r.game?.turn?.opening?.kind === 'color', '轮到乙选颜色');
    expect(r.game!.moves).toHaveLength(3);
    b.send({ t: 'undo' });
    await b.untilError('undo-empty');
    // 乙选执黑：甲执白下第 4 手
    b.send({ t: 'opening', action: { type: 'color', stone: 'black' } });
    r = await a.until((r) => r.game!.colors[1] === 'black' && !r.game!.turn!.opening, '开局结束');
    expect(r.game!.turn).toMatchObject({ userId: uid('o1'), stone: 'white' });
    await move(a, 0, 0);
    await b.until((r) => r.game!.turn!.userId === uid('o2'), '轮到乙');
    a.close();
    b.close();
  });

  it('机器人按 RIF 走完开局', async () => {
    const id = await createRoom('o3');
    const a = await Player.join(id, 'o3');
    a.send({ t: 'config', patch: { opening: 'rif' } });
    await a.until((r) => r.config.opening === 'rif');
    a.send({ t: 'addBot', team: 0, seat: 0, level: 1 });
    a.send({ t: 'sit', team: 1, seat: 0 });
    a.send({ t: 'ready', ready: true });
    await a.until((r) => r.seats[1][0]?.ready === true && !!r.seats[0][0]?.bot);
    a.send({ t: 'start' });
    // 机器人先摆 26 种开局之一
    let r = await a.until((r) => r.game?.turn?.opening?.kind === 'color', '机器人摆完前三手');
    expect(r.game!.moves.map((m) => m.stone)).toEqual(['black', 'white', 'black']);
    expect(r.game!.moves[0]).toMatchObject({ x: 7, y: 7 });
    // 人选执白（不交换），自己下第 4 手；机器人打 2 个点；人选一个
    a.send({ t: 'opening', action: { type: 'color', stone: 'white' } });
    r = await a.until((r) => r.game?.turn?.opening?.kind === 'place', '人下第 4 手');
    a.send({ t: 'opening', action: { type: 'place', points: [{ x: 2, y: 2 }] } });
    r = await a.until((r) => r.game?.turn?.opening?.kind === 'pick', '机器人打点');
    const step = r.game!.turn!.opening!;
    if (step.kind !== 'pick') throw new Error();
    expect(step.offers).toHaveLength(2);
    a.send({ t: 'opening', action: { type: 'pick', point: step.offers[1]! } });
    r = await a.until((r) => r.game!.moves.length === 5 && !r.game!.turn!.opening, '开局结束');
    expect(r.game!.turn).toMatchObject({ userId: uid('o3'), stone: 'white' });
    a.close();
  });
});

describe('复盘（端到端）', () => {
  it('复盘位直播、分支、房主接管、历史对局列表、新对局开始时结束', async () => {
    const id = await createRoom('r1');
    const a = await Player.join(id, 'r1');
    const b = await Player.join(id, 'r2');
    const w = await Player.join(id, 'r3');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    // 对局中不能复盘
    w.send({ t: 'review', op: { op: 'sit' } });
    await w.untilError('in-game');
    await move(a, 7, 7);
    await move(b, 8, 8);
    await move(a, 7, 8);
    a.send({ t: 'resign' });
    await a.until((r) => r.status === 'waiting');

    // 观众坐上复盘位，默认复盘刚结束的一局（停在最后一手）
    w.send({ t: 'review', op: { op: 'sit' } });
    let r = await a.until((r) => r.review?.by === uid('r3'), '复盘位直播');
    expect(r.review!.gameNumber).toBe(1);
    expect(r.review!.tree.nodes).toHaveLength(4);
    // 别人不能操作
    b.send({ t: 'review', op: { op: 'back' } });
    await b.untilError('not-reviewer');
    b.send({ t: 'review', op: { op: 'sit' } });
    await b.untilError('seat-taken');
    // 后退两手，摆一个分支
    w.send({ t: 'review', op: { op: 'back' } });
    w.send({ t: 'review', op: { op: 'back' } });
    w.send({ t: 'review', op: { op: 'play', x: 0, y: 0 } });
    r = await b.until((r) => r.review!.tree.nodes.length === 5, '分支直播');
    expect(r.review!.tree.nodes[r.review!.tree.cursor]!.move).toEqual({ x: 0, y: 0 });
    // 摆在已有子上不行
    w.send({ t: 'review', op: { op: 'play', x: 7, y: 7 } });
    await w.untilError('occupied');

    // 房主直接接管复盘位
    a.send({ t: 'review', op: { op: 'sit' } });
    await w.until((r) => r.review?.by === uid('r1'), '房主接管');
    a.send({ t: 'review', op: { op: 'kick' } });
    await w.until((r) => r.review?.by === null, '房主让人下来');

    // 历史对局列表
    const res = await fetch(`${BASE}/api/rooms/${id}/games`);
    const { games } = (await res.json()) as { games: { id: string; number: number; moves: number }[] };
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({ number: 1, moves: 3 });
    w.send({ t: 'review', op: { op: 'sit' } });
    await w.until((r) => r.review?.by === uid('r3'));
    w.send({ t: 'review', op: { op: 'load', gameId: null } });
    r = await a.until((r) => r.review!.tree.nodes.length === 1 && r.review!.gameNumber === null, '空棋盘');
    w.send({ t: 'review', op: { op: 'load', gameId: games[0]!.id } });
    r = await a.until((r) => r.review!.gameNumber === 1 && r.review!.tree.nodes.length === 4, '载入历史对局');

    // 局面分析：只有复盘位能点，结果大家都看到（测试环境没有 Rapfi，用简易 AI，标记为非强力引擎）
    b.send({ t: 'review', op: { op: 'analyze' } });
    await b.untilError('not-reviewer');
    w.send({ t: 'review', op: { op: 'back' } });
    w.send({ t: 'review', op: { op: 'analyze' } });
    r = await a.until((r) => r.review!.analyses.some((x) => x.status === 'done'), '分析结果');
    const an = r.review!.analyses[0]!;
    expect(an.node).toBe(r.review!.tree.cursor);
    expect(an.points.length).toBeGreaterThan(0);
    expect(an.strong).toBe(false);

    // 新对局开始，复盘结束
    for (const p of [a, b]) p.send({ t: 'ready', ready: true });
    await a.until((r) => r.seats.flat().every((s) => s?.ready));
    a.send({ t: 'start' });
    r = await w.until((r) => r.status === 'playing');
    expect(r.review).toBeNull();
    [a, b, w].forEach((p) => p.close());
  });
});

describe('房主请下座位、请出后不能再进、对局中棋手禁言', () => {
  it('请下座位：人回到观战席还在房间；请出后再进被拒', async () => {
    const id = await createRoom('k1');
    const a = await Player.join(id, 'k1', '房主');
    const b = await Player.join(id, 'k2', '路人');
    a.send({ t: 'config', patch: { teamSizes: [1, 2] } });
    await a.until((r) => r.seats[1].length === 2, '乙队 2 人');
    a.send({ t: 'sit', team: 0, seat: 0 });
    await a.until((r) => r.seats[0][0]?.userId === a.userId, '房主入座');
    b.send({ t: 'sit', team: 1, seat: 0 });
    await a.until((r) => r.seats[1][0]?.userId === b.userId, 'b 入座');
    a.send({ t: 'unseat', userId: b.userId });
    const r = await a.until((r) => !r.seats[1][0], 'b 被请下');
    expect(r.spectators.some((s) => s.userId === b.userId)).toBe(true);
    expect(b.fatal).toBeNull();
    a.send({ t: 'kick', userId: b.userId });
    await a.until((r) => !r.spectators.some((s) => s.userId === b.userId), 'b 被请出');
    const again = new Player('k2', '路人');
    await expect(again.connect(id)).rejects.toThrow();
    expect(again.errors).toContain('banned');
    again.close();
    a.close();
    b.close();
  });

  it('开了棋手禁言：对局中棋手不能发、看不到观众的话；观众照常', async () => {
    const id = await createRoom('m1');
    const a = await Player.join(id, 'm1', '甲');
    const b = await Player.join(id, 'm2', '乙');
    const w = await Player.join(id, 'm3', '观众');
    a.send({ t: 'config', patch: { silencePlayers: true } });
    await a.untilChat((m) => m.text.includes('棋手禁言'), '开启提示');
    a.send({ t: 'sit', team: 0, seat: 0 });
    b.send({ t: 'sit', team: 1, seat: 0 });
    a.send({ t: 'ready', ready: true });
    b.send({ t: 'ready', ready: true });
    await a.until((r) => r.status === 'playing', '开局', 8000);
    a.send({ t: 'chat', channel: 'public', text: '下这里' });
    await a.untilError('players-silenced');
    w.send({ t: 'chat', channel: 'public', text: '观众说话' });
    await w.untilChat((m) => m.text === '观众说话', '观众自己看到');
    await new Promise((ok) => setTimeout(ok, 300));
    expect(a.chat.some((m) => m.text === '观众说话')).toBe(false);
    expect(b.chat.some((m) => m.text === '观众说话')).toBe(false);
    [a, b, w].forEach((p) => p.close());
  });
});
