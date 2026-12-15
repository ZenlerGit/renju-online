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
    // 两头都开的连三：只有紧挨的两头挡得住（挡远一格，另一头还能成活四）
    expect(forced(b, 'white')).toEqual({ reason: 'block-three', points: ['G8', 'K8'] });
  });

  it('断三也算活三；挡断三可以挡中间，也可以挡两头', () => {
    const b = board(['g8', 'h8', 'j8'], ['a1', 'a3']);
    expect(forced(b, 'black')).toEqual({ reason: 'make-four', points: ['I8'] });
    expect(forced(b, 'white')).toEqual({ reason: 'block-three', points: ['F8', 'I8', 'K8'] });
  });

  it('一头有对方子的活三：近的一头、远的两点都算挡住', () => {
    // 黑 H8 H9 H10，白 H6：黑只有 H11 能成活四，白挡 H7、H11、H12 都行
    const b = board(['h8', 'h9', 'h10'], ['h6', 'a1']);
    expect(forced(b, 'black')).toEqual({ reason: 'make-four', points: ['H11'] });
    expect(forced(b, 'white')).toEqual({ reason: 'block-three', points: ['H11', 'H12', 'H7'] });
  });

  it('对手有活三时，自己也可以冲四抢先', () => {
    // 黑活三 H8-J8；白 B2 B3 B4 上面被黑 B6 挡住，走 B1 或 B5 都是冲四
    const b = board(['h8', 'i8', 'j8', 'b6'], ['b2', 'b3', 'b4', 'a1']);
    const f = forced(b, 'white')!;
    expect(f.reason).toBe('block-three');
    expect(f.points).toEqual(expect.arrayContaining(['G8', 'K8', 'B1', 'B5']));
  });

  it('自己有活三时只能走成活四，不能用冲四代替', () => {
    const b = board(['h8', 'i8', 'j8', 'b2', 'b3', 'b4'], ['b6', 'a1', 'a3', 'o15']);
    expect(forced(b, 'black')).toEqual({ reason: 'make-four', points: ['G8', 'K8'] });
  });

  it('对手冲四：必须挡唯一的成五点；对手活四：挡任意一头', () => {
    const rush = board(['h8', 'i8', 'j8', 'k8'], ['g8', 'a1', 'a3']);
    expect(forced(rush, 'white')).toEqual({ reason: 'block-four', points: ['L8'] });
    const open = board(['h8', 'i8', 'j8', 'k8'], ['a1', 'a3', 'c5']);
    expect(forced(open, 'white')).toEqual({ reason: 'block-four', points: ['G8', 'L8'] });
  });

  it('双方都有四：自己能连五优先', () => {
    const b = board(['h8', 'i8', 'j8', 'k8'], ['h10', 'i10', 'j10', 'k10']);
    expect(forced(b, 'black')).toEqual({ reason: 'must-five', points: ['G8', 'L8'] });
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
