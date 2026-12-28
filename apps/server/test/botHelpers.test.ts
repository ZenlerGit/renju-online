import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BotJob, ServerMessage } from '@renju/core';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';

/** 机器人的一步派给房间里玩家的设备算：挑谁、交坏点、超时换人 */

function conn() {
  const jobs: BotJob[] = [];
  return { jobs, send: (m: ServerMessage) => void (m.t === 'botJob' && jobs.push(m.job)), close: () => {} };
}
const fake = () => vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

/** 房主（黑）对机器人（白），另有一个观众；房主先下天元，白 2 是机器人贴着黑 1 随机下的（这里固定成左上），房主再下 (3,3)，这时轮到机器人第 4 手才派给设备算 */
async function setup(level: 1 | 4 = 1) {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const rooms = new RoomManager(await Store.open(':memory:'));
  const room = rooms.create('host-aaaa', { teamSizes: [1, 1], firstTeam: 0 })!;
  const host = conn();
  const watcher = conn();
  room.join('host-aaaa', '房主', host);
  room.join('watch-bbbb', '观众', watcher, '', true);
  room.sit('host-aaaa', 0, 0);
  room.addBot('host-aaaa', 1, 0, level);
  room.setReady('host-aaaa', true);
  room.broadcast();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(room.status).toBe('playing');
  expect(room.move('host-aaaa', 7, 7)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(3_000);
  expect(room.view().game!.moves.map((m) => [m.x, m.y])).toEqual([[7, 7], [6, 6]]);
  expect(room.move('host-aaaa', 3, 3)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(100);
  return { rooms, room, host, watcher };
}

describe('机器人的棋由玩家设备算', () => {
  afterEach(() => vi.useRealTimers());

  it('有观众时派给观众，不派给对手；交回合法的点就落子', async () => {
    fake();
    const { rooms, room, host, watcher } = await setup();
    expect(watcher.jobs).toHaveLength(1);
    expect(host.jobs).toHaveLength(0);
    const job = watcher.jobs[0]!;
    expect(job).toMatchObject({ rule: 'freestyle', level: 1, moves: [{ x: 7, y: 7 }, { x: 6, y: 6 }, { x: 3, y: 3 }] });
    room.botResult('watch-bbbb', job.id, 8, 8);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(room.view().game!.moves.map((m) => [m.x, m.y])).toEqual([[7, 7], [6, 6], [3, 3], [8, 8]]);
    rooms.stop();
  });

  it('交了已有棋子的点不算，改派给别人；没派给他的人交的也不收', async () => {
    fake();
    const { rooms, room, host, watcher } = await setup();
    const job = watcher.jobs[0]!;
    room.botResult('host-aaaa', job.id, 6, 6);
    room.botResult('watch-bbbb', job.id, 7, 7);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(room.view().game!.moves).toHaveLength(3);
    // 观众交坏了：只剩对手能算，派给对手
    expect(host.jobs).toHaveLength(1);
    room.botResult('host-aaaa', host.jobs[0]!.id, 8, 8);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(room.view().game!.moves.map((m) => [m.x, m.y])).toEqual([[7, 7], [6, 6], [3, 3], [8, 8]]);
    rooms.stop();
  });

  it('超时没交回就换人；困难按后台的设置派活（和五子棋计算器快棋一样：每步 7 秒、一盘 3 分钟、不限计算量、棋力 80%）', async () => {
    fake();
    const { rooms, room, host, watcher } = await setup(4);
    const job = watcher.jobs[0]!;
    expect(job.level).toBe(4);
    expect(job.nodes).toBe(0);
    expect(job.maxMs).toBe(7_000);
    expect(job.skill).toBe(80);
    expect(job.match).toEqual({ totalMs: 180_000, leftMs: 180_000 });
    await vi.advanceTimersByTimeAsync(job.maxMs + 16_000);
    expect(host.jobs).toHaveLength(1);
    room.botResult('host-aaaa', host.jobs[0]!.id, 8, 7, 0.55, 90_000);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(room.view().game!.moves).toHaveLength(4);
    rooms.stop();
  });

  it('算棋的人换了条连接回来（切出去又回来）：同一步马上重新派给他，不等超时', async () => {
    fake();
    const { rooms, room, host, watcher } = await setup();
    room.disconnect('host-aaaa', host);
    expect(watcher.jobs).toHaveLength(1);
    const again = conn();
    room.join('watch-bbbb', '观众', again, '', true);
    expect(again.jobs.map((j) => j.id)).toEqual([watcher.jobs[0]!.id]);
    rooms.stop();
  });

  it('派给的人掉线了：马上换人', async () => {
    fake();
    const { rooms, room, host, watcher } = await setup();
    room.disconnect('watch-bbbb', watcher);
    expect(host.jobs).toHaveLength(1);
    rooms.stop();
  });
});
