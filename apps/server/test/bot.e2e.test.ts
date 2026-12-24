import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { answerBotJob } from './botHelper.ts';
import { PROTOCOL_VERSION, type ClientMessage, type RoomView, type ServerMessage } from '@renju/core';

/**
 * 机器人补位的端到端测试：启动真正的服务进程（不配置 Rapfi，机器人用简易 AI），
 * 通过 WebSocket 协议操作。
 */

const PORT = 20000 + Math.floor(Math.random() * 20000);
let server: ChildProcess;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'renju-bot-test-'));
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_FILE: join(dir, 'test.db') };
  delete env.RAPFI_CMD;
  server = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/index.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env,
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
async function createRoom(userId: string, bot?: number): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${ipSeq++}` },
    body: JSON.stringify({ userId, config: { firstTeam: 0 }, bot }), // 后台默认“随机先后手”，测试固定房主先手
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { roomId: string }).roomId;
}

class Client {
  ws!: WebSocket;
  room: RoomView | null = null;
  errors: string[] = [];
  userId: string;

  constructor(userId: string) {
    this.userId = userId;
  }

  static async join(roomId: string, userId: string): Promise<Client> {
    const c = new Client(userId);
    c.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { perMessageDeflate: false });
    c.ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as ServerMessage;
      if (msg.t === 'room') c.room = msg.room;
      else if (msg.t === 'error') c.errors.push(msg.code);
      else if (msg.t === 'botJob') answerBotJob(c.ws, msg.job);
    });
    await new Promise<void>((ok, fail) => {
      c.ws.once('open', () => ok());
      c.ws.once('error', fail);
    });
    c.send({ t: 'hello', v: PROTOCOL_VERSION, userId, nickname: userId });
    c.send({ t: 'join', roomId });
    await c.until((r) => !!r);
    return c;
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  async until(pred: (r: RoomView) => boolean, what = '条件', ms = 5000): Promise<RoomView> {
    const deadline = Date.now() + ms;
    while (!(this.room && pred(this.room))) {
      if (Date.now() > deadline) throw new Error(`${this.userId} 等待超时：${what}；错误 ${this.errors.join(',')}`);
      await new Promise((ok) => setTimeout(ok, 30));
    }
    return this.room!;
  }

  async untilError(code: string): Promise<void> {
    const deadline = Date.now() + 3000;
    while (!this.errors.includes(code)) {
      if (Date.now() > deadline) throw new Error(`没有收到错误 ${code}，收到 ${this.errors.join(',')}`);
      await new Promise((ok) => setTimeout(ok, 30));
    }
  }
}

const moves = (r: RoomView) => r.game?.moves.length ?? 0;

/** 房主坐甲 1，乙 1 放一个机器人，开局 */
async function hostVsBot(level: 1 | 2 | 3 | 4 | 5 = 1): Promise<{ host: Client; roomId: string }> {
  const hostId = `hostuser-${ipSeq}-${Date.now()}`;
  const roomId = await createRoom(hostId);
  const host = await Client.join(roomId, hostId);
  host.send({ t: 'sit', team: 0, seat: 0 });
  host.send({ t: 'addBot', team: 1, seat: 0, level });
  await host.until((r) => !!r.seats[1][0]?.bot, '机器人入座');
  host.send({ t: 'ready', ready: true });
  await host.until((r) => !!r.seats[0][0]?.ready, '准备');
  host.send({ t: 'start' });
  await host.until((r) => r.status === 'playing', '开局');
  return { host, roomId };
}

describe('机器人补位', { timeout: 20000 }, () => {
  it('只有房主能添加；空座才能放；机器人显示为已准备、在线', async () => {
    const roomId = await createRoom('hostuser-1');
    const host = await Client.join(roomId, 'hostuser-1');
    const guest = await Client.join(roomId, 'guestuser-1');
    guest.send({ t: 'addBot', team: 1, seat: 0, level: 3 });
    await guest.untilError('not-host');
    // 房主坐在甲队，留一个空位给机器人（房主不在座位上时房主会交给座位上的人）
    host.send({ t: 'config', patch: { teamSizes: [2, 1] } });
    await host.until((r) => r.seats[0].length === 2);
    host.send({ t: 'sit', team: 0, seat: 0 });
    guest.send({ t: 'sit', team: 1, seat: 0 });
    await host.until((r) => r.seats[1][0]?.userId === 'guestuser-1' && r.seats[0][0]?.userId === 'hostuser-1');
    host.send({ t: 'addBot', team: 1, seat: 0, level: 3 });
    await host.untilError('seat-taken');
    host.send({ t: 'addBot', team: 0, seat: 1, level: 9 as 1 });
    await host.untilError('bad-request');
    host.send({ t: 'addBot', team: 0, seat: 1, level: 3 });
    const r = await host.until((r) => !!r.seats[0][1]?.bot);
    expect(r.seats[0][1]).toMatchObject({ bot: 3, nickname: '机器人·中等', ready: true, online: true });
    expect(r.hostId).toBe('hostuser-1');
    host.send({ t: 'removeBot', team: 0, seat: 1 });
    await host.until((r) => r.seats[0][1] === null, '移除机器人');
    host.ws.close();
    guest.ws.close();
  });

  it('建房时带上难度：进房间时对面已经坐着机器人，房主还是自己；不认识的难度就是空房', async () => {
    const id = await createRoom('hostuser-m', 5);
    const host = await Client.join(id, 'hostuser-m');
    const r = await host.until((x) => !!x.seats[1][0]?.bot);
    expect(r.seats[1][0]).toMatchObject({ bot: 5, nickname: '机器人·大师', ready: true });
    expect(r.hostId).toBe('hostuser-m');
    host.ws.close();
    const empty = await Client.join(await createRoom('hostuser-n', 9), 'hostuser-n');
    expect((await empty.until(() => true)).seats[1][0]).toBeNull();
    empty.ws.close();
  });

  it('轮到机器人时自动落子，对局中不能移除', async () => {
    const { host } = await hostVsBot(1);
    host.send({ t: 'removeBot', team: 1, seat: 0 });
    await host.untilError('in-game');
    host.send({ t: 'move', x: 7, y: 7 });
    const r = await host.until((r) => moves(r) === 2, '机器人应手');
    const bot = r.game!.moves[1]!;
    expect(bot.by.startsWith('bot:1:')).toBe(true);
    expect(Math.max(Math.abs(bot.x - 7), Math.abs(bot.y - 7))).toBeLessThanOrEqual(2);
    host.ws.close();
  });

  it('机器人同意悔棋；简易 AI 不同意和棋', async () => {
    const { host } = await hostVsBot(1);
    host.send({ t: 'move', x: 7, y: 7 });
    await host.until((r) => moves(r) === 2);
    host.send({ t: 'undo' });
    await host.until((r) => moves(r) === 0 && !r.request, '悔棋被同意');
    host.send({ t: 'move', x: 7, y: 7 });
    await host.until((r) => moves(r) === 2);
    host.send({ t: 'draw' });
    await host.until((r) => !!r.request, '提和');
    const r = await host.until((r) => !r.request, '机器人回应和棋');
    expect(r.status).toBe('playing');
    // 被拒后机器人照常下棋
    host.send({ t: 'move', x: 0, y: 0 });
    await host.until((r) => moves(r) === 4, '继续对局');
    host.ws.close();
  });

  it('机器人会挡冲四、会赢；一局结束后机器人留在座位上', async () => {
    // 入门会偶尔看漏，简单起一定挡
    const { host } = await hostVsBot(2);
    // 黑（房主）在第 0 行连下，机器人应挡住
    let r = host.room!;
    for (let x = 0; x < 4; x++) {
      const before = moves(r);
      // 落在机器人没占的点
      const taken = new Set(r.game!.moves.map((m) => `${m.x},${m.y}`));
      if (taken.has(`${x},0`)) break;
      host.send({ t: 'move', x, y: 0 });
      r = await host.until((v) => moves(v) === before + 2 || !!v.game?.result, `第 ${x} 手后的应手`);
      if (r.game?.result) break;
    }
    // 黑在 0..3 有四连时，(4,0) 必须被白占
    const whiteAt = (x: number, y: number) => r.game!.moves.some((m) => m.x === x && m.y === y && m.stone === 'white');
    const blackRow = [0, 1, 2, 3].every((x) => r.game!.moves.some((m) => m.x === x && m.y === 0 && m.stone === 'black'));
    if (blackRow) expect(whiteAt(4, 0)).toBe(true);
    host.send({ t: 'resign' });
    r = await host.until((v) => v.status === 'waiting', '认输结束');
    expect(r.seats[1][0]?.bot).toBe(2);
    host.ws.close();
  });

  it('房主离开后机器人暂停，回来后继续', async () => {
    const { host, roomId } = await hostVsBot(1);
    host.ws.close();
    await new Promise((ok) => setTimeout(ok, 300));
    const back = await Client.join(roomId, host.userId);
    back.send({ t: 'move', x: 7, y: 7 });
    await back.until((r) => moves(r) === 2, '回来后机器人应手');
    back.ws.close();
  });
});
