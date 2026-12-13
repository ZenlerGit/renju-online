import { describe, expect, it } from 'vitest';
import {
  applyOpening,
  createOpening,
  hasSymmetricPair,
  inCenterSquare,
  openingDone,
  openingStep,
  OpeningError,
  type OpeningAction,
  type OpeningState,
} from '../src/opening.ts';
import type { TeamId } from '../src/config.ts';

const P = (x: number, y: number) => ({ x, y });
/** 26 种开局之一：天元、直接相邻、再一手 */
const THREE = [P(7, 7), P(7, 6), P(8, 5)];

function run(s: OpeningState, steps: [TeamId, OpeningAction][]): OpeningState {
  for (const [team, a] of steps) s = applyOpening(s, team, a);
  return s;
}
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof OpeningError ? e.code : String(e);
  }
  return null;
};

describe('开局规则', () => {
  it('无开局规则直接结束', () => {
    expect(openingDone(createOpening('none', 0))).toBe(true);
  });

  it('一手交换：先手方摆三颗，对方选颜色', () => {
    let s = createOpening('swap1', 0);
    expect(openingStep(s)).toMatchObject({ kind: 'place', team: 0, count: 3 });
    // 不在中心也可以
    s = applyOpening(s, 0, { type: 'place', points: [P(0, 0), P(1, 1), P(2, 2)] });
    expect(openingStep(s)).toEqual({ kind: 'color', team: 1 });
    expect(code(() => applyOpening(s, 0, { type: 'color', stone: 'black' }))).toBe('opening-wrong-step');
    s = applyOpening(s, 1, { type: 'color', stone: 'black' });
    expect(openingDone(s)).toBe(true);
    expect(s.blackTeam).toBe(1);
    expect(s.moves).toHaveLength(3);
  });

  it('Swap2 三个选项', () => {
    const base = applyOpening(createOpening('swap2', 1), 1, { type: 'place', points: THREE });
    expect(openingStep(base)).toEqual({ kind: 'swap2', team: 0 });

    const black = applyOpening(base, 0, { type: 'swap2', choice: 'black' });
    expect(openingDone(black) && black.blackTeam).toBe(0);

    const white = applyOpening(base, 0, { type: 'swap2', choice: 'white', points: [P(9, 9)] });
    expect(openingDone(white)).toBe(true);
    expect(white.blackTeam).toBe(1);
    expect(white.moves).toHaveLength(4);

    let more = applyOpening(base, 0, { type: 'swap2', choice: 'more', points: [P(9, 9), P(10, 10)] });
    expect(openingStep(more)).toEqual({ kind: 'color', team: 1 });
    more = applyOpening(more, 1, { type: 'color', stone: 'white' });
    expect(openingDone(more)).toBe(true);
    expect(more.blackTeam).toBe(0);
    expect(more.moves).toHaveLength(5);
    expect(code(() => applyOpening(base, 0, { type: 'swap2', choice: 'more', points: [P(9, 9)] }))).toBe('opening-wrong-step');
    expect(code(() => applyOpening(base, 0, { type: 'swap2', choice: 'white', points: [P(7, 7)] }))).toBe('opening-bad-move');
  });

  it('RIF：26 种开局位置限制、交换、第 4 手、两个不对称打点、选点', () => {
    let s = createOpening('rif', 0);
    expect(code(() => applyOpening(s, 0, { type: 'place', points: [P(7, 7), P(7, 6), P(10, 10)] }))).toBe('opening-bad-area');
    expect(code(() => applyOpening(s, 0, { type: 'place', points: [P(6, 6), P(7, 6), P(8, 5)] }))).toBe('opening-bad-area');
    s = run(s, [
      [0, { type: 'place', points: THREE }],
      [1, { type: 'color', stone: 'black' }],
    ]);
    // 交换后甲队执白，下第 4 手
    expect(openingStep(s)).toMatchObject({ kind: 'place', team: 0, count: 1 });
    s = applyOpening(s, 0, { type: 'place', points: [P(3, 3)] });
    expect(openingStep(s)).toEqual({ kind: 'offer', team: 1, counts: [2] });
    expect(code(() => applyOpening(s, 1, { type: 'offer', points: [P(9, 9)] }))).toBe('opening-bad-count');
    s = applyOpening(s, 1, { type: 'offer', points: [P(9, 9), P(5, 9)] });
    expect(openingStep(s)).toMatchObject({ kind: 'pick', team: 0 });
    expect(code(() => applyOpening(s, 0, { type: 'pick', point: P(1, 1) }))).toBe('opening-bad-move');
    s = applyOpening(s, 0, { type: 'pick', point: P(5, 9) });
    expect(openingDone(s)).toBe(true);
    expect(s.moves).toEqual([...THREE, P(3, 3), P(5, 9)]);
  });

  it('山口：摆开局时声明打点数，打点数为 1 时直接定下第 5 手', () => {
    let s = createOpening('yamaguchi', 0);
    expect(code(() => applyOpening(s, 0, { type: 'place', points: THREE }))).toBe('opening-bad-count');
    s = run(s, [
      [0, { type: 'place', points: THREE, count: 3 }],
      [1, { type: 'color', stone: 'white' }],
      [1, { type: 'place', points: [P(8, 8)] }],
    ]);
    expect(openingStep(s)).toEqual({ kind: 'offer', team: 0, counts: [3] });
    s = applyOpening(s, 0, { type: 'offer', points: [P(2, 2), P(3, 12), P(12, 3)] });
    s = applyOpening(s, 1, { type: 'pick', point: P(12, 3) });
    expect(openingDone(s)).toBe(true);

    const one = run(createOpening('yamaguchi', 0), [
      [0, { type: 'place', points: THREE, count: 1 }],
      [1, { type: 'color', stone: 'white' }],
      [1, { type: 'place', points: [P(8, 8)] }],
      [0, { type: 'offer', points: [P(2, 2)] }],
    ]);
    expect(openingDone(one)).toBe(true);
    expect(one.moves).toHaveLength(5);
  });

  it('索索夫 8：第 4 手时声明 1～8 个打点，之后对方还可以交换', () => {
    let s = run(createOpening('soosorv8', 0), [
      [0, { type: 'place', points: THREE }],
      [1, { type: 'color', stone: 'white' }],
    ]);
    expect(openingStep(s)).toMatchObject({ kind: 'place', team: 1, needCount: [1, 8] });
    expect(code(() => applyOpening(s, 1, { type: 'place', points: [P(8, 8)], count: 9 }))).toBe('opening-bad-count');
    s = applyOpening(s, 1, { type: 'place', points: [P(8, 8)], count: 2 });
    // 第二次交换由黑方（甲队）决定
    expect(openingStep(s)).toEqual({ kind: 'color', team: 0 });
    s = applyOpening(s, 0, { type: 'color', stone: 'white' });
    expect(s.blackTeam).toBe(1);
    expect(openingStep(s)).toEqual({ kind: 'offer', team: 1, counts: [2] });
    s = applyOpening(s, 1, { type: 'offer', points: [P(1, 1), P(13, 2)] });
    s = applyOpening(s, 0, { type: 'pick', point: P(1, 1) });
    expect(openingDone(s)).toBe(true);
  });

  it('塔拉山口 10：前四手区域逐步放大、每手后可交换；第 5 手二选一', () => {
    let s = createOpening('taraguchi10', 0);
    expect(code(() => applyOpening(s, 0, { type: 'place', points: [P(7, 6)] }))).toBe('opening-bad-area');
    s = run(s, [
      [0, { type: 'place', points: [P(7, 7)] }],
      [1, { type: 'color', stone: 'black' }], // 乙队换成黑
    ]);
    // 乙队执黑，甲队执白下第 2 手（中心 3×3）
    expect(openingStep(s)).toMatchObject({ kind: 'place', team: 0, area: [3] });
    expect(code(() => applyOpening(s, 0, { type: 'place', points: [P(9, 9)] }))).toBe('opening-bad-area');
    s = run(s, [
      [0, { type: 'place', points: [P(8, 8)] }],
      [1, { type: 'color', stone: 'black' }],
      [1, { type: 'place', points: [P(9, 7)] }],
      [0, { type: 'color', stone: 'white' }],
      [0, { type: 'place', points: [P(10, 10)] }],
      [1, { type: 'color', stone: 'black' }],
    ]);
    expect(openingStep(s)).toEqual({ kind: 'offer', team: 1, counts: [1, 10], singleArea: 9 });

    // 选项一：在 9×9 内下一手，之后对方可交换
    expect(code(() => applyOpening(s, 1, { type: 'offer', points: [P(0, 0)] }))).toBe('opening-bad-area');
    const single = applyOpening(s, 1, { type: 'offer', points: [P(11, 7)] });
    expect(openingStep(single)).toEqual({ kind: 'color', team: 0 });
    expect(openingDone(applyOpening(single, 0, { type: 'color', stone: 'black' }))).toBe(true);

    // 选项二：10 个打点
    const ten = [P(0, 0), P(0, 2), P(0, 4), P(0, 6), P(0, 8), P(0, 10), P(0, 12), P(0, 14), P(2, 14), P(4, 14)];
    const multi = applyOpening(s, 1, { type: 'offer', points: ten });
    expect(openingStep(multi)).toMatchObject({ kind: 'pick', team: 0 });
    expect(code(() => applyOpening(s, 1, { type: 'offer', points: ten.slice(0, 5) }))).toBe('opening-bad-count');
  });

  it('打点不能互相对称', () => {
    // 天元 + 正上方 + 正下方的白…… 这里取关于竖直中线对称的局面
    const moves = [P(7, 7), P(7, 6), P(7, 9)];
    expect(hasSymmetricPair(moves, [P(5, 5), P(9, 5)])).toBe(true);
    expect(hasSymmetricPair(moves, [P(5, 5), P(9, 6)])).toBe(false);
    // 不对称的局面里，看似镜像的点不算对称
    expect(hasSymmetricPair([P(7, 7), P(7, 6), P(8, 5)], [P(5, 5), P(9, 5)])).toBe(false);

    const s = run(createOpening('rif', 0), [
      [0, { type: 'place', points: [P(7, 7), P(7, 6), P(7, 5)] }],
      [1, { type: 'color', stone: 'white' }],
      [1, { type: 'place', points: [P(7, 9)] }],
    ]);
    expect(code(() => applyOpening(s, 0, { type: 'offer', points: [P(5, 5), P(9, 5)] }))).toBe('opening-symmetric');
  });

  it('不能落在已有子的位置，不能越过别人的步骤', () => {
    const s = createOpening('swap1', 0);
    expect(code(() => applyOpening(s, 0, { type: 'place', points: [P(7, 7), P(7, 7), P(1, 1)] }))).toBe('opening-bad-move');
    expect(code(() => applyOpening(s, 1, { type: 'place', points: THREE }))).toBe('opening-wrong-step');
    expect(code(() => applyOpening(s, 0, { type: 'color', stone: 'black' }))).toBe('opening-wrong-step');
    expect(inCenterSquare(P(11, 11), 9)).toBe(true);
    expect(inCenterSquare(P(12, 7), 9)).toBe(false);
  });
});

describe('机器人开局', () => {
  it('每种开局规则都能自动走完', async () => {
    const { autoOpeningAction } = await import('../src/opening.ts');
    for (const id of ['swap1', 'swap2', 'rif', 'yamaguchi', 'taraguchi10', 'soosorv8'] as const) {
      for (let seed = 0; seed < 5; seed++) {
        let s = createOpening(id, (seed % 2) as TeamId);
        let r = seed + 1;
        const rand = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
        for (let i = 0; i < 20 && !openingDone(s); i++) s = applyOpening(s, openingStep(s)!.team, autoOpeningAction(s, rand)!);
        expect(openingDone(s), id).toBe(true);
        expect(s.moves.length).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
