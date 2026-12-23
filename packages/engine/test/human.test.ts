import { describe, expect, it } from 'vitest';
import { DEFAULT_HUMAN_PROFILE as P, positionFromMoves, type Point } from '@renju/core';
import { decideHuman, humanThinkMs, pickHumanMove, type Candidate } from '../src/browser.ts';

const pt = (x: number, y: number): Point => ({ x, y });
const cand = (x: number, y: number, winrate: number, mate?: number): Candidate => ({ move: pt(x, y), winrate, eval: 0, mate, pv: [pt(x, y)], depth: 5 });
/** 可重复的随机数 */
function seeded(seed = 1) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}
const pos = positionFromMoves('renju', [pt(7, 7), pt(8, 6), pt(8, 8)]);

describe('拟人机器人选点', () => {
  it('差不多好的点会换着下，亏太多的和必败的不走', () => {
    const random = seeded();
    const cs = [cand(6, 6, 0.55), cand(9, 9, 0.53), cand(9, 7, 0.3), cand(6, 8, 0.5, -8)];
    const got = new Set(Array.from({ length: 300 }, () => pickHumanMove(pos, cs, P, random)!.move).map((m) => `${m.x},${m.y}`));
    expect([...got].sort()).toEqual(['6,6', '9,9']);
  });

  it('随意程度是 0 时只走最好的点；看到必胜就走必胜', () => {
    const random = seeded();
    for (let i = 0; i < 50; i++) {
      expect(pickHumanMove(pos, [cand(6, 6, 0.55), cand(9, 9, 0.549)], { ...P, looseness: 0 }, random)!.move).toEqual(pt(6, 6));
      expect(pickHumanMove(pos, [cand(9, 9, 1, 5), cand(6, 6, 0.99)], P, random)!.move).toEqual(pt(9, 9));
    }
  });

  it('都会输时走引擎认为最顽强的', () => {
    expect(pickHumanMove(pos, [cand(9, 9, 0, -12), cand(6, 6, 0, -4)], P)!.move).toEqual(pt(9, 9));
  });

  it('对方冲四只有一个挡点：不问引擎直接挡，而且很显然', async () => {
    const moves = [pt(7, 7), pt(6, 7), pt(8, 7), pt(0, 0), pt(9, 7), pt(14, 14), pt(10, 7)];
    const d = await decideHuman({ rule: 'freestyle', moves, profile: P }, async () => Promise.reject(new Error('不该问引擎')));
    expect(d).toEqual({ move: pt(11, 7), ease: 1 });
  });

  it('计算量、时间按性格和棋钟交给引擎；引擎给的不合法点不用', async () => {
    let asked: unknown;
    const d = await decideHuman({ rule: 'freestyle', moves: [pt(7, 7), pt(8, 8), pt(6, 7)], profile: P, maxMs: 1500 }, async (_r, _m, o) => {
      asked = o;
      return [cand(7, 7, 0.9), cand(5, 7, 0.5)];
    });
    expect(asked).toEqual({ nodes: P.nodes, maxMs: 1500, nbest: P.nbest });
    expect(d!.move).toEqual(pt(5, 7));
  });

  it('没有引擎、或引擎不会的规则也走得出来', async () => {
    expect(await decideHuman({ rule: 'renju', moves: [pt(7, 7)], profile: P }, null)).not.toBeNull();
    expect(await decideHuman({ rule: 'reverse', moves: [pt(7, 7)], profile: P }, async () => Promise.reject(new Error('不该问引擎')))).not.toBeNull();
  });
});

describe('拟人机器人思考时间', () => {
  const many = (ease: number, limit?: number) => {
    const random = seeded(7);
    return Array.from({ length: 2000 }, () => humanThinkMs(ease, P, limit, random));
  };
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

  it('显然的手快、难选的手慢，每次都不一样', () => {
    expect(mean(many(1))).toBeLessThan(2_200);
    expect(mean(many(0.2))).toBeGreaterThan(5_000);
    expect(new Set(many(0.5)).size).toBeGreaterThan(1500);
  });

  it('不超过性格里的最长时间，也不超过棋钟允许的', () => {
    expect(Math.max(...many(0))).toBe(P.paceMaxSeconds * 1000);
    expect(Math.max(...many(0.2, 3000))).toBe(3000);
  });
});
