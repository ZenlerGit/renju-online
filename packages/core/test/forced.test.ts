import { describe, expect, it } from 'vitest';
import { applyAction, Board, createGame, currentTurn, defaultConfig, forcedMoves, GameError, parseCoord, toCoord, type GameState, type Roster, type Stone } from '../src/index.ts';

function board(black: string[], white: string[]): Board {
  const b = new Board();
  for (const c of black) b.place(parseCoord(c)!.x, parseCoord(c)!.y, 'black');
  for (const c of white) b.place(parseCoord(c)!.x, parseCoord(c)!.y, 'white');
  return b;
}
const forced = (b: Board, s: Stone) => {
  const f = forcedMoves(b, s);
  return f && { reason: f.reason, points: f.points.map((p) => toCoord(p)).sort() };
};

describe('反向五子棋强制着法', () => {
  it('空棋盘和普通局面自由落子', () => {
    expect(forced(new Board(), 'black')).toBeNull();
    expect(forced(board(['h8', 'j10'], ['h9']), 'white')).toBeNull();
  });

  it('自己活三：必须走成活四；对手活三：必须挡', () => {
    const b = board(['h8', 'i8', 'j8'], ['a1', 'a3']);
    expect(forced(b, 'black')).toEqual({ reason: 'make-four', points: ['G8', 'K8'] });
    expect(forced(b, 'white')).toEqual({ reason: 'block-three', points: ['G8', 'K8'] });
  });

  it('断三也算活三', () => {
    const b = board(['g8', 'h8', 'j8'], ['a1', 'a3']);
    expect(forced(b, 'black')).toEqual({ reason: 'make-four', points: ['I8'] });
  });

  it('对手冲四：必须挡唯一的成五点；活四不强制挡', () => {
    const rush = board(['h8', 'i8', 'j8', 'k8'], ['g8', 'a1', 'a3']);
    expect(forced(rush, 'white')).toEqual({ reason: 'block-four', points: ['L8'] });
    const open = board(['h8', 'i8', 'j8', 'k8'], ['a1', 'a3', 'c5']);
    expect(forced(open, 'white')?.reason).not.toBe('block-four');
  });

  it('自己能连五：必须连五（走了就输）', () => {
    const b = board(['h8', 'i8', 'j8', 'k8'], ['g8', 'a1', 'a3']);
    expect(forced(b, 'black')).toEqual({ reason: 'must-five', points: ['L8'] });
  });

  it('对局里下了不合法的点会被拒绝', () => {
    const roster: Roster = [['alice'], ['bob']];
    let s: GameState = createGame({ ...defaultConfig(), rule: 'reverse' }, roster);
    const move = (c: string) => {
      const p = parseCoord(c)!;
      s = applyAction(s, { type: 'move', by: currentTurn(s)!.userId, x: p.x, y: p.y, at: 0 });
    };
    ['h8', 'a1', 'i8', 'a3', 'j8'].forEach(move); // 黑活三，白必须挡 g8/k8
    expect(() => move('o15')).toThrow(GameError);
    try {
      move('o15');
    } catch (e) {
      expect((e as GameError).code).toBe('forced');
      expect((e as GameError).message).toContain('活三');
    }
    move('k8');
    expect(s.moves.length).toBe(6);
  });
});
