import { describe, expect, it } from 'vitest';
import { defaultConfig, type GameConfig, type OpeningId } from '../src/config.ts';
import { applyAction, canRequestUndo, clockDeadline, createGame, currentTurn, GameError, replay, type GameAction, type GameState } from '../src/game.ts';
import type { OpeningAction } from '../src/opening.ts';

const P = (x: number, y: number) => ({ x, y });
const THREE = [P(7, 7), P(7, 6), P(8, 5)];

function cfg(opening: OpeningId, sizes: [number, number] = [1, 1]): GameConfig {
  return { ...defaultConfig(), opening, teamSizes: sizes };
}
let clock = 1000;
const op = (by: string, action: OpeningAction): GameAction => ({ type: 'opening', by, action, at: (clock += 100) });
const mv = (by: string, x: number, y: number): GameAction => ({ type: 'move', by, x, y, at: (clock += 100) });
const errCode = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof GameError ? e.code : String(e);
  }
  return null;
};

describe('开局规则接入对局', () => {
  it('2v2 Swap2：甲1 摆三颗 → 乙1 选择再添两颗 → 甲2 选颜色 → 按颜色轮流（A2）', () => {
    let g: GameState = createGame(cfg('swap2', [2, 2]), [['a1', 'a2'], ['b1', 'b2']], 1000);
    expect(currentTurn(g)).toMatchObject({ userId: 'a1', opening: { kind: 'place', count: 3 } });
    // 开局阶段不能直接落子
    expect(errCode(() => applyAction(g, mv('a1', 0, 0)))).toBe('opening');
    g = applyAction(g, op('a1', { type: 'place', points: THREE }));
    expect(g.moves.map((m) => m.stone)).toEqual(['black', 'white', 'black']);
    expect(currentTurn(g)).toMatchObject({ userId: 'b1', opening: { kind: 'swap2' } });
    g = applyAction(g, op('b1', { type: 'swap2', choice: 'more', points: [P(9, 9), P(10, 10)] }));
    expect(currentTurn(g)).toMatchObject({ userId: 'a2', opening: { kind: 'color' } });
    expect(errCode(() => applyAction(g, op('a1', { type: 'color', stone: 'white' })))).toBe('not-your-turn');
    g = applyAction(g, op('a2', { type: 'color', stone: 'white' }));
    // 甲队执白，乙队执黑；第 6 手白：甲队下一位是 a1
    expect(g.opening).toBeNull();
    expect(g.colors).toEqual(['white', 'black']);
    expect(g.openingMoves).toBe(5);
    expect(currentTurn(g)).toMatchObject({ userId: 'a1', stone: 'white' });
    expect(currentTurn(g)!.opening).toBeUndefined();
    g = applyAction(g, mv('a1', 3, 3));
    expect(currentTurn(g)).toMatchObject({ userId: 'b2', stone: 'black' });
  });

  it('开局阶段的子不能悔；开局后自己下的两手可以悔', () => {
    let g = createGame(cfg('swap1'), [['a'], ['b']], 1000);
    g = applyAction(g, op('a', { type: 'place', points: THREE }));
    expect(canRequestUndo(g, 1)).toBe('undo-empty');
    g = applyAction(g, op('b', { type: 'color', stone: 'white' }));
    // b 执白下第 4 手
    g = applyAction(g, mv('b', 3, 3));
    expect(canRequestUndo(g, 0)).toBe('undo-empty');
    g = applyAction(g, mv('a', 4, 4));
    expect(canRequestUndo(g, 1)).toBeNull();
    g = applyAction(g, { type: 'undo', by: 'b', team: 1, accepted: true, at: (clock += 100) });
    expect(g.moves).toHaveLength(3);
    expect(currentTurn(g)!.userId).toBe('b');
  });

  it('开局操作也计时、也加秒；超时判负', () => {
    const c = cfg('rif');
    c.clock = { gameSeconds: 60, moveSeconds: 10, incrementSeconds: 5 };
    let g = createGame(c, [['a'], ['b']], 0);
    expect(clockDeadline(g)).toEqual({ team: 0, at: 10_000 });
    g = applyAction(g, { type: 'opening', by: 'a', action: { type: 'place', points: THREE }, at: 4000 });
    expect(g.clock.remaining[0]).toBe(60_000 - 4000 + 5000);
    expect(clockDeadline(g)).toEqual({ team: 1, at: 14_000 });
    expect(errCode(() => applyAction(g, { type: 'opening', by: 'b', action: { type: 'color', stone: 'black' }, at: 20_000 }))).toBe('time-up');
    g = applyAction(g, { type: 'timeout', team: 1, at: 14_000 });
    expect(g.result).toMatchObject({ kind: 'win', winner: 0, reason: 'timeout' });
  });

  it('RIF 全流程，记录可以重放', () => {
    const roster: [string[], string[]] = [['a'], ['b']];
    const actions: GameAction[] = [
      op('a', { type: 'place', points: THREE }),
      op('b', { type: 'color', stone: 'black' }),
      op('a', { type: 'place', points: [P(3, 3)] }),
      op('b', { type: 'offer', points: [P(9, 9), P(5, 9)] }),
      op('a', { type: 'pick', point: P(9, 9) }),
      mv('a', 1, 1),
    ];
    const g = replay(cfg('rif'), roster, actions, 1000);
    expect(g.colors).toEqual(['white', 'black']);
    expect(g.moves).toHaveLength(6);
    expect(g.moves[4]).toMatchObject({ x: 9, y: 9, stone: 'black' });
    expect(g.moves[5]).toMatchObject({ x: 1, y: 1, stone: 'white', by: 'a' });
    expect(currentTurn(g)).toMatchObject({ userId: 'b', stone: 'black' });
  });

  it('无开局规则时照旧', () => {
    const g = createGame(cfg('none'), [['a'], ['b']], 0);
    expect(g.opening).toBeNull();
    expect(currentTurn(g)).toEqual({ team: 0, seat: 0, userId: 'a', stone: 'black' });
  });
});
