import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applySkeleton, buildShelf, mergeSkeleton, parseOpeningBook, readSkeleton } from '../src/index.ts';

// 内容不在仓库里：读仓库外的内容目录（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content），没有就跳过要用它的测试
const BOOK_FILE = join(process.env.RENJU_CONTENT ?? fileURLToPath(new URL('../../../../renju-content', import.meta.url)), 'opening-book/sxg-v1.json');
const HAS_BOOK = existsSync(BOOK_FILE);
const kb = parseOpeningBook(HAS_BOOK ? JSON.parse(readFileSync(BOOK_FILE, 'utf8')) : { v: 1, source: '', openings: [] });

describe.skipIf(!HAS_BOOK)('棋谱学习的骨架文件', () => {
  const file = {
    format: 'renju-skeleton',
    version: 1,
    openings: [{
      name: '花月',
      fours: [
        { name: '花缅', moves: 'H8H9G9G8', points: [{ at: 'F7', rank: 1, verdict: 'win' }, { at: 'J10', rank: 2, verdict: '平' }] },
        { moves: 'H8 H9 G9 G7', points: [{ moves: 'H8H9G9G7F8', rank: 1, verdict: 'lose' }] },
        { moves: 'H8H9G9', points: [] },
      ],
    }],
  };

  it('认得开局和四，坏的写进 errors，读得懂的照样收', () => {
    const { openings, errors } = readSkeleton(file, kb);
    expect(openings).toHaveLength(1);
    expect(openings[0]!.code).toBe('d4');
    expect(openings[0]!.fours.map((f) => f.name)).toEqual(['花缅', expect.any(String)]);
    expect(openings[0]!.fours[0]!.w4).toEqual(kb.openings.find((o) => o.code === 'd4')!.variants.find((v) => v.name === '花缅')!.w4);
    expect(openings[0]!.fours[0]!.points.map((p) => [p.rank, p.verdict])).toEqual([[1, 'win'], [2, 'balance']]);
    expect(errors).toHaveLength(1);
    expect(readSkeleton({ openings: [{ name: '寒星', fours: file.openings[0]!.fours }] }, kb).errors[0]).toContain('花月');
  });

  it('转了方向写也是同一个四', () => {
    // 左右翻：H→H，G→I，F→J
    const turned = readSkeleton({ openings: [{ name: '花月', fours: [{ moves: 'H8H9I9I8', points: [{ at: 'J7', verdict: 'win' }] }] }] }, kb);
    expect(turned.openings[0]!.fours[0]!.w4).toEqual(readSkeleton(file, kb).openings[0]!.fours[0]!.w4);
  });

  it('用到目录上：同一个白 4 换打点、名字不变，新的四接在后面；再传同一个四换掉旧的', () => {
    const { openings } = readSkeleton(file, kb);
    const shelf = buildShelf(applySkeleton(kb, { d4: openings[0]!.fours }), {}, []);
    const hy = shelf.find((o) => o.key === 'd4')!;
    expect(hy.fours.map((f) => f.name).slice(0, 2)).toEqual(['花缅', '花欲']);
    expect(hy.fours).toHaveLength(3);
    expect(hy.fours[0]!.points).toHaveLength(2);
    expect(hy.fours[2]!.points[0]!.verdict).toBe('lose');
    const again = mergeSkeleton(openings[0]!.fours, [{ ...openings[0]!.fours[1]!, points: [] }]);
    expect(again).toHaveLength(2);
    expect(again[1]!.points).toEqual([]);
  });
});
