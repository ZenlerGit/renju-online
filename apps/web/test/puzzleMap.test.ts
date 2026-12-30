import { describe, expect, it } from 'vitest';
import { chaptersOf, countSolved, floorName, resumeAt, shortMoves } from '../src/endgame/map/trail.ts';
import { vctFloors } from '../src/endgame/vct.ts';

const ids = (n: number, k = 'q') => Array.from({ length: n }, (_, i) => `${k}${i}`);

describe('残局地图', () => {
  it('20 题一章，每个题集各自从第 1 章数起，空题集没有章', () => {
    const list = chaptersOf([{ key: 'a', name: '甲', ids: ids(45, 'a') }, { key: 'n', name: '空', ids: [] }, { key: 'b', name: '乙', ids: ids(20, 'b') }]);
    expect(list.map((c) => [c.set.key, c.no, c.from, c.ids.length])).toEqual([['a', 1, 0, 20], ['a', 2, 20, 20], ['a', 3, 40, 5], ['b', 1, 0, 20]]);
  });
  it('停在上次那题；做对了往后找没做对的，后面都做对了从头找，全做对没有', () => {
    const q = ids(5);
    expect(resumeAt(q, new Set(), undefined)).toBe('q0');
    expect(resumeAt(q, new Set(['q0']), 'q3')).toBe('q3');
    expect(resumeAt(q, new Set(['q2', 'q3']), 'q2')).toBe('q4');
    expect(resumeAt(q, new Set(['q3', 'q4']), 'q3')).toBe('q0');
    expect(resumeAt(q, new Set(['q0']), '下架了的题')).toBe('q1');
    expect(resumeAt(q, new Set(q), 'q1')).toBeNull();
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
