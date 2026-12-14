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

  it('57 分钟预告，有人操作就取消；60 分钟没人操作就解散，之后进不去', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const store = new Store(':memory:');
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

  it('只有机器人、没有真人在线：到时间直接解散', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const store = new Store(':memory:');
    const rooms = new RoomManager(store);
    const room = rooms.create('host-2222')!;
    vi.advanceTimersByTime(61 * 60_000);
    expect(rooms.get(room.id)).toBeNull();
    rooms.stop();
  });
});
