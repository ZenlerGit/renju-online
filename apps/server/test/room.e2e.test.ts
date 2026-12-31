import { spawn, type ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { answerBotJob } from './botHelper.ts';
import { matchOpeningLabel, PROTOCOL_VERSION, STANDARD_OPENING_LABELS, standardOpeningStones, type ChatMessage, type ClientMessage, type RoomView, type ServerMessage } from '@renju/core';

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
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_FILE: join(dir, 'test.db'), CONTROL_SOCKET: join(dir, 'control.sock') },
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
  props: { from: string; to: string; kind: string }[] = [];
  emotes: { from: string; kind: string }[] = [];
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
      else if (msg.t === 'prop') this.props.push({ from: msg.from, to: msg.to, kind: msg.kind });
      else if (msg.t === 'emote') this.emotes.push({ from: msg.from, kind: msg.kind });
      else if (msg.t === 'kicked' || msg.t === 'replaced') this.fatal = msg.t;
      else if (msg.t === 'botJob') answerBotJob(this.ws, msg.job);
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

/** 本机控制接口：进行中的对局数 */
function activeGames(): Promise<string> {
  return new Promise((ok, fail) => {
    const req = request({ socketPath: join(dir, 'control.sock'), path: '/active-games' }, (res) => {
      let body = '';
      res.on('data', (b: Buffer) => (body += b.toString()));
      res.on('end', () => ok(body));
    });
    req.on('error', fail);
    req.end();
  });
}

async function untilActiveGames(n: number): Promise<void> {
  const deadline = Date.now() + 3000;
  while ((await activeGames()) !== String(n)) {
    if (Date.now() > deadline) throw new Error(`进行中的对局数不是 ${n}，是 ${await activeGames()}`);
    await sleep(50);
  }
}

describe('本机控制接口', () => {
  it.skipIf(process.platform === 'win32')('返回有真人在线的进行中对局数：开局加一，棋手都断线后不算', async () => {
    const before = Number(await activeGames());
    expect(Number.isInteger(before)).toBe(true);
    const id = await createRoom('ctl-a');
    const a = await Player.join(id, 'ctl-a', '甲');
    const b = await Player.join(id, 'ctl-b', '乙');
    await untilActiveGames(before);
    await startGame([a, b], [[0, 0], [1, 0]], a);
    await untilActiveGames(before + 1);
    a.close();
    b.close();
    await untilActiveGames(before);
  });
});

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
    await b.untilChat((m) => m.userId === null && m.text.includes('黑方获胜'), '结束系统消息');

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
    r = await a.until((r) => r.request === null && r.game!.undoUsed[0] === 2, '悔棋被拒');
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

  it('和棋：任意回合都能提出（不轮到自己也行），对方同意后和棋', async () => {
    const id = await createRoom('d1');
    const a = await Player.join(id, 'd1');
    const b = await Player.join(id, 'd2');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    b.send({ t: 'draw' });
    await a.until((r) => r.request?.kind === 'draw' && r.request.by === uid('d2'));
    a.send({ t: 'answer', accept: true });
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

describe('队长权限', () => {
  it('1 号位是队长：能给本队加 AI、请本队队员下座位；管不了另一队', async () => {
    const id = await createRoom('k1', { teamSizes: [2, 2] });
    const host = await Player.join(id, 'k1', '房主');
    host.send({ t: 'sit', team: 0, seat: 0 });
    await host.until((r) => r.seats[0][0]?.userId === uid('k1'));
    const cap = await Player.join(id, 'k2', '队长');
    const mate = await Player.join(id, 'k3', '队员');
    cap.send({ t: 'sit', team: 1, seat: 0 });
    mate.send({ t: 'sit', team: 1, seat: 1 });
    await cap.until((r) => r.seats[1][1]?.userId === uid('k3'));
    cap.send({ t: 'addBot', team: 0, seat: 1, level: 1 });
    await cap.untilError('not-host');
    cap.send({ t: 'unseat', userId: uid('k3') });
    await cap.until((r) => r.seats[1][1] === null, '队长请队员下座位');
    cap.send({ t: 'addBot', team: 1, seat: 1, level: 1 });
    await cap.until((r) => !!r.seats[1][1]?.bot, '队长给本队加 AI');
    expect(host.room!.hostId).toBe(uid('k1'));
    host.close();
    cap.close();
    mate.close();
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
    await a.untilChat((m) => m.text.includes('路人乙 坐到了白方 1 号位'), '入座消息');
    await a.untilChat((m) => m.text.includes('路人乙 进入了房间'), '进入消息');

    // 房主和座位无关：别人坐下，房主还是原来的人（1 号位只是队长）
    expect((await a.until((r) => r.seats[1][0]?.userId === uid('o2'), '入座')).hostId).toBe(uid('o1'));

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

describe('格式不对的消息', () => {
  it('不是 JSON、字段缺了或类型不对、不认识的消息：回 bad-request，不断线，房间照常', async () => {
    const id = await createRoom('g1');
    const a = await Player.join(id, 'g1', '甲');
    const b = await Player.join(id, 'g2', '乙');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    const bad = [
      '不是 JSON',
      'null',
      '[1, 2]',
      '7',
      '{}',
      JSON.stringify({ t: 'nope' }),
      JSON.stringify({ t: 'move', x: '7', y: 7 }),
      JSON.stringify({ t: 'move', x: 7.5, y: 7 }),
      JSON.stringify({ t: 'move', x: 7 }),
      JSON.stringify({ t: 'sit', team: 2, seat: 0 }),
      JSON.stringify({ t: 'opening', action: null }),
      JSON.stringify({ t: 'free', op: { op: 'play', x: 1 }, rev: 0 }),
      JSON.stringify({ t: 'chat', channel: 'all', text: 'hi' }),
      JSON.stringify({ t: 'config', patch: [1] }),
      JSON.stringify({ t: 'botResult', id: 5, x: 1, y: 1 }),
    ];
    for (const text of bad) a.ws.send(text);
    await sleep(300);
    expect(a.errors.filter((e) => e === 'bad-request')).toHaveLength(bad.length);
    expect(a.ws.readyState).toBe(a.ws.OPEN);
    await move(a, 7, 7);
    expect(a.room!.game!.moves).toHaveLength(1);
    a.close();
    b.close();
  });

  it('版本不对的 hello 先回 version，别的字段不对也一样', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { perMessageDeflate: false });
    const got: string[] = [];
    ws.on('message', (d) => got.push((JSON.parse(String(d)) as { code?: string }).code ?? ''));
    await new Promise((ok) => ws.once('open', ok));
    ws.send(JSON.stringify({ t: 'hello', v: 1, userId: 5 }));
    await sleep(200);
    expect(got).toEqual(['version']);
    ws.close();
  });
});

describe('互动道具', () => {
  it('扔给房间里的人，所有人都收到；3 秒一次；不能扔给自己或不在房间的人；禁言的人不能扔', async () => {
    const id = await createRoom('p1');
    const a = await Player.join(id, 'p1');
    const b = await Player.join(id, 'p2');
    const w = await Player.join(id, 'p3');
    a.send({ t: 'prop', to: uid('p2'), kind: 'egg' });
    await w.until(() => w.props.length > 0);
    expect(w.props[0]).toEqual({ from: uid('p1'), to: uid('p2'), kind: 'egg' });
    // 聊天里记一条，扔给观众也一样
    await w.untilChat((m) => m.userId === null && m.text === 'p1 朝 p2 扔了个鸡蛋 🥚');
    await b.until(() => b.props.length > 0);
    a.send({ t: 'prop', to: uid('p2'), kind: 'rose' });
    await a.untilError('rate-limit');
    b.send({ t: 'prop', to: uid('p2'), kind: 'rose' });
    await b.untilError('bad-request');
    b.send({ t: 'prop', to: 'nobody-here', kind: 'rose' });
    b.send({ t: 'prop', to: uid('p1'), kind: 'bomb' as never });
    await sleep(200);
    expect(b.errors.filter((e) => e === 'bad-request').length).toBe(3);
    a.send({ t: 'mute', userId: uid('p3'), muted: true });
    await w.until((r) => r.muted.includes(uid('p3')));
    w.send({ t: 'prop', to: uid('p1'), kind: 'dog' });
    await w.untilError('muted');
    a.close();
    b.close();
    w.close();
  });
});

describe('发表情', () => {
  it('所有人都收到并在聊天里记一条；和扔道具共用 3 秒间隔；不认识的表情不收', async () => {
    const id = await createRoom('e1');
    const a = await Player.join(id, 'e1');
    const b = await Player.join(id, 'e2');
    a.send({ t: 'emote', kind: 'cry' });
    await b.until(() => b.emotes.length > 0);
    expect(b.emotes[0]).toEqual({ from: uid('e1'), kind: 'cry' });
    await b.untilChat((m) => m.userId === null && m.text === 'e1 发了个表情：流泪😭');
    a.send({ t: 'prop', to: uid('e2'), kind: 'egg' });
    await a.untilError('rate-limit');
    b.send({ t: 'emote', kind: 'dance' as never });
    await b.untilError('bad-request');
    a.close();
    b.close();
  });
});

describe('房主开关：关道具、表情、语音', () => {
  it('房主随时能关，系统提示；关了以后扔道具、发表情被拒；不是房主改不了', async () => {
    const id = await createRoom('s1');
    const a = await Player.join(id, 's1');
    const b = await Player.join(id, 's2');
    a.send({ t: 'config', patch: { noProps: true, noEmotes: true, noVoice: true } });
    await b.until((r) => !!r.config.noProps && !!r.config.noEmotes && !!r.config.noVoice, '房主关掉三项');
    await b.untilChat((m) => m.userId === null && m.text === '房主关闭了本房间的道具');
    await b.untilChat((m) => m.userId === null && m.text === '房主关闭了本房间的快捷语语音');
    b.send({ t: 'prop', to: uid('s1'), kind: 'egg' });
    await b.untilError('props-off');
    b.send({ t: 'emote', kind: 'cry' });
    await b.untilError('emotes-off');
    b.send({ t: 'config', patch: { noProps: false } });
    await b.untilError('not-host');
    a.send({ t: 'config', patch: { noProps: false } });
    await b.until((r) => !r.config.noProps, '房主打开道具');
    b.send({ t: 'prop', to: uid('s1'), kind: 'egg' });
    await a.until(() => a.props.length > 0);
    a.close();
    b.close();
  });
});

describe('聊天（端到端）', () => {
  // 聊天每人每秒 1 条，中间固定等了 3.6 秒，再加上收发就贴着默认的 5 秒
  it('分开模式：对局中玩家看不到观众频道；切换模式只影响之后的消息；禁言', { timeout: 15_000 }, async () => {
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
  }, 30_000);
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

  // 机器人摆开局、打点各至少等「每步最短时间」（默认 2.2 秒）
  it('机器人按 RIF 走完开局', { timeout: 20_000 }, async () => {
    const id = await createRoom('o3');
    const a = await Player.join(id, 'o3');
    a.send({ t: 'config', patch: { rule: 'renju', opening: 'rif' } });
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

  it('指定开局：黑方自己摆、只收勾选的；边角开局：黑第一手只能下在边角点', async () => {
    const id = await createRoom('o4');
    const a = await Player.join(id, 'o4');
    const b = await Player.join(id, 'o5');
    a.send({ t: 'config', patch: { rule: 'renju', opening: 'pick', picks: ['direct-4'] } });
    await a.until((r) => r.config.opening === 'pick');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    let r = await a.until((r) => r.game?.turn?.opening?.kind === 'place', '轮到黑摆');
    const first = r.game!.turn!.userId === uid('o4') ? a : b;
    first.send({ t: 'opening', action: { type: 'place', points: standardOpeningStones('indirect-1')! } });
    await first.untilError('opening-bad-area');
    first.send({ t: 'opening', action: { type: 'place', points: standardOpeningStones('direct-4', 3)! } });
    r = await a.until((r) => r.game?.moves.length === 3, '摆好前三手');
    expect(r.game!.moves.map((m) => m.stone)).toEqual(['black', 'white', 'black']);
    expect(matchOpeningLabel(r.game!.moves, STANDARD_OPENING_LABELS)?.name).toBe('花月');
    a.send({ t: 'resign' });
    await a.until((r) => !!r.game?.result || !r.game, '认输');

    a.send({ t: 'config', patch: { rule: 'freestyle', opening: 'edge' } });
    await a.until((r) => r.config.opening === 'edge' && r.config.rule === 'freestyle');
    for (const p of [a, b]) p.send({ t: 'ready', ready: true });
    await a.until((r) => r.seats.flat().every((s) => s?.ready), '全员准备');
    a.send({ t: 'start' });
    r = await a.until((r) => !!r.game && !r.game.result && r.game.moves.length === 0, '第二局开始');
    const black = r.game!.turn!.userId === uid('o4') ? a : b;
    black.send({ t: 'opening', action: { type: 'place', points: [{ x: 7, y: 7 }] } });
    await black.untilError('opening-bad-area');
    black.send({ t: 'opening', action: { type: 'place', points: [{ x: 7, y: 13 }] } });
    r = await a.until((r) => r.game?.moves.length === 1 && !r.game.turn!.opening, '黑下了边角点');
    a.close();
    b.close();
  });
});

describe('局后摆棋（端到端）', () => {
  it('终局留在棋盘上；只有座位上的人能摆；同时操作只认第一个；新对局开始时清掉', async () => {
    const id = await createRoom('r1');
    const a = await Player.join(id, 'r1');
    const b = await Player.join(id, 'r2');
    const w = await Player.join(id, 'r3');
    // 还没下过棋：空棋盘
    expect(a.room!.free).toMatchObject({ gameId: null, moves: [], rev: 0 });
    await startGame([a, b], [[0, 0], [1, 0]], a);
    // 对局中不能摆
    expect(a.room!.free).toBeNull();
    a.send({ t: 'free', op: { op: 'back' }, rev: 0 });
    await a.untilError('in-game');
    await move(a, 7, 7);
    await move(b, 8, 8);
    await move(a, 7, 8);
    a.send({ t: 'resign' });
    let r = await w.until((r) => r.status === 'waiting', '对局结束');
    // 终局留在棋盘上
    expect(r.free).toMatchObject({ gameNumber: 1, gameMoves: 3, kept: 3, rev: 0 });
    expect(r.free!.moves.map((m) => [m.x, m.y, m.stone])).toEqual([[7, 7, 'black'], [8, 8, 'white'], [7, 8, 'black']]);

    // 观众不能摆
    w.send({ t: 'free', op: { op: 'back' }, rev: 0 });
    await w.untilError('not-seated');

    // 两个人拿着同一个版本号同时悔棋：只退一步，后到的丢掉
    a.send({ t: 'free', op: { op: 'back' }, rev: 0 });
    b.send({ t: 'free', op: { op: 'back' }, rev: 0 });
    r = await w.until((r) => r.free!.rev === 1, '退一步');
    expect(r.free!.moves).toHaveLength(2);
    await Promise.race([a.untilError('stale'), b.untilError('stale')]);
    await new Promise((ok) => setTimeout(ok, 100));
    expect(w.room!.free).toMatchObject({ rev: 1, kept: 2 });
    expect(w.room!.free!.moves).toHaveLength(2);

    // 同时点不同位置：只落第一个
    a.send({ t: 'free', op: { op: 'play', x: 0, y: 0 }, rev: 1 });
    b.send({ t: 'free', op: { op: 'play', x: 14, y: 14 }, rev: 1 });
    r = await w.until((r) => r.free!.rev === 2, '摆一子');
    await new Promise((ok) => setTimeout(ok, 100));
    expect(w.room!.free!.rev).toBe(2);
    expect(w.room!.free!.moves).toHaveLength(3);
    expect(w.room!.free!.moves[2]).toEqual({ x: 0, y: 0, stone: 'black' });
    expect(w.room!.free!.kept).toBe(2);
    expect(w.room!.free!.by).toBe(uid('r1'));
    // 摆在已有子上不行
    b.send({ t: 'free', op: { op: 'play', x: 7, y: 7 }, rev: 2 });
    await b.untilError('occupied');
    // 黑白自动交替
    b.send({ t: 'free', op: { op: 'play', x: 3, y: 3 }, rev: 2 });
    r = await w.until((r) => r.free!.rev === 3);
    expect(r.free!.moves[3]).toEqual({ x: 3, y: 3, stone: 'white' });

    // 回到终局
    a.send({ t: 'free', op: { op: 'reset' }, rev: 3 });
    r = await w.until((r) => r.free!.rev === 4, '回到终局');
    expect(r.free).toMatchObject({ kept: 3, gameMoves: 3 });
    expect(r.free!.moves).toHaveLength(3);

    // 历史对局列表
    const res = await fetch(`${BASE}/api/rooms/${id}/games`);
    const { games } = (await res.json()) as { games: { id: string; number: number; moves: number }[] };
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({ number: 1, moves: 3 });

    // 再来一局：准备开局，自由棋盘清掉；下完后从新的一局重新开始
    for (const p of [a, b]) p.send({ t: 'ready', ready: true });
    await a.until((r) => r.seats.flat().every((s) => s?.ready));
    a.send({ t: 'start' });
    r = await w.until((r) => r.status === 'playing');
    expect(r.free).toBeNull();
    [a, b, w].forEach((p) => p.close());
  });

  it('连成五以后不能再往下摆', async () => {
    const id = await createRoom('f1');
    const a = await Player.join(id, 'f1');
    const b = await Player.join(id, 'f2');
    await startGame([a, b], [[0, 0], [1, 0]], a);
    a.send({ t: 'resign' });
    await a.until((r) => r.status === 'waiting');
    let rev = a.room!.free!.rev;
    const play = async (x: number, y: number) => {
      a.send({ t: 'free', op: { op: 'play', x, y }, rev });
      const r = await a.until((r) => r.free!.rev === rev + 1);
      rev = r.free!.rev;
    };
    for (let i = 0; i < 5; i++) {
      await play(i + 3, 7);
      if (i < 4) await play(i + 3, 9);
    }
    a.send({ t: 'free', op: { op: 'play', x: 0, y: 0 }, rev });
    await a.untilError('position-over');
    // 退一步后又能摆
    a.send({ t: 'free', op: { op: 'back' }, rev });
    await a.until((r) => r.free!.rev === rev + 1);
    [a, b].forEach((p) => p.close());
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
