import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotJob } from '@renju/core';

const eng = vi.hoisted(() => ({ ask: vi.fn<() => Promise<unknown>>() }));
vi.mock('../src/engine/analyze.ts', () => ({ engineCandidates: eng.ask, engineUsable: () => true, lastEngineSpeed: () => undefined, urgentJob: (f: () => unknown) => f() }));
const { computeBotMove } = await import('../src/engine/bot.ts');

/** 引擎出错或没反应时，机器人也一定走得出一步 */
describe('大师替补', () => {
  const job: BotJob = { id: 'j', rule: 'freestyle', moves: [{ x: 7, y: 7 }], level: 5, nodes: 1000, maxMs: 1000 };
  const legal = (m?: { x: number; y: number }) => !!m && m.x >= 0 && m.x < 15 && m.y >= 0 && m.y < 15 && !(m.x === 7 && m.y === 7);
  beforeEach(() => void eng.ask.mockReset());

  it('第一次出错：再算一次', async () => {
    eng.ask.mockRejectedValueOnce(new Error('原生引擎退出了')).mockResolvedValueOnce([{ move: { x: 8, y: 8 }, winrate: 0.6 }]);
    expect((await computeBotMove(job))?.move).toEqual({ x: 8, y: 8 });
  });

  it('连着出错：用简易算法走一步', async () => {
    eng.ask.mockRejectedValue(new Error('下载失败'));
    expect(legal((await computeBotMove(job))?.move)).toBe(true);
    expect(eng.ask).toHaveBeenCalledTimes(2);
  });

  it('引擎一直没反应：到点用简易算法走一步', async () => {
    vi.useFakeTimers();
    eng.ask.mockReturnValue(new Promise(() => undefined));
    const move = computeBotMove(job);
    await vi.advanceTimersByTimeAsync(20_000);
    vi.useRealTimers();
    expect(legal((await move)?.move)).toBe(true);
  });

  it('反向五子棋的引擎用不了：用简易算法走一步，不去问 Rapfi', async () => {
    const moves = [{ x: 7, y: 7 }, { x: 8, y: 8 }];
    expect(legal((await computeBotMove({ ...job, rule: 'reverse', moves }))?.move)).toBe(true);
    expect(eng.ask).not.toHaveBeenCalled();
  });
});
