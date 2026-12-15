import { describe, expect, it } from 'vitest';
import { positionFromMoves, type Point } from '@renju/core';
import { localMove } from '../src/index.ts';

const P = (x: number, y: number): Point => ({ x, y });
// 固定的“随机数”序列，让测试可重复
const seq = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length]!;
};

describe('简易算法三档', () => {
  // 黑在第 0 行 0..3 连四（白子散在别处），轮到白
  const four = positionFromMoves('freestyle', [P(0, 0), P(10, 10), P(1, 0), P(10, 12), P(2, 0), P(12, 10), P(3, 0)]);

  it('简单、中等一定挡冲四', () => {
    for (const lv of [2, 3] as const) for (const r of [0, 0.5, 0.99]) expect(localMove(four, lv, () => r)).toEqual(P(4, 0));
  });

  it('入门有时看漏冲四', () => {
    // 第一个随机数决定“看没看见”：0.99 > 0.6 看漏
    expect(localMove(four, 1, seq(0.99, 0.99, 0.99))).not.toEqual(P(4, 0));
    expect(localMove(four, 1, seq(0.1))).toEqual(P(4, 0));
  });

  it('能赢就赢', () => {
    const win = positionFromMoves('freestyle', [P(7, 7), P(0, 14), P(8, 7), P(1, 14), P(9, 7), P(2, 14), P(10, 7), P(4, 12)]);
    for (const lv of [2, 3] as const) {
      const m = localMove(win, lv, () => 0.5)!;
      expect([6, 11]).toContain(m.x);
      expect(m.y).toBe(7);
    }
  });

  it('简单会挡活三变成的活四', () => {
    // 白 (5..7,7) 活三，轮到黑
    const three = positionFromMoves('freestyle', [P(0, 0), P(5, 7), P(14, 14), P(6, 7), P(0, 14), P(7, 7)]);
    const m = localMove(three, 2, () => 0.99)!;
    expect(m.y).toBe(7);
    expect([3, 4, 8, 9]).toContain(m.x);
  });

  it('连六：五个不算，要挡六', () => {
    // 黑在第 0 行 0..4 连五（不算赢），轮到白：要挡 (5,0)
    const five = positionFromMoves('six', [P(0, 0), P(10, 10), P(1, 0), P(10, 12), P(2, 0), P(12, 10), P(3, 0), P(12, 12), P(4, 0)]);
    for (const lv of [2, 3] as const) expect(localMove(five, lv, () => 0.5)).toEqual(P(5, 0));
  });

  it('反向五子棋：机器人只走强制着法', () => {
    // 黑 (7,7)(8,7)(9,7) 活三，轮到白：只能挡 (6,7) 或 (10,7)
    const three = positionFromMoves('reverse', [P(7, 7), P(0, 14), P(8, 7), P(0, 12), P(9, 7)]);
    for (const lv of [1, 2, 3] as const) for (const r of [0, 0.5, 0.99]) expect([P(6, 7), P(10, 7)]).toContainEqual(localMove(three, lv, () => r));
    // 黑已有冲四，轮到黑：必须连五（唯一的合法点）
    const four = positionFromMoves('reverse', [P(0, 0), P(10, 10), P(1, 0), P(10, 13), P(2, 0), P(13, 10), P(3, 0), P(13, 13)]);
    for (const lv of [1, 2, 3] as const) expect(localMove(four, lv, () => 0.5)).toEqual(P(4, 0));
  });
});
