import { describe, expect, it } from 'vitest';
import { applyAction, applyConfigPatch, botLevelsForRule, createGame, currentTurn, defaultConfig, parseCoord, type GameConfig, type GameState, type Roster } from '../src/index.ts';

const cfg = (over: Partial<GameConfig> = {}): GameConfig => ({ ...defaultConfig(), ...over });
const roster: Roster = [['alice'], ['bob']];

function play(state: GameState, coords: string[]): GameState {
  return coords.reduce((s, c) => {
    const p = parseCoord(c)!;
    const turn = currentTurn(s)!;
    return applyAction(s, { type: 'move', by: turn.userId, x: p.x, y: p.y, at: 0 });
  }, state);
}

describe('趣味规则', () => {
  it('反向五子棋：自己连五判负，长连也输', () => {
    const s = play(createGame(cfg({ rule: 'reverse' }), roster), ['a1', 'a3', 'b1', 'b3', 'c1', 'c3', 'd1', 'd3', 'e1']);
    expect(s.result).toEqual({ kind: 'win', winner: 1, reason: 'gave-five' });
    const six = play(createGame(cfg({ rule: 'reverse' }), roster), ['a1', 'a3', 'b1', 'b3', 'c1', 'c3', 'e1', 'e3', 'f1', 'f3', 'd1']);
    expect(six.result).toMatchObject({ winner: 1, reason: 'gave-five' });
  });

  it('连六：五子不算，六子才赢', () => {
    const five = play(createGame(cfg({ rule: 'six' }), roster), ['a1', 'a3', 'b1', 'b3', 'c1', 'c3', 'd1', 'd3', 'e1']);
    expect(five.result).toBeNull();
    const six = play(five, ['e3', 'f1']);
    expect(six.result).toEqual({ kind: 'win', winner: 0, reason: 'five' });
  });

  it('建房能选趣味规则，开局流程固定为无', () => {
    const c = applyConfigPatch(defaultConfig(), { rule: 'reverse', opening: 'swap2' });
    expect(c.rule).toBe('reverse');
    expect(c.opening).toBe('none');
  });

  it('趣味规则只能选前三档机器人', () => {
    expect(botLevelsForRule('six')).toEqual([1, 2, 3]);
    expect(botLevelsForRule('renju')).toEqual([1, 2, 3, 4, 5]);
  });
});
