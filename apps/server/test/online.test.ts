import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { OnlinePlayers, regionOf, TTL_MS } from '../src/online.ts';
import { RoomManager } from '../src/rooms.ts';

const conn = () => ({ send: (_m: ServerMessage) => {}, close: () => {} });
const A = 'aaaaaaaa-0001';
const B = 'bbbbbbbb-0002';

async function fresh() {
  const store = await Store.open(':memory:');
  const rooms = new RoomManager(store);
  const account = new AccountService(store);
  return { store, rooms, account, online: new OnlinePlayers(store, rooms, account) };
}
const at = (userId: string, path: string, more = {}) => ({ userId, path, doing: '', idleSec: 0, ...more });

afterEach(() => void vi.useRealTimers());

describe('在线玩家', () => {
  it('记住在哪一页、待了多久；换页重新算，来了多久接着算；不再报就当走了', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
    const { rooms, online } = await fresh();
    online.beat(at(A, '/'), '114.114.114.114', 'iPhone · 微信');
    vi.advanceTimersByTime(60_000);
    online.beat(at(A, '/endgame?s=practice', { doing: '第 3 级' }), '114.114.114.114', 'iPhone · 微信');
    vi.advanceTimersByTime(20_000);
    expect(online.list()).toEqual([expect.objectContaining({ no: 'aaaaaaaa', name: '', path: '/endgame?s=practice', doing: '第 3 级', hereSec: 20, cameSec: 80, idleSec: 20, device: 'iPhone · 微信', room: null })]);
    vi.advanceTimersByTime(TTL_MS);
    expect(online.list()).toEqual([]);
    rooms.stop();
  });

  it('切到后台就不算在线，马上回来接着算', async () => {
    const { rooms, online } = await fresh();
    online.beat(at(A, '/'), '1.1.1.1', '');
    online.beat(at(A, '/', { away: true }), '1.1.1.1', '');
    expect(online.list()).toEqual([]);
    online.beat(at(A, '/'), '1.1.1.1', '');
    expect(online.list()).toHaveLength(1);
    rooms.stop();
  });

  it('房间里的人：坐下的、观战的、切出去的；机器人不算人', async () => {
    const { rooms, online } = await fresh();
    const r = rooms.create(A, { teamSizes: [1, 1] })!;
    r.join(A, '甲', conn());
    r.sit(A, 0, 0);
    r.addBot(A, 1, 0, 2);
    r.join(B, '乙', conn());
    online.beat(at(A, `/r/${r.id}`), '1.1.1.1', '');
    const list = online.list();
    expect(list).toHaveLength(2);
    expect(list.find((p) => p.no === 'aaaaaaaa')).toMatchObject({ name: '甲', path: `/r/${r.id}`, room: { id: r.id, seated: true, playing: false, against: [expect.any(String)] } });
    expect(list.find((p) => p.no === 'bbbbbbbb')).toMatchObject({ name: '乙', path: '', hereSec: null, room: { seated: false, against: [] } });
    // 房间留在后台标签页、正看着别的页，按正看着的算
    online.beat(at(A, '/study'), '1.1.1.1', '');
    expect(online.list().find((p) => p.no === 'aaaaaaaa')).toMatchObject({ path: '/study', room: null });
    rooms.stop();
  });

  it('接口：注册过的要带对钥匙，格式不对不收；名单里没有完整编号、钥匙和 IP', async () => {
    const { rooms, online, account } = await fresh();
    const { userId, key } = account.provider.register('cccccccc-0003-secret');
    const post = (body: unknown, headers = {}) =>
      online.routes().fetch(new Request('http://x/api/rooms/here', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': '114.114.114.114', ...headers } }), { incoming: { headers, socket: {} } } as never);
    expect((await post(at(userId, '/'))).status).toBe(401);
    expect((await post(at(userId, 'https://evil'), { 'x-device-key': key })).status).toBe(400);
    expect((await post(at(userId, '/'), { 'x-device-key': key })).status).toBe(200);
    const text = await (await online.manageRoutes().fetch(new Request('http://x/api/manage/online'), {} as never)).text();
    expect(text).toContain('cccccccc');
    for (const secret of [userId, key, '114.114.114.114']) expect(text).not.toContain(secret);
    rooms.stop();
  });

  it('IP 只查到城市；内网和认不出的是空的', () => {
    expect(regionOf('120.24.78.68')).toBe('广东 深圳');
    expect(regionOf('8.8.8.8')).toBe('美国');
    expect(regionOf('不是 IP')).toBe('');
    expect(regionOf('192.168.1.2')).toBe('');
  });
});
