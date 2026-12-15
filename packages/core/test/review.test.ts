import { describe, expect, it } from 'vitest';
import {
  createReview,
  isValidReview,
  reviewBack,
  reviewDepth,
  reviewEnd,
  reviewForward,
  reviewJump,
  reviewLeaves,
  reviewMoves,
  reviewPlay,
  reviewStart,
  REVIEW_MAX_NODES,
} from '../src/review.ts';

const P = (x: number, y: number) => ({ x, y });
const GAME = [P(7, 7), P(8, 8), P(7, 8), P(8, 7), P(7, 9)];

describe('复盘着法树', () => {
  it('从终局开始，前进后退与跳转', () => {
    let s = createReview('g1', GAME);
    expect(reviewDepth(s)).toBe(5);
    expect(reviewMoves(s)).toEqual(GAME);
    s = reviewBack(s, 2);
    expect(reviewMoves(s)).toEqual(GAME.slice(0, 3));
    s = reviewStart(s);
    expect(reviewDepth(s)).toBe(0);
    expect(reviewBack(s)).toBe(s);
    s = reviewForward(s);
    expect(reviewMoves(s)).toEqual([P(7, 7)]);
    s = reviewEnd(s);
    expect(reviewDepth(s)).toBe(5);
    expect(reviewForward(s)).toBe(s);
  });

  it('在任意一步后摆棋形成分支，可以在分支之间切换', () => {
    let s = reviewBack(createReview('g1', GAME), 3); // 第 2 手之后
    s = reviewPlay(s, P(6, 6))!;
    s = reviewPlay(s, P(5, 5))!;
    expect(reviewMoves(s)).toEqual([P(7, 7), P(8, 8), P(6, 6), P(5, 5)]);
    const branchLeaf = s.cursor;
    expect(reviewLeaves(s)).toHaveLength(2);

    // 回到分叉点，前进时沿最近走过的分支
    s = reviewBack(s, 2);
    expect(reviewMoves(reviewForward(s, 9))).toEqual([P(7, 7), P(8, 8), P(6, 6), P(5, 5)]);
    // 跳到主线末端，再前进就走主线
    s = reviewJump(s, reviewLeaves(s)[0]!);
    expect(reviewMoves(s)).toEqual(GAME);
    s = reviewEnd(reviewStart(s));
    expect(reviewMoves(s)).toEqual(GAME);
    s = reviewJump(s, branchLeaf);
    expect(reviewDepth(s)).toBe(4);

    // 摆一手已有的着法就走进已有分支，不重复建
    const before = s.nodes.length;
    s = reviewPlay(reviewBack(s, 2), P(6, 6))!;
    expect(s.nodes.length).toBe(before);
  });

  it('不能摆在已有子的位置或出界；不改动原来的树', () => {
    const s = createReview(null, GAME);
    expect(reviewPlay(s, P(7, 7))).toBeNull();
    expect(reviewPlay(s, P(15, 0))).toBeNull();
    const t = reviewPlay(s, P(0, 0))!;
    expect(t.nodes.length).toBe(s.nodes.length + 1);
    expect(s.nodes[5]!.children).toEqual([]);
  });

  it('节点数有上限；结构校验', () => {
    let s = createReview(null, []);
    expect(isValidReview(s)).toBe(true);
    for (let i = 0; i < REVIEW_MAX_NODES + 5; i++) {
      const p = P(i % 15, Math.floor(i / 15) % 15);
      const next = reviewPlay(s, p) ?? reviewPlay(reviewStart(s), p);
      if (!next) break;
      s = next;
    }
    expect(s.nodes.length).toBeLessThanOrEqual(REVIEW_MAX_NODES);
    expect(isValidReview({ nodes: [], cursor: 0 })).toBe(false);
    expect(isValidReview({ gameId: null, nodes: [{ id: 0, parent: null, move: null, children: [], next: null }], cursor: 3 })).toBe(false);
  });
});

describe('实战与变化', () => {
  const game = [
    { x: 7, y: 7 },
    { x: 8, y: 8 },
    { x: 9, y: 9 },
    { x: 6, y: 6 },
  ];
  it('退到第 2 手改下，进入变化；回到实战后前进沿实战走', async () => {
    const { reviewIsMain, reviewBranchPoint, reviewToMain } = await import('../src/review.ts');
    let s = createReview('g1', game);
    expect(reviewIsMain(s)).toBe(true);
    s = reviewBack(s, 2); // 第 2 手
    s = reviewPlay(s, { x: 1, y: 1 })!;
    s = reviewPlay(s, { x: 2, y: 2 })!;
    expect(reviewIsMain(s)).toBe(false);
    expect(reviewDepth(s, reviewBranchPoint(s))).toBe(2);
    // 变化里前进后退沿变化
    s = reviewBack(s);
    s = reviewForward(s);
    expect(reviewMoves(s).at(-1)).toEqual({ x: 2, y: 2 });
    // 回到实战：回到岔出去的第 2 手，之后前进是实战第 3、4 手
    s = reviewToMain(s);
    expect(reviewDepth(s)).toBe(2);
    expect(reviewIsMain(s)).toBe(true);
    s = reviewForward(s);
    expect(reviewMoves(s)).toEqual(game.slice(0, 3));
    s = reviewEnd(s);
    expect(reviewMoves(s)).toEqual(game);
    // 变化还在
    expect(reviewLeaves(s)).toHaveLength(2);
  });
});
