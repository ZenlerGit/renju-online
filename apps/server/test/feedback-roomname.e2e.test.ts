import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, type RoomView, type ServerMessage } from '@renju/core';

/**
 * 意见反馈接口 + 房间名称的端到端测试：启动真正的服务进程，用 WebSocket 模拟房主和其他人。
 */

const PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'renju-fb-'));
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
const uid = (s: string) => `fbtest-user-${s}`;

async function createRoom(userId: string, config: Record<string, unknown> = {}): Promise<string> {
  const res = await fetch(`${BASE}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.2.0.${ipSeq++}` },
    body: JSON.stringify({ userId: uid(userId), config: { firstTeam: 0, ...config } }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { roomId: string }).roomId;
}

async function connect(userId: string, roomId: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { perMessageDeflate: false });
  const msgs: ServerMessage[] = [];
  ws.on('message', (d) => msgs.push(JSON.parse(String(d)) as ServerMessage));
  await new Promise<void>((ok, fail) => {
    ws.once('open', () => ok());
    ws.once('error', fail);
  });
  ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, userId: uid(userId), nickname: userId }));
  ws.send(JSON.stringify({ t: 'join', roomId }));
  return { ws, msgs, send: (m: object) => ws.send(JSON.stringify(m)) };
}

async function until<T>(get: () => T | undefined, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = get();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error('等待超时');
    await new Promise((r) => setTimeout(r, 20));
  }
}

const lastRoom = (msgs: ServerMessage[]): RoomView | undefined => {
  const rs = msgs.filter((m): m is { t: 'room'; room: RoomView } => m.t === 'room');
  return rs.length ? rs[rs.length - 1]!.room : undefined;
};
const errorsOf = (msgs: ServerMessage[]) => msgs.flatMap((m) => (m.t === 'error' ? [m.code] : []));

describe('意见反馈', () => {
  const post = (body: unknown) =>
    fetch(`${BASE}/api/rooms/feedback`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.3.0.${ipSeq++}` }, body: JSON.stringify(body) });

  it('正常提交返回 ok；空内容和超过 500 字被拒绝', async () => {
    expect((await post({ userId: uid('fb'), nickname: '小红', text: '希望能加快捷键' })).status).toBe(200);
    expect((await post({ text: '   ' })).status).toBe(400);
    expect((await post({ text: '字'.repeat(501) })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });

  it('所有人能看到反馈列表：有昵称和内容，没有用户 ID', async () => {
    const marker = `列表测试${Date.now()}`;
    await post({ userId: uid('fb-list'), nickname: '小蓝', text: marker });
    const r = await fetch(`${BASE}/api/rooms/feedback`);
    expect(r.status).toBe(200);
    const { feedback } = (await r.json()) as { feedback: { nickname: string; text: string; userId?: unknown }[] };
    const mine = feedback.find((f) => f.text === marker);
    expect(mine?.nickname).toBe('小蓝');
    expect(mine && 'userId' in mine).toBe(false);
  });

  it('带了设备钥匙但服务器不认识：不收，让网页换个账号再交', async () => {
    const r = await fetch(`${BASE}/api/rooms/feedback`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-user-id': uid('fb-old'), 'x-device-key': 'not-a-real-key' }, body: JSON.stringify({ userId: uid('fb-old'), text: '旧账号' }) });
    expect(r.status).toBe(401);
  });
});

describe('房间名称', () => {
  it('建房时可以填名字；超过 16 字会截断；网页版和小程序都一样', async () => {
    const roomId = await createRoom('name-host', { name: '  周末约战' + '甲'.repeat(20) });
    const host = await connect('name-host', roomId);
    const room = await until(() => lastRoom(host.msgs));
    expect(room.config.name).toBe(('周末约战' + '甲'.repeat(20)).slice(0, 16));
    host.ws.close();
  });

  it('房主可以随时改名（不用重新准备）；非房主改不了', async () => {
    const roomId = await createRoom('rename-host');
    const host = await connect('rename-host', roomId);
    const guest = await connect('rename-guest', roomId);
    await until(() => lastRoom(host.msgs));
    host.send({ t: 'config', patch: { name: '新房名' } });
    const renamed = await until(() => {
      const r = lastRoom(host.msgs);
      return r?.config.name === '新房名' ? r : undefined;
    });
    expect(renamed.config.name).toBe('新房名');
    guest.send({ t: 'config', patch: { name: '抢名' } });
    await until(() => errorsOf(guest.msgs)[0]);
    expect(errorsOf(guest.msgs)[0]).toBe('not-host');
    const after = lastRoom(host.msgs);
    expect(after?.config.name).toBe('新房名');
    host.ws.close();
    guest.ws.close();
  });
});

describe('输房间号加入前先查', () => {
  it('开着的房间说在，没有的房间号说不在', async () => {
    const id = await createRoom('alive');
    const get = async (no: string) => ((await (await fetch(`${BASE}/api/rooms/${no}`)).json()) as { alive: boolean }).alive;
    expect(await get(id)).toBe(true);
    expect(await get(id === '999999' ? '999998' : '999999')).toBe(false);
  });
});
