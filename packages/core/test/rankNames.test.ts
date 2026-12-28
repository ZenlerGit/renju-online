import { describe, expect, it } from 'vitest';
import { DEFAULT_RANK_NAMES, LADDERS, normalizeRankNames, normalizeSiteConfig, RANK_NAME_MAX, RANK_SETS, rankNames, type Ladder, type RankSetId } from '../src/index.ts';

const ALL = Object.keys(LADDERS) as Ladder[];

describe('段位名字', () => {
  it('每套都起全、不重名，段位个数是 19、10、6', () => {
    for (const id of Object.keys(RANK_SETS) as RankSetId[]) {
      for (const ladder of ALL) {
        const names = RANK_SETS[id][ladder];
        expect(names).toHaveLength(LADDERS[ladder].steps.length);
        expect(new Set(names).size).toBe(names.length);
        expect(names.every((n) => n && [...n].length <= RANK_NAME_MAX)).toBe(true);
      }
      expect(ALL.map((l) => rankNames(l, { set: id, custom: {} }).length)).toEqual([19, 10, 6]);
    }
  });
  it('大段名加数字，数字越大越强；只有一小段的不加', () => {
    expect(rankNames('grade', { set: 'metal', custom: {} }).slice(0, 4)).toEqual(['青铜 1段', '青铜 2段', '青铜 3段', '白银 1段']);
    expect(rankNames('grade', { set: 'metal', custom: {} }).at(-1)).toBe('王者');
    expect(rankNames('level', { set: 'xiuxian', custom: {} }).slice(-2)).toEqual(['化神 1层', '化神 2层']);
    expect(rankNames('tier', { set: 'off', custom: {} })).toEqual([]);
  });
  it('改过的大段名只在那一套、那种段位生效，空的用回原来的', () => {
    const c = normalizeRankNames({ set: 'metal', custom: { metal: { level: [' 黑铁 ', '  ', '黄金'], tier: ['', '一二三四五六七'] }, 别的: {} } });
    expect(c).toEqual({ set: 'metal', custom: { metal: { level: ['黑铁', '', '', '', ''], tier: ['', '一二三四五六', '', '', '', ''] } } });
    expect(rankNames('level', c).slice(0, 3)).toEqual(['黑铁 1段', '黑铁 2段', '白银 1段']);
    expect(rankNames('grade', c)[0]).toBe('青铜 1段');
  });
  it('没存过、存坏了用默认', () => {
    expect(normalizeSiteConfig({}).rankNames).toEqual(DEFAULT_RANK_NAMES);
    expect(normalizeRankNames({ set: 'toString', custom: { metal: 3 } })).toEqual(DEFAULT_RANK_NAMES);
  });
});
