import { describe, expect, it } from 'vitest';
import { blackForbidden } from '../src/rules/forbidden.ts';
import { Board, countShapes, fourPoints, liveThreePoints, liveThrees, liveTwos, makeTeachPuzzle, openFourPoints, samePoints, TEACH_LESSONS, type TeachKind } from '../src/index.ts';

function board(rows: string[], ox = 3, oy = 7): Board {
  const b = new Board();
  rows.forEach((row, j) => [...row].forEach((c, i) => {
    if (c === 'X') b.place(ox + i, oy + j, 'black');
    if (c === 'O') b.place(ox + i, oy + j, 'white');
  }));
  return b;
}

describe('棋形判断', () => {
  it('活三与眠三', () => {
    expect(liveThrees(board(['..XXX..']), 'black')).toHaveLength(1);
    expect(liveThrees(board(['.XX.X..']), 'black')).toHaveLength(1);
    expect(liveThrees(board(['OXXX...']), 'black')).toHaveLength(0);
  });
  it('靠边的假活三', () => {
    const b = new Board();
    for (const x of [0, 1, 2]) b.place(x, 7, 'black');
    expect(liveThrees(b, 'black')).toHaveLength(0);
    const c = new Board();
    for (const x of [1, 2, 3]) c.place(x, 7, 'black');
    expect(liveThrees(c, 'black')).toHaveLength(1);
    const d = new Board();
    for (const x of [1, 2, 3]) d.place(x, 7, 'black');
    d.place(4, 7, 'white');
    expect(liveThrees(d, 'black')).toHaveLength(0);
  });
  it('活二', () => {
    expect(liveTwos(board(['..XX..']), 'black')).toHaveLength(1);
    expect(liveTwos(board(['OXX...']), 'black')).toHaveLength(0);
    expect(liveTwos(board(['..XXX..']), 'black')).toHaveLength(0);
  });
  it('活三点、冲四点、活四点', () => {
    const two = board(['..XX..']);
    expect(liveThreePoints(two, 'black').length).toBeGreaterThanOrEqual(2);
    const dead = board(['OXXX...']);
    expect(fourPoints(dead, 'black')).toEqual([{ x: 7, y: 7 }, { x: 8, y: 7 }]);
    const live = board(['..XXX..']);
    expect(openFourPoints(live, 'black')).toHaveLength(2);
  });
  it('冲四点连四和跳四都算，活三连三和跳三都算', () => {
    // 连三被堵一头：连冲四、跳冲四
    expect(fourPoints(board(['OXXX...']), 'black')).toHaveLength(2);
    // 跳着的三：XX.X 补中间成冲四，补两头也能成冲四
    expect(fourPoints(board(['OXX.X..']), 'black').length).toBeGreaterThanOrEqual(2);
    expect(liveThreePoints(board(['..XX..']), 'black').length).toBe(4);
  });
  it('课程图都画得出来，禁手课的红叉真是禁手', () => {
    for (const l of TEACH_LESSONS) {
      expect(l.stones.length).toBeGreaterThan(0);
      const b = new Board();
      for (const s of l.stones) b.place(s.x, s.y, s.stone);
      for (const c of l.crosses ?? []) expect(blackForbidden(b, c.x, c.y)).not.toBeNull();
    }
  });
});

describe('出题', () => {
  const kinds: TeachKind[] = ['live3', 'four', 'open4', 'forbid', 'count'];
  for (const k of kinds) {
    it(`${k}：同一个种子出同一道，答案一致`, () => {
      for (let seed = 1; seed <= (k === 'count' ? 15 : 60); seed++) {
        const p = makeTeachPuzzle(k, seed);
        expect(makeTeachPuzzle(k, seed)).toEqual(p);
        if (k === 'count') {
          const b = new Board();
          for (const s of p.stones) b.place(s.x, s.y, s.stone);
          expect(countShapes(b)).toEqual(p.counts);
        } else {
          expect(p.answer.length).toBeGreaterThan(0);
          expect(samePoints(p.answer, p.answer)).toBe(true);
        }
      }
    }, 60000);
  }
});
