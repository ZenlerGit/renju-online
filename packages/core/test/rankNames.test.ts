import { describe, expect, it } from 'vitest';
import { DEFAULT_RANK_NAMES, LADDERS, normalizeRankNames, normalizeSiteConfig, RANK_NAME_MAX, RANK_SETS, rankNames, type Ladder } from '../src/index.ts';

const ALL = Object.keys(LADDERS) as Ladder[];

describe('段位名字', () => {
  it('每套都起全、同一套里不重名，段位的写法也不重复', () => {
    for (const s of Object.values(RANK_SETS)) {
      for (const ladder of ALL) {
        expect(s[ladder]).toHaveLength(LADDERS[ladder].ranks.length);
        expect(new Set(s[ladder]).size).toBe(s[ladder].length);
        expect(s[ladder].every((n) => n && [...n].length <= RANK_NAME_MAX)).toBe(true);
      }
    }
    const ranks = ALL.flatMap((l) => [...LADDERS[l].ranks]);
    expect(new Set(ranks).size).toBe(ranks.length);
  });
  it('按段位从低到高给名字；不用名字时是空的', () => {
    expect(rankNames('tier', DEFAULT_RANK_NAMES)).toEqual(['活二', '活三', '冲四', '活四', '四三', '五连']);
    expect(rankNames('grade', { set: 'off', custom: {} })).toEqual([]);
  });
  it('改过的名字只在那一套、那个段位生效，空的用回原来的', () => {
    const c = normalizeRankNames({ set: 'opening', custom: { opening: { 九段: ' 满月 ', 八段: '  ', 七段: '寒星', 十段: '没有' }, poem: { 六阶: '一二三四五六七' }, 别的: {} } });
    expect(c).toEqual({ set: 'opening', custom: { opening: { 九段: '满月' }, poem: { 六阶: '一二三四五六' } } });
    expect(rankNames('grade', c).slice(-2)).toEqual(['浦月', '满月']);
    expect(rankNames('level', c).at(-1)).toBe('花月');
    expect(rankNames('grade', { ...c, set: 'shape' }).at(-1)).toBe('五连');
  });
  it('没存过、存坏了用默认', () => {
    expect(normalizeSiteConfig({}).rankNames).toEqual(DEFAULT_RANK_NAMES);
    expect(normalizeRankNames({ set: 'toString', custom: 3 })).toEqual(DEFAULT_RANK_NAMES);
  });
});
