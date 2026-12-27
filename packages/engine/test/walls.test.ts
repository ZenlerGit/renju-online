import { describe, expect, it } from 'vitest';
import type { Position, Stone } from '@renju/core';
import { boardLines, forcedBlock, legalMove, localMove, rankMoves, Vcf, vcfWin } from '../src/browser.ts';

const row = (y: number, xs: number[], stone: Stone) => xs.map((x) => ({ x, y, stone }));
const pos = (stones: Position['stones'], toMove: Stone, walls: Position['walls'] = []): Position => ({ rule: 'freestyle', stones, toMove, walls });

describe('局面里有墙', () => {
  it('不能下在墙上，发给引擎是 x,y,3', () => {
    const p = pos(row(7, [7], 'black'), 'white', [{ x: 8, y: 8 }]);
    expect(legalMove(p, { x: 8, y: 8 })).toBe(false);
    expect(rankMoves(p).some((m) => m.x === 8 && m.y === 8)).toBe(false);
    expect(boardLines(p)).toEqual(['7,7,2', '8,8,3']);
  });

  it('活三一头是墙就成不了活四，不算连续冲四必胜', () => {
    const three = row(7, [5, 6, 7], 'black');
    expect(new Vcf('freestyle', three).solve('black', 2)).not.toBeNull();
    expect(new Vcf('freestyle', three, [{ x: 4, y: 7 }, { x: 9, y: 7 }]).solve('black', 9)).toBeNull();
    expect(vcfWin(pos(three, 'black', [{ x: 4, y: 7 }, { x: 9, y: 7 }]))).toBeNull();
  });

  it('对方冲四，成五的点是墙就不用挡；三档都不下在墙上', () => {
    const four = row(7, [4, 5, 6, 7], 'black');
    const stones = [...four, ...row(3, [3], 'white'), ...row(7, [3], 'white')];
    expect(forcedBlock(pos(stones, 'white'))).toEqual({ kind: 'block', move: { x: 8, y: 7 } });
    const walled = pos(stones, 'white', [{ x: 8, y: 7 }]);
    expect(forcedBlock(walled)).toBeNull();
    for (const lv of [1, 2, 3]) for (let i = 0; i < 20; i++) expect(localMove(walled, lv)).not.toEqual({ x: 8, y: 7 });
  });
});
