import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@renju/core';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';

/** 假连接：记下收到的消息 */
function conn() {
  const got: ServerMessage[] = [];
  return { got, send: (m: ServerMessage) => void got.push(m), close: () => {} };
}

describe('房间闲置解散（默认 60 分钟）', () => {
  afterEach(() => vi.useRealTimers());

  it('57 分钟预告，有人操作就取消；60 分钟没人操作就解散，之后进不去', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const store = await Store.open(':memory:');
    const rooms = new RoomManager(store);
    const room = rooms.create('host-1111')!;
    const c = conn();
    room.join('host-1111', '房主', c);

    vi.advanceTimersByTime(57 * 60_000 + 5_000);
    expect(room.closeAt).not.toBeNull();
    // 有人操作：预告取消，重新计时
    room.markActive();
    expect(room.closeAt).toBeNull();
    vi.advanceTimersByTime(30 * 60_000);
    expect(rooms.get(room.id)).toBe(room);

    vi.advanceTimersByTime(31 * 60_000);
    expect(c.got.some((m) => m.t === 'closed')).toBe(true);
    expect(rooms.get(room.id)).toBeNull();
    expect(rooms.openList()).toHaveLength(0);
    rooms.stop();
  });

  it('只有机器人、没有真人在线：到时间直接解散', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const store = await Store.open(':memory:');
    const rooms = new RoomManager(store);
    const room = rooms.create('host-2222')!;
    vi.advanceTimersByTime(61 * 60_000);
    expect(rooms.get(room.id)).toBeNull();
    rooms.stop();
  });

  it('人全走了（或只剩机器人）：2 分钟内回来房间还在，满 2 分钟就解散', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const store = await Store.open(':memory:');
    const rooms = new RoomManager(store);
    const room = rooms.create('host-3333')!;
    room.join('host-3333', '房主', conn());
    room.addBot('host-3333', 1, 0, 1);
    room.leave('host-3333');
    // 1 分半回来（比如切出去发邀请）
    vi.advanceTimersByTime(90_000);
    room.join('host-3333', '房主', conn());
    vi.advanceTimersByTime(5 * 60_000);
    expect(rooms.get(room.id)).toBe(room);
    // 再走，2 分钟后解散
    room.leave('host-3333');
    vi.advanceTimersByTime(2 * 60_000 + 10_000);
    expect(rooms.get(room.id)).toBeNull();
    rooms.stop();
  });

  it('对局中不解散：没有真人在线也不解散', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const store = await Store.open(':memory:');
    const rooms = new RoomManager(store);
    const room = rooms.create('host-4444', { clock: { gameSeconds: 999 * 60, moveSeconds: 999 } })!;
    room.join('host-4444', '房主', conn());
    room.join('guest-4444', '客人', conn());
    room.sit('host-4444', 0, 0);
    room.sit('guest-4444', 1, 0);
    room.setReady('host-4444', true);
    room.setReady('guest-4444', true);
    room.start('host-4444');
    // 全员准备后可能有开局倒计时
    vi.advanceTimersByTime(35_000);
    expect(room.status).toBe('playing');
    room.leave('host-4444');
    room.leave('guest-4444');
    // 远超“空房间 2 分钟”，但还在步时之内
    vi.advanceTimersByTime(15 * 60_000);
    expect(room.status).toBe('playing');
    expect(rooms.get(room.id)).toBe(room);
    rooms.stop();
  });

  it('服务重启后：空了超过 2 分钟的房间不能再进', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const store = await Store.open(':memory:');
    const a = new RoomManager(store);
    const room = a.create('host-5555')!;
    room.join('host-5555', '房主', conn());
    room.leave('host-5555');
    vi.advanceTimersByTime(10_000);
    a.stop();
    // 新的管理器（相当于重启），房间不在内存里
    vi.advanceTimersByTime(3 * 60_000);
    const b = new RoomManager(store);
    expect(b.get(room.id)).toBeNull();
    b.stop();
  });
});
