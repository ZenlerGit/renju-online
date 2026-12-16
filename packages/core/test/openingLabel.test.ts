import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONFIG, matchOpeningLabel, normalizeSiteConfig, STANDARD_OPENING_LABELS, type OpeningLabel } from '../src/index.ts';

const mv = (pts: [number, number][]) => pts.map(([x, y], i) => ({ x, y, stone: i % 2 === 0 ? ('black' as const) : ('white' as const) }));

describe('开局名识别', () => {
  it('花月：天元、白 2 直指、黑 3 斜贴；旋转镜像也认', () => {
    expect(matchOpeningLabel(mv([[7, 7], [7, 8], [8, 8]]), STANDARD_OPENING_LABELS)?.name).toBe('花月');
    expect(matchOpeningLabel(mv([[7, 7], [6, 7], [6, 6]]), STANDARD_OPENING_LABELS)?.name).toBe('花月');
  });
  it('浦月：白 2 斜指', () => {
    // 已核对的表：白 2 在 (行+1, 列+1)，浦月黑 3 在 (行-1, 列+1)
    expect(matchOpeningLabel(mv([[7, 7], [8, 8], [8, 6]]), STANDARD_OPENING_LABELS)?.name).toBe('浦月');
  });
  it('标准开局默认平移也认；关掉总开关（去掉 anywhere）后要求黑 1 在天元；白 2 不贴着不算', () => {
    expect(matchOpeningLabel(mv([[3, 3], [3, 4], [4, 4]]), STANDARD_OPENING_LABELS)?.name).toBe('花月');
    expect(matchOpeningLabel(mv([[12, 2], [13, 3], [13, 1]]), STANDARD_OPENING_LABELS)?.name).toBe('浦月');
    const centerOnly = STANDARD_OPENING_LABELS.map(({ anywhere: _a, ...l }) => l);
    expect(matchOpeningLabel(mv([[3, 3], [3, 4], [4, 4]]), centerOnly)).toBeNull();
    expect(matchOpeningLabel(mv([[7, 7], [7, 8], [8, 8]]), centerOnly)?.name).toBe('花月');
    expect(matchOpeningLabel(mv([[7, 7], [7, 10], [8, 8]]), STANDARD_OPENING_LABELS)).toBeNull();
  });
  it('26 种名字各不相同，不会一个局面对上两种', () => {
    expect(new Set(STANDARD_OPENING_LABELS.map((l) => l.name)).size).toBe(26);
  });
  it('自定义 5 手开局优先于它前 3 手的标准开局；可设任意位置', () => {
    const custom: OpeningLabel = { id: 'c1', kind: 'custom', name: '妖刀', intro: '', enabled: true, pattern: [[0, 0, 'black'], [0, 1, 'white'], [1, 1, 'black'], [-1, -1, 'white'], [2, 2, 'black']] };
    const labels = [...STANDARD_OPENING_LABELS, custom];
    const game = mv([[7, 7], [7, 8], [8, 8], [6, 6], [9, 9]]);
    expect(matchOpeningLabel(game.slice(0, 3), labels)?.name).toBe('花月');
    expect(matchOpeningLabel(game, labels)?.name).toBe('妖刀');
    // 平移到别处：自定义开局默认不算（只认出前三手的标准开局），打开「任意位置」后算
    const moved = mv([[3, 3], [3, 4], [4, 4], [2, 2], [5, 5]]);
    expect(matchOpeningLabel(moved, labels)?.name).toBe('花月');
    expect(matchOpeningLabel(moved, [{ ...custom, anywhere: true }])?.name).toBe('妖刀');
  });
});

describe('妖刀和旧配置升级', () => {
  it('默认带四种妖刀，形状各不相同，都能认出来', () => {
    const labels = DEFAULT_SITE_CONFIG.openingLabels;
    expect(labels.filter((l) => l.id.startsWith('yaodao-'))).toHaveLength(4);
    // 直指妖刀之二：黑 1 天元，白 2 正上方，黑 3 往上三路偏一路；换个方向摆也认
    expect(matchOpeningLabel(mv([[7, 7], [7, 6], [8, 4]]), labels)?.id).toBe('yaodao-d2');
    expect(matchOpeningLabel(mv([[7, 7], [8, 7], [10, 8]]), labels)?.id).toBe('yaodao-d2');
    expect(matchOpeningLabel(mv([[7, 7], [8, 6], [7, 4]]), labels)?.id).toBe('yaodao-i2');
  });
  it('旧配置：占位介绍换成新介绍，改过的介绍不动；只补一次妖刀', () => {
    const old = STANDARD_OPENING_LABELS.map((l, i) => ({ ...l, intro: i === 0 ? '我自己写的' : `直指开局（${i + 1}）。黑方第一手为中心，白方第二手在相邻点。` }));
    const up = normalizeSiteConfig({ openingLabels: old });
    expect(up.openingLabels[0]!.intro).toBe('我自己写的');
    expect(up.openingLabels[3]!.intro).toContain('直指 4 号');
    expect(up.openingLabels.filter((l) => l.id.startsWith('yaodao-'))).toHaveLength(4);
    // 存过新版本（妖刀被删了）：不再补
    const deleted = normalizeSiteConfig({ openingLabels: old, openingLabelsVersion: 2 });
    expect(deleted.openingLabels.some((l) => l.id.startsWith('yaodao-'))).toBe(false);
  });
  it('旧配置（版本 3 以前）：标准开局补上平移也认；存过版本 3 且关掉的不再打开', () => {
    const old = STANDARD_OPENING_LABELS.map(({ anywhere: _a, ...l }) => l);
    expect(normalizeSiteConfig({ openingLabels: old, openingLabelsVersion: 2 }).openingLabels.filter((l) => l.kind === 'standard').every((l) => l.anywhere)).toBe(true);
    expect(normalizeSiteConfig({ openingLabels: old, openingLabelsVersion: 3 }).openingLabels.some((l) => l.anywhere)).toBe(false);
  });
});
