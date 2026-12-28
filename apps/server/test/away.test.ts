import { afterEach, describe, expect, it, vi } from 'vitest';
import { positionFromMoves, type ServerMessage } from '@renju/core';
import { localMove } from '@renju/engine';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';
import type { Room } from '../src/room.ts';

/** helper：给了房间和身份时，这个连接也替机器人（托管）算棋，和浏览器一样交回 */
function conn(helper?: { room: Room; userId: string }) {
  const got: ServerMessage[] = [];
  const send = (m: ServerMessage) => {
    got.push(m);
    if (m.t !== 'botJob' || !helper) return;
    const p = localMove(positionFromMoves(m.job.rule, m.job.moves), m.job.level);
    if (p) queueMicrotask(() => helper.room.botResult(helper.userId, m.job.id, p.x, p.y));
  };
  return { got, send, close: () => {} };
}
const fake = () => vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
const seatOf = (room: Room, id: string) => {
  const v = room.view();
  for (const t of [0, 1] as const) {
    const i = v.seats[t].findIndex((s) => s?.userId === id);
    if (i >= 0) return { team: t, seat: i, view: v.seats[t][i]! };
  }
  return null;
};

/** 坐好、全员准备，等倒计时开局 */
async function startGame(room: Room, seats: [string, 0 | 1, number][]) {
  for (const [id, t, s] of seats) expect(room.sit(id, t, s)).toBeUndefined();
  for (const [id] of seats) room.setReady(id, true);
  room.broadcast();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(room.status).toBe('playing');
}

/** 轮到在线的真人就随便下一手（散开下，不连成五），直到 until() 成立，最多走 n 轮 */
async function play(room: Room, humans: string[], n: number, until: () => boolean = () => false) {
  let k = 0;
  for (let i = 0; i < n && room.status === 'playing' && !until(); i++) {
    const turn = room.view().game?.turn;
    if (turn && humans.includes(turn.userId)) {
      for (; k < 500; k++) {
        const p = (k * 37) % 225;
        if (room.move(turn.userId, p % 15, Math.floor(p / 15)) === undefined) break;
      }
    }
    await vi.advanceTimersByTimeAsync(3_000);
  }
}

describe('掉线处理', () => {
  afterEach(() => vi.useRealTimers());

  it('准备中掉线：马上取消准备；1 分钟回观战席；2 分钟移出房间', async () => {
    fake();
    const rooms = new RoomManager(await Store.open(':memory:'));
    const room = rooms.create('host-aaaa', { teamSizes: [1, 1] })!;
    room.join('host-aaaa', '房主', conn());
    const b = conn();
    room.join('user-bbbb', '乙', b);
    room.sit('user-bbbb', 1, 0);
    room.setReady('user-bbbb', true);
    room.disconnect('user-bbbb', b);
    expect(seatOf(room, 'user-bbbb')?.view.ready).toBe(false);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(seatOf(room, 'user-bbbb')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seatOf(room, 'user-bbbb')).toBeNull();
    expect(room.view().spectators.some((m) => m.userId === 'user-bbbb')).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(room.view().spectators.some((m) => m.userId === 'user-bbbb')).toBe(false);
    rooms.stop();
  });

  it('未准备掉线：立刻回到观战席', async () => {
    const rooms = new RoomManager(await Store.open(':memory:'));
    const room = rooms.create('host-aaaa', { teamSizes: [1, 1] })!;
    room.join('host-aaaa', '房主', conn());
    const b = conn();
    room.join('user-bbbb', '乙', b);
    room.sit('user-bbbb', 1, 0);
    expect(seatOf(room, 'user-bbbb')).not.toBeNull();
    room.disconnect('user-bbbb', b);
    expect(seatOf(room, 'user-bbbb')).toBeNull();
    expect(room.view().spectators.some((m) => m.userId === 'user-bbbb')).toBe(true);
    rooms.stop();
  });

  it('减少人数：先去空座位，再请最后坐下的人回观战席', async () => {
    const rooms = new RoomManager(await Store.open(':memory:'));
    const room = rooms.create('host-aaaa', { teamSizes: [3, 1] })!;
    room.join('host-aaaa', '房主', conn());
    room.join('user-bbbb', '乙', conn());
    room.sit('host-aaaa', 0, 0);
    room.sit('user-bbbb', 0, 2);
    expect(room.setConfig('host-aaaa', { teamSizes: [2, 1] })).toBeUndefined();
    expect(room.view().seats[0].map((s) => s?.userId ?? null)).toEqual(['host-aaaa', 'user-bbbb']);
    expect(room.setConfig('host-aaaa', { teamSizes: [1, 1] })).toBeUndefined();
    expect(room.view().seats[0].map((s) => s?.userId ?? null)).toEqual(['host-aaaa']);
    expect(room.view().spectators.some((m) => m.userId === 'user-bbbb')).toBe(true);
    rooms.stop();
  });

  it('多人局对局中掉线：到时间机器人托管，托管下的棋记上标记；回来点取消就自己下', async () => {
    fake();
    const rooms = new RoomManager(await Store.open(':memory:'));
    const room = rooms.create('host-aaaa', { teamSizes: [2, 1], clock: { gameSeconds: 1800, moveSeconds: 120, incrementSeconds: 0 } })!;
    const b = conn();
    room.join('host-aaaa', '甲', conn({ room, userId: 'host-aaaa' }));
    room.join('user-bbbb', '乙', b);
    room.join('user-cccc', '丙', conn({ room, userId: 'user-cccc' }));
    await startGame(room, [['host-aaaa', 0, 0], ['user-bbbb', 0, 1], ['user-cccc', 1, 0]]);
    room.disconnect('user-bbbb', b);
    await play(room, ['host-aaaa', 'user-cccc'], 40, () => !!seatOf(room, 'user-bbbb')?.view.auto);
    expect(seatOf(room, 'user-bbbb')?.view.auto).toBe('passive');
    await play(room, ['host-aaaa', 'user-cccc'], 20, () => room.view().game!.moves.some((m) => m.by === 'user-bbbb' && m.auto));
    expect(room.status).toBe('playing');
    const moves = room.view().game!.moves;
    expect(moves.some((m) => m.by === 'user-bbbb' && m.auto)).toBe(true);
    expect(moves.some((m) => m.by !== 'user-bbbb' && m.auto)).toBe(false);
    // 单人队不能托管
    expect(room.setAuto('user-cccc', true)).toBe('auto-off');
    // 回来：还在托管，自己取消
    room.join('user-bbbb', '乙', conn());
    expect(seatOf(room, 'user-bbbb')?.view.auto).toBe('passive');
    expect(room.setAuto('user-bbbb', false)).toBeUndefined();
    expect(seatOf(room, 'user-bbbb')?.view.auto).toBeUndefined();
    // 主动托管
    expect(room.setAuto('host-aaaa', true)).toBeUndefined();
    expect(seatOf(room, 'host-aaaa')?.view.auto).toBe('manual');
    rooms.stop();
  });

  it('步时比托管时间短：轮到掉线的人、快超时就托管，不判负', async () => {
    fake();
    const rooms = new RoomManager(await Store.open(':memory:'));
    const room = rooms.create('host-aaaa', { teamSizes: [2, 1], clock: { gameSeconds: 1800, moveSeconds: 15, incrementSeconds: 0 } })!;
    const b = conn();
    room.join('host-aaaa', '甲', conn({ room, userId: 'host-aaaa' }));
    room.join('user-bbbb', '乙', b);
    room.join('user-cccc', '丙', conn({ room, userId: 'user-cccc' }));
    await startGame(room, [['host-aaaa', 0, 0], ['user-bbbb', 0, 1], ['user-cccc', 1, 0]]);
    room.disconnect('user-bbbb', b);
    const gone = Date.now();
    await play(room, ['host-aaaa', 'user-cccc'], 40, () => !!seatOf(room, 'user-bbbb')?.view.auto);
    expect(room.view().game?.result ?? null).toBeNull();
    expect(Date.now() - gone).toBeLessThan(60_000);
    // 托管前一直没超时：掉线后乙已经轮到过（步时 15 秒 < 托管 60 秒）
    expect(room.view().game!.moves.filter((m) => m.by === 'user-bbbb' && m.auto).length + (room.view().game!.turn?.userId === 'user-bbbb' ? 1 : 0)).toBeGreaterThan(0);
    expect(seatOf(room, 'user-bbbb')?.view.auto).toBe('passive');
    rooms.stop();
  });

  it('1 对 1 掉线不托管，超时判负', async () => {
    fake();
    const rooms = new RoomManager(await Store.open(':memory:'));
    const room = rooms.create('host-aaaa', { teamSizes: [1, 1], clock: { gameSeconds: 1800, moveSeconds: 15, incrementSeconds: 0 } })!;
    const b = conn();
    room.join('host-aaaa', '甲', conn());
    room.join('user-bbbb', '乙', b);
    await startGame(room, [['host-aaaa', 0, 0], ['user-bbbb', 1, 0]]);
    room.disconnect('user-bbbb', b);
    await play(room, ['host-aaaa'], 40);
    expect(room.status).toBe('waiting');
    expect(room.view().game?.result).toMatchObject({ kind: 'win', winner: 0, reason: 'timeout' });
    rooms.stop();
  });
});
