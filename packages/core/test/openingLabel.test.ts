import { describe, expect, it } from 'vitest';
import { matchOpeningLabel, STANDARD_OPENING_LABELS, type OpeningLabel } from '../src/index.ts';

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
  it('标准开局要求黑 1 在天元；白 2 不贴着不算', () => {
    expect(matchOpeningLabel(mv([[3, 3], [3, 4], [4, 4]]), STANDARD_OPENING_LABELS)).toBeNull();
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
    // 平移到别处：默认不算，打开「任意位置」后算
    const moved = mv([[3, 3], [3, 4], [4, 4], [2, 2], [5, 5]]);
    expect(matchOpeningLabel(moved, labels)).toBeNull();
    expect(matchOpeningLabel(moved, [{ ...custom, anywhere: true }])?.name).toBe('妖刀');
  });
});
