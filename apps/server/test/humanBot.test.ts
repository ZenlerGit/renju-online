import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOT_LEVELS, DEFAULT_SITE_CONFIG, HUMAN_BOT_LEVEL, isBotLevel, type BotJob, type ServerMessage } from '@renju/core';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';
import { validateSiteConfig } from '../src/site.ts';

/** 房间里的拟人机器人：带着性格派活，按交回的「多显然」等一会儿才落子 */
async function setup() {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
  const rooms = new RoomManager(await Store.open(':memory:'));
  const room = rooms.create('host-aaaa', { teamSizes: [1, 1], firstTeam: 0 })!;
  const jobs: BotJob[] = [];
  room.join('host-aaaa', '房主', { send: (m: ServerMessage) => void (m.t === 'botJob' && jobs.push(m.job)), close: () => {} });
  room.sit('host-aaaa', 0, 0);
  expect(room.addBot('host-aaaa', 1, 0, HUMAN_BOT_LEVEL)).toBeUndefined();
  room.setReady('host-aaaa', true);
  room.broadcast();
  await vi.advanceTimersByTimeAsync(5_000);
  room.move('host-aaaa', 7, 7);
  await vi.advanceTimersByTimeAsync(3_000);
  room.move('host-aaaa', 3, 3);
  await vi.advanceTimersByTimeAsync(100);
  return { rooms, room, jobs, rnd };
}
const count = (room: { view(): { game?: { moves: readonly unknown[] } | null } }) => room.view().game!.moves.length;

describe('房间里的拟人机器人', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('派活带上后台配的性格和计算量', async () => {
    const { rooms, jobs } = await setup();
    const human = DEFAULT_SITE_CONFIG.bots.human;
    expect(jobs.at(-1)).toMatchObject({ level: 6, nodes: human.nodes, human });
    rooms.stop();
  });

  it('难选的手多想一会儿才落，显然的手到最短时间就落', async () => {
    for (const [ease, early, late] of [[0.05, 3, 4], [1, 4, 4]] as const) {
      const { rooms, room, jobs, rnd } = await setup();
      rnd.mockReturnValue(0.8);
      room.botResult('host-aaaa', jobs.at(-1)!.id, 9, 9, 0.5, undefined, ease);
      await vi.advanceTimersByTimeAsync(3_500);
      expect(count(room)).toBe(early);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(count(room)).toBe(late);
      rooms.stop();
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});

describe('拟人机器人不给玩家选', () => {
  it('不在可选难度里，玩家发来的添加请求也不认', () => {
    expect(BOT_LEVELS).not.toContain(HUMAN_BOT_LEVEL);
    expect(DEFAULT_SITE_CONFIG.bots.levels).not.toContain(HUMAN_BOT_LEVEL);
    expect(isBotLevel(HUMAN_BOT_LEVEL)).toBe(false);
  });
});

describe('拟人机器人的站点配置', () => {
  const check = (human: unknown) => validateSiteConfig({ ...structuredClone(DEFAULT_SITE_CONFIG), bots: { ...structuredClone(DEFAULT_SITE_CONFIG.bots), human } });
  it('没存过就用默认；范围不对不让存', () => {
    const r = check(undefined);
    expect(r.ok && r.config.bots.human).toEqual(DEFAULT_SITE_CONFIG.bots.human);
    expect(check({ nodes: 1 }).ok).toBe(false);
  });
});
