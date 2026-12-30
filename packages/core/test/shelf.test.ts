import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildShelf, changeShelf, sortShelf, KIFU_ROOT, KifuTree, parseOpeningBook, publicShelf, rankText, shelfBranches, shelfState, type Point } from '../src/index.ts';

// 内容不在仓库里：读仓库外的内容目录（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content），没有就跳过要用它的测试
const BOOK_FILE = join(process.env.RENJU_CONTENT ?? fileURLToPath(new URL('../../../../renju-content', import.meta.url)), 'opening-book/sxg-v1.json');
const HAS_BOOK = existsSync(BOOK_FILE);
const kb = parseOpeningBook(HAS_BOOK ? JSON.parse(readFileSync(BOOK_FILE, 'utf8')) : { v: 1, source: '', openings: [] });

describe.skipIf(!HAS_BOOK)('棋谱学习目录', () => {
  it('26 个开局，四和打点都从漱星阁来，打点带第几打和结论', () => {
    const shelf = buildShelf(kb, {}, []);
    expect(shelf).toHaveLength(26);
    const hy = shelf.find((o) => o.title === '花月')!;
    expect(hy.stones).toEqual([{ x: 7, y: 7 }, { x: 7, y: 6 }, { x: 8, y: 6 }]);
    expect(hy.fours.length).toBeGreaterThanOrEqual(2);
    const p = hy.fours[0]!.points[0]!;
    expect(p.rank).toBe(1);
    expect(['win', 'balance', 'lose', 'unknown']).toContain(p.verdict);
    expect(rankText({ rank: 2, prime: true })).toBe('2′');
  });

  it('状态跟上一级，最上面没选是隐藏；和上一级一样就不单独记', () => {
    let s = changeShelf({}, 'd4', 'open');
    expect(shelfState(s, 'd4/花缅/1,0')).toBe('open');
    s = changeShelf(s, 'd4/花缅', 'lock');
    expect(shelfState(s, 'd4/花缅/1,0')).toBe('lock');
    expect(changeShelf(s, 'd4/花缅', 'open')).toEqual({ d4: 'open' });
    expect(shelfState({}, 'd1')).toBe('hide');
  });

  it('给玩家的去掉隐藏的；隐藏的开局下面放了一个四，开局照样列出来', () => {
    const shelf = buildShelf(kb, { 'd4/花缅': 'open', 'd4/花缅/-2,1': 'hide' }, []);
    const shown = publicShelf(shelf);
    expect(shown.map((o) => o.title)).toEqual(['花月']);
    expect(shown[0]!.fours.map((f) => f.name)).toEqual(['花缅']);
    expect(shown[0]!.fours[0]!.points.some((p) => p.key === 'd4/花缅/-2,1')).toBe(false);
  });

  it('谱转了方向也能对上，裁谱用的状态按谱里的着法串记', () => {
    // 花月转 90 度：黑 1 h8，白 2 i8，黑 3 i7
    const turn = (p: Point): Point => ({ x: 14 - p.y, y: p.x });
    const base = buildShelf(kb, {}, []).find((o) => o.title === '花月')!;
    const f = base.fours[0]!;
    const tree = new KifuTree();
    let c = KIFU_ROOT;
    for (const p of [...base.stones, f.at, f.points[0]!.at].map(turn)) c = tree.addMove(c, p);
    tree.addMove(c, { x: 0, y: 0 });
    const hy = buildShelf(kb, { d4: 'open', [f.key]: 'lock' }, [{ id: 'o-hy', tree }]).find((o) => o.title === '花月')!;
    expect(hy.id).toBe('o-hy');
    expect(hy.stones[1]).toEqual(turn(base.stones[1]!));
    const four = hy.fours.find((x) => x.key === f.key)!;
    expect(four.move).toBe(tree.moveKey(tree.parent(c)));
    expect(four.points[0]).toMatchObject({ more: true, state: 'lock' });
    expect(shelfBranches(hy)).toEqual({ '': 'open', [four.move!]: 'lock' });
  });

  it('后台排过的开局在前，没排过的按原来的顺序跟在后面', () => {
    const shelf = buildShelf(kb, {}, []);
    const hy = shelf.find((o) => o.title === '花月')!;
    const py = shelf.find((o) => o.title === '浦月')!;
    const sorted = sortShelf(shelf, [py.key, hy.key, 'd99']);
    expect(sorted.slice(0, 2).map((o) => o.title)).toEqual(['浦月', '花月']);
    expect(sorted.slice(2).map((o) => o.key)).toEqual(shelf.filter((o) => o !== hy && o !== py).map((o) => o.key));
  });

  it('谱里有、知识库里没有的四和打点也列上，标 extra；转了方向键也一样', () => {
    const base = buildShelf(kb, {}, []).find((o) => o.title === '花月')!;
    const f = base.fours[0]!;
    const taken = [...base.stones, ...base.fours.map((x) => x.at)];
    const free = (p: Point) => !taken.some((q) => q.x === p.x && q.y === p.y) && !f.points.some((q) => q.at.x === p.x && q.at.y === p.y);
    const w4x = [{ x: 5, y: 5 }, { x: 9, y: 9 }, { x: 5, y: 9 }].find(free)!;
    const b5x = [{ x: 4, y: 4 }, { x: 10, y: 10 }, { x: 4, y: 10 }].find((p) => free(p) && (p.x !== w4x.x || p.y !== w4x.y))!;
    const make = (turn: (p: Point) => Point) => {
      const tree = new KifuTree();
      const line = (ps: Point[]) => {
        let c = KIFU_ROOT;
        for (const p of ps.map(turn)) c = tree.moveAt(c, p) >= 0 ? tree.moveAt(c, p) : tree.addMove(c, p);
        return c;
      };
      line([...base.stones, f.at, f.points[0]!.at]);
      tree.setBoardText(line([...base.stones, f.at, b5x]), '负');
      line([...base.stones, w4x, b5x]);
      return buildShelf(kb, {}, [{ id: 'o-hy', tree }]).find((o) => o.title === '花月')!;
    };
    const flat = make((p) => p);
    const extra = flat.fours.find((x) => x.extra)!;
    expect(flat.fours.filter((x) => x.extra)).toHaveLength(1);
    expect(extra.at).toEqual(w4x);
    expect(extra.points).toMatchObject([{ rank: 0, extra: true, verdict: 'unknown' }]);
    const more = flat.fours[0]!.points.find((x) => x.extra)!;
    expect(more).toMatchObject({ rank: 0, verdict: 'lose', at: b5x });
    const turned = make((p) => ({ x: 14 - p.y, y: p.x }));
    expect(turned.fours.map((x) => x.key)).toEqual(flat.fours.map((x) => x.key));
    expect(turned.fours[0]!.points.map((x) => x.key)).toEqual(flat.fours[0]!.points.map((x) => x.key));
  });
});
