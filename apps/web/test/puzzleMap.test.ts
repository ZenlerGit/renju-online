import { describe, expect, it } from 'vitest';
import { chaptersOf, countSolved, floorName, mustDoFirst, nextUp, shortMoves } from '../src/endgame/map/trail.ts';
import { vctFloors } from '../src/endgame/vct.ts';

const ids = (n: number, k = 'q') => Array.from({ length: n }, (_, i) => `${k}${i}`);

describe('残局地图', () => {
  it('20 题一章，每个题集各自从第 1 章数起，空题集没有章', () => {
    const list = chaptersOf([{ key: 'a', name: '甲', ids: ids(45, 'a') }, { key: 'n', name: '空', ids: [] }, { key: 'b', name: '乙', ids: ids(20, 'b') }]);
    expect(list.map((c) => [c.set.key, c.no, c.from, c.ids.length])).toEqual([['a', 1, 0, 20], ['a', 2, 20, 20], ['a', 3, 40, 5], ['b', 1, 0, 20]]);
  });
  it('按顺序做：做对过的随时能打开，没做对的只能打开第一道', () => {
    const q = ids(5);
    const open = (...solved: string[]) => q.map((_, i) => mustDoFirst(q, new Set(solved), i));
    expect(open()).toEqual([null, 1, 1, 1, 1]);
    expect(open('q0', 'q1')).toEqual([null, null, null, 3, 3]);
    expect(open('q0', 'q3')).toEqual([null, null, 2, null, 2]);
    expect(open(...q)).toEqual([null, null, null, null, null]);
    expect([nextUp(q, new Set(['q0'])), nextUp(q, new Set(q))]).toEqual([1, -1]);
    expect(countSolved(q, new Set(['q1', 'q9']))).toBe(1);
  });
  it('层号大写、手数从等级说明里取', () => {
    expect([1, 10, 12, 20, 21].map(floorName)).toEqual(['壹', '拾', '拾贰', '贰拾', '贰拾壹']);
    expect(['连五 3 手 · 抓禁 1 手', '25手以上合集', '入门'].map(shortMoves)).toEqual(['3 手', '25 手+', '']);
  });
  it('VCT 一个分类一层，超难题在最上面', () => {
    const s = (name: string, group: string) => ({ key: name, name, group, count: 1 });
    expect(vctFloors([s('a', '三手胜'), s('b', '超难题'), s('c', '综合'), s('d', '三手胜')]).map((f) => [f.name, f.sets.length])).toEqual([['三手胜', 2], ['综合', 1], ['超难题', 1]]);
  });
});
