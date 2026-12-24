import { describe, expect, it } from 'vitest';
import { funJudge, funSolved, otherStone, type Point } from '@renju/core';
import { cutText, inkToCells, pack, splitLines, type Ink } from '../src/custom/fun/glyph.ts';
import { FunSolver, makeFun, solveFun, type FunBest } from '../src/custom/fun/maker.ts';

const ink = (w: number, h: number, on: (x: number, y: number) => boolean): Ink => ({ w, h, data: Uint8Array.from({ length: w * h }, (_, i) => (on(i % w, Math.floor(i / w)) ? 1 : 0)) });
/** 「520」 */
const WORD = [
  '...................',
  '.#####..###...###..',
  '.#.....#...#.#...#.',
  '.#.....#...#.#...#.',
  '.####.....#..#...#.',
  '.#...#...#...#...#.',
  '.....#..#....#...#.',
  '.#...#.#.....#...#.',
  '..###..####...###..',
  '...................',
];

describe('字摆成棋子', () => {
  it('字数：汉字算两个，最多 4 个汉字或 8 个字母数字；分两行时上短下长', () => {
    expect(cutText(' 新年 快乐啊').join('')).toBe('新年快乐');
    expect(cutText('ABCDEFGHI').join('')).toBe('ABCDEFGH');
    expect(cutText('我爱520!!').join('')).toBe('我爱520!');
    expect(cutText('♥😊A').join('')).toBe('♥A');
    const lines = (t: string) => splitLines([...t]).map((l) => l.join(''));
    expect(lines('冲四')).toEqual(['冲四']);
    expect(lines('五子棋')).toEqual(['五', '子棋']);
    expect(lines('新年快乐')).toEqual(['新年', '快乐']);
    expect(lines('2027')).toEqual(['2027']);
    expect(lines('HAPPY')).toEqual(['HA', 'PPY']);
  });

  it('粗笔画抽成一格宽，实心图形保持实心', () => {
    const cross = inkToCells(ink(240, 240, (x, y) => (x > 105 && x < 135 && y > 10 && y < 230) || (y > 105 && y < 135 && x > 10 && x < 230)), 9);
    expect(cross).toHaveLength(17);
    const block = inkToCells(ink(240, 240, (x, y) => x > 20 && x < 220 && y > 20 && y < 220), 9);
    expect(block).toHaveLength(81);
    expect(inkToCells(ink(20, 20, () => false), 9)).toEqual([]);
    const bang = inkToCells(ink(60, 240, (x, y) => x > 20 && x < 40 && ((y > 10 && y < 170) || (y > 205 && y < 225))), 9);
    expect(Math.max(...bang.map((p) => p.y))).toBe(8);
    expect(bang.length).toBeLessThan(9);
  });

  it('字和字挤紧但不挨着，四周留一格', () => {
    const box: Point[] = [0, 1, 2].flatMap((x) => [0, 1, 2].map((y) => ({ x, y })));
    const got = pack([[box, box], [box]])!;
    expect(got.size).toEqual({ w: 9, h: 9 });
    expect(got.points).toHaveLength(27);
    expect(new Set(got.points.map((p) => `${p.x},${p.y}`)).size).toBe(27);
  });
});

describe('自动出题', () => {
  it('做出的题黑白一样多，用游戏的判题走得通，再算一遍仍然只有一种杀法', () => {
    const points = WORD.flatMap((r, y) => [...r].flatMap((c, x) => (c === '#' ? [{ x, y }] : [])));
    const size = { w: WORD[0]!.length, h: WORD.length };
    let best: FunBest | null = null;
    const end = Date.now() + 20_000;
    makeFun(size, points, (b) => (best = b), () => !!best || Date.now() > end);
    const b = best as FunBest | null;
    expect(b).not.toBeNull();
    const black = b!.stones.filter((s) => s.stone === 'black');
    const white = b!.stones.filter((s) => s.stone === 'white');
    expect(black.length).toBe(white.length);

    const v = new FunSolver(size);
    for (const s of b!.stones) v.put(s.y * size.w + s.x, s.stone === 'black' ? 0 : 1);
    const r = v.solve(1_000_000, 5);
    expect(r).toMatchObject({ over: false, broken: 0, kinds: 1 });

    const moves: Point[] = [];
    let won = false;
    for (let i = 0; i < r.path.length; i += 2) {
      const p = { x: r.path[i]! % size.w, y: Math.floor(r.path[i]! / size.w) };
      const judge = funJudge({ size, black, white }, 'renju', 'black', moves);
      expect(judge.rule.forbidden(judge.board, p.x, p.y, 'black')).toBeNull();
      expect(judge.isFourMove(p, 'black')).toBe(true);
      const a = judge.reply(p, 'black');
      expect(a.defenderWon).toBeFalsy();
      won = a.attackerWon;
      if (!won) moves.push(p, a.block!);
    }
    expect(won).toBe(true);
    expect((r.path.length + 1) >> 1).toBe(b!.moves);

    const pos = { size, black, white };
    const answer = solveFun(pos)!;
    expect(funSolved(pos, 'renju', 'black', answer)).toBe(true);
    expect(funSolved(pos, 'renju', 'black', answer.slice(0, -1))).toBe(false);
    expect(solveFun({ size, black: black.slice(0, 2), white: [] })).toBeNull();
  }, 30_000);

  it('禁手判得和游戏规则一样（随机局面对照）', () => {
    const size = { w: 11, h: 9 };
    let checked = 0;
    let banned = 0;
    for (let n = 0; n < 100; n++) {
      const stones = Array.from({ length: 99 }, (_, i) => ({ x: i % 11, y: Math.floor(i / 11), r: Math.random() })).filter((s) => s.r < 0.4).map((s) => ({ x: s.x, y: s.y, stone: s.r < 0.27 ? ('black' as const) : otherStone('black') }));
      const v = new FunSolver(size);
      for (const s of stones) v.put(s.y * 11 + s.x, s.stone === 'black' ? 0 : 1);
      const judge = funJudge({ size, black: stones.filter((s) => s.stone === 'black'), white: stones.filter((s) => s.stone === 'white') }, 'renju', 'black');
      for (let c = 0; c < 99; c++) {
        if (v.cells[c]) continue;
        const want = judge.rule.forbidden(judge.board, c % 11, Math.floor(c / 11), 'black') !== null;
        expect(v.forbidden(c), `局面 ${JSON.stringify(stones)} 点 ${c}`).toBe(want);
        checked++;
        if (want) banned++;
      }
    }
    expect(checked).toBeGreaterThan(4_000);
    expect(banned).toBeGreaterThan(100);
  });
});
