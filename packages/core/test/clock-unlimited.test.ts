import { describe, expect, it } from 'vitest';
import { applyAction, applyConfigPatch, clockDeadline, createGame, defaultConfig, stepLabel, type GameConfig, type Roster } from '../src/index.ts';

const cfg = (clock: Partial<GameConfig['clock']>): GameConfig => ({ ...defaultConfig(), clock: { ...defaultConfig().clock, ...clock } });
const roster: Roster = [['alice'], ['bob']];
const S = 1000;

describe('步时不限', () => {
  it('步时 0：只看局时', () => {
    const s = createGame(cfg({ gameSeconds: 600, moveSeconds: 0, incrementSeconds: 0 }), roster, 0);
    expect(clockDeadline(s)).toEqual({ team: 0, at: 600 * S });
  });

  it('有步时的旧逻辑不变：步时和局时先到的那个', () => {
    const s = createGame(cfg({ gameSeconds: 600, moveSeconds: 60, incrementSeconds: 5 }), roster, 0);
    expect(clockDeadline(s)).toEqual({ team: 0, at: 60 * S });
  });

  it('改设置时 0 保留为不限，其余最少 5 秒', () => {
    expect(applyConfigPatch(defaultConfig(), { clock: { moveSeconds: 0 } }).clock.moveSeconds).toBe(0);
    expect(applyConfigPatch(defaultConfig(), { clock: { moveSeconds: 2 } }).clock.moveSeconds).toBe(5);
    expect(stepLabel(0)).toBe('不限');
    expect(stepLabel(90)).toBe('1分30秒');
  });

  it('掉线判负：另一队获胜，理由是 away', () => {
    const s = createGame(cfg({ moveSeconds: 0 }), roster, 0);
    const end = applyAction(s, { type: 'away', team: 1, at: 61 * S });
    expect(end.result).toEqual({ kind: 'win', winner: 0, reason: 'away' });
  });
});
