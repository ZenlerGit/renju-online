import { describe, expect, it } from 'vitest';
import { positionFromMoves, type Point, type Position } from '@renju/core';
import { boardLines, localMove, parseCandidates, parseEval, rankMoves } from '../src/index.ts';

const P = (x: number, y: number): Point => ({ x, y });
const pos = (moves: Point[], rule: 'freestyle' | 'renju' = 'freestyle'): Position => positionFromMoves(rule, moves);

describe('协议解析', () => {
  it('局面按“轮到的一方 = 1”给出', () => {
    expect(boardLines(pos([P(7, 7), P(8, 8), P(6, 6)]))).toEqual(['7,7,2', '8,8,1', '6,6,2']);
  });
  it('必胜/必败分数', () => {
    expect(parseEval('+M5')).toEqual({ eval: 29995, mate: 5 });
    expect(parseEval('-M12')).toEqual({ eval: -29988, mate: -12 });
    expect(parseEval('-153')).toEqual({ eval: -153 });
  });
  it('同一候选以最后一层为准，去重', () => {
    const lines = ['INFO PV 0', 'INFO DEPTH 3', 'INFO EVAL 10', 'INFO WINRATE 0.5', 'INFO BESTLINE 7,7', 'INFO PV DONE',
      'INFO PV 0', 'INFO DEPTH 8', 'INFO EVAL 50', 'INFO WINRATE 0.6', 'INFO BESTLINE 7,8 7,9', 'INFO PV DONE',
      'INFO PV 1', 'INFO DEPTH 8', 'INFO EVAL 20', 'INFO WINRATE 0.55', 'INFO BESTLINE 7,8', 'INFO PV DONE', '7,8'];
    const c = parseCandidates(lines);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ move: P(7, 8), depth: 8, winrate: 0.6, pv: [P(7, 8), P(7, 9)] });
  });
});

describe('简易 AI（中等）', () => {
  const ai = { suggest: async (p: Position) => ({ move: localMove(p, 3)! }) };
  it('能成五就成五', async () => {
    // 黑 7,7 8,7 9,7 10,7；白在别处；轮到黑
    const p = pos([P(7, 7), P(0, 0), P(8, 7), P(0, 2), P(9, 7), P(0, 4), P(10, 7), P(14, 14)]);
    const r = await ai.suggest(p);
    expect([P(6, 7), P(11, 7)]).toContainEqual(r.move);
  });
  it('对方冲四必须挡', async () => {
    // 白 3,3 4,3 5,3 6,3（左边 2,3 被黑占），轮到黑
    const p = pos([P(2, 3), P(3, 3), P(10, 10), P(4, 3), P(12, 12), P(5, 3), P(13, 1), P(6, 3)]);
    expect((await ai.suggest(p)).move).toEqual(P(7, 3));
  });
  it('对方活三要挡', async () => {
    const p = pos([P(10, 10), P(5, 5), P(12, 1), P(6, 5), P(1, 12), P(7, 5)]);
    const m = (await ai.suggest(p)).move;
    expect([P(4, 5), P(8, 5), P(3, 5), P(9, 5)]).toContainEqual(m);
  });
  it('有禁手时黑棋不走禁手（三三）', () => {
    // 黑 7,7 8,7 / 7,8 7,9 → 6,7? 构造：横 7,7 8,7，竖 9,8 9,9，交点 9,7 为三三
    const p = pos([P(7, 7), P(0, 0), P(8, 7), P(0, 14), P(9, 8), P(14, 0), P(9, 9), P(14, 14)], 'renju');
    expect(rankMoves(p).some((m) => m.x === 9 && m.y === 7)).toBe(false);
    expect(rankMoves({ ...p, rule: 'freestyle' }).some((m) => m.x === 9 && m.y === 7)).toBe(true);
  });
  it('空棋盘下天元', async () => {
    expect((await ai.suggest(pos([]))).move).toEqual(P(7, 7));
  });
});
