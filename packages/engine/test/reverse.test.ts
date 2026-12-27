import { describe, expect, it } from 'vitest';
import { Board, getRule, otherStone, parseCoord, toCoord, type Stone } from '@renju/core';
import { CELLS, MATE, ReverseBoard, ReverseEngine, WEIGHT_SIZE, expand, type Side } from '../src/reverse.ts';

const rule = getRule('reverse');
const cellOf = (c: string) => {
  const p = parseCoord(c)!;
  return p.y * 15 + p.x;
};
const nameOf = (c: number) => toCoord({ x: c % 15, y: Math.floor(c / 15) });
let r = 12345;
const rnd = (n: number) => ((r = (r * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;

describe('反向五子棋引擎', () => {
  it('随机下很多盘，每一步的合法点、会不会连五都和规则一致；提子后完全复原', () => {
    const w = Float32Array.from({ length: WEIGHT_SIZE }, () => rnd(200) - 100);
    const out = new Int16Array(CELLS);
    for (let g = 0; g < 60; g++) {
      const a = new Board(15);
      const b = new ReverseBoard(expand(w));
      const played: number[] = [];
      let s: Stone = 'black';
      while (played.length < CELLS) {
        const me: Side = s === 'black' ? 0 : 1;
        const f = rule.legalMoves!(a, s);
        const n = b.forced(me, out);
        expect(n < 0).toBe(!f);
        let c: number;
        if (f) {
          const mine = [...out.subarray(0, n)].sort((x, y) => x - y);
          expect(mine).toEqual(f.points.map((p) => p.y * 15 + p.x).sort((x, y) => x - y));
          c = mine[rnd(mine.length)]!;
        } else {
          const near: number[] = [];
          for (let i = 0; i < CELLS; i++) if (!b.cells[i] && (rnd(6) === 0 || played.some((q) => Math.abs((q % 15) - (i % 15)) <= 1 && Math.abs(Math.floor(q / 15) - Math.floor(i / 15)) <= 1))) near.push(i);
          if (!near.length) break;
          c = near[rnd(near.length)]!;
        }
        const five = b.makesFive(c, me);
        a.place(c % 15, Math.floor(c / 15), s);
        b.place(c, me);
        played.push(c);
        expect(rule.loses!(a, c % 15, Math.floor(c / 15), s)).toBe(five);
        if (five) break;
        s = otherStone(s);
      }
      // 重新摆一遍，和一步步下出来的打分一样
      const again = new ReverseBoard(expand(w));
      [...played.keys()].reverse().forEach((i) => again.place(played[i]!, (i % 2) as Side));
      expect(again.evaluate(0)).toBe(b.evaluate(0));
      expect(again.evaluate(1)).toBe(b.evaluate(1));
      while (played.length) b.remove(played.pop()!, (played.length % 2) as Side);
      const empty = new ReverseBoard(expand(w));
      expect([b.h1, b.h2, b.count, b.four[0].n, b.three[0].n, b.three[1].n, b.open[1].n]).toEqual([0, 0, 0, 0, 0, 0, 0]);
      expect(b.evaluate(0)).toBe(empty.evaluate(0));
    }
  });

  it('用眠三冲四，让对方挡出第二个活三', () => {
    const e = new ReverseEngine(new Float32Array(WEIGHT_SIZE));
    ['H8', 'G10', 'I9', 'I8', 'I10', 'H11', 'I13', 'H9'].forEach((c, i) => e.board.place(cellOf(c), (i % 2) as Side));
    const before = [e.board.h1, e.board.h2];
    const res = e.think(0, { nodes: 20000 });
    expect(nameOf(res.move)).toBe('I11');
    expect(res.mate).toBeGreaterThan(0);
    // 算完以后棋盘原样还回来
    expect(e.board.count).toBe(8);
    expect([e.board.h1, e.board.h2]).toEqual(before);
  });

  it('算出的输赢按规则走下去真的成立', () => {
    // 自己有活三、对方没有四：3 手后自己连五
    const e = new ReverseEngine(new Float32Array(WEIGHT_SIZE));
    for (const c of ['H8', 'I8', 'J8']) e.board.place(cellOf(c), 0);
    for (const c of ['A1', 'C5', 'O9']) e.board.place(cellOf(c), 1);
    const res = e.think(0, { nodes: 20000 });
    expect(res.mate).toBe(-3);
    expect(res.score).toBe(-MATE + 3);
  });

  it('让着下：只在合法点里挑，不走看得出会输的点，棋盘原样还回来', () => {
    const e = new ReverseEngine(new Float32Array(WEIGHT_SIZE));
    for (const c of ['H8', 'I8', 'J9', 'J10']) e.board.place(cellOf(c), 0);
    for (const c of ['C5', 'O9', 'C12', 'D2']) e.board.place(cellOf(c), 1);
    const before = [e.board.h1, e.board.h2, e.board.count];
    // 走这点同时做出两个活三，对方只能挡一个，另一个逼着自己连五
    const losing = cellOf('J8');
    expect(e.legal(0)).toContain(losing);
    for (let i = 0; i < 200; i++) {
      const c = e.casual(0, 1e6, () => i / 200);
      expect(e.legal(0)).toContain(c);
      expect(c).not.toBe(losing);
      const stones = [...e.board.cells.keys()].filter((q) => e.board.cells[q]);
      expect(stones.some((q) => Math.abs((q % 15) - (c % 15)) <= 2 && Math.abs(Math.floor(q / 15) - Math.floor(c / 15)) <= 2)).toBe(true);
    }
    expect([e.board.h1, e.board.h2, e.board.count]).toEqual(before);
  });
});
