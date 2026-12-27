import { describe, expect, it } from 'vitest';
import { applyAction, Board, getRule, applyConfigPatch, botLevelsForRule, createGame, currentTurn, defaultConfig, parseCoord, type GameConfig, type GameState, type Roster } from '../src/index.ts';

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
  it('反向五子棋：黑走出双活三被逼成活四，最后只能自己连五判负', () => {
    // 黑 j8 同时成两个活三；白挡掉一个；黑必须把另一个走成活四；白挡活四一头；黑必须连五 → 输
    const s = play(createGame(cfg({ rule: 'reverse' }), roster), ['h8', 'o15', 'i8', 'o12', 'j9', 'o9', 'j10', 'o6', 'j8', 'g8', 'j11', 'j12', 'j7']);
    expect(s.result).toEqual({ kind: 'win', winner: 1, reason: 'gave-five' });
  });

  it('反向五子棋：长连也算自己连五', () => {
    const b = new Board();
    for (const c of ['a1', 'b1', 'c1', 'e1', 'f1', 'd1']) b.place(parseCoord(c)!.x, parseCoord(c)!.y, 'black');
    expect(getRule('reverse').loses!(b, 3, 14, 'black')).toBe(true);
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

  it('反向五子棋五档机器人都有，别的趣味规则只有前三档', () => {
    expect(botLevelsForRule('six')).toEqual([1, 2, 3]);
    expect(botLevelsForRule('reverse')).toEqual([1, 2, 3, 4, 5]);
    expect(botLevelsForRule('renju')).toEqual([1, 2, 3, 4, 5]);
  });
});
