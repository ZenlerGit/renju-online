import { getRule, positionFromMoves, type HumanProfile, type Point, type Position, type RuleId } from '@renju/core';
import { forcedBlock, legalMove } from './check.ts';
import { localMove } from './local.ts';
import { rankMoves } from './simple.ts';
import type { Candidate } from './types.ts';

/**
 * 拟人机器人：像中等水平的真人那样选点、那样有快有慢。
 *
 * 不碰房间、棋钟和具体引擎：引擎由调用方传进来（浏览器里是网页版 Rapfi，服务器上是原生 Rapfi），
 * 房间、匹配、跟谱练都用 decideHuman 拿一步棋，再用 humanThinkMs 问该等多久。
 *
 * - 选点参照 KataGo 拟人模式的 piKL：选中的机会 = 真人会想到这里的程度 × exp(-亏的胜率 / 随意程度)。
 *   五子棋没有真人棋谱训练的模型，「会想到」用棋形分和离上一手的远近估。
 * - 思考时间参照 KataGo 的 delayMove：平均时间和「这手有多显然」成反比，再按 Gamma(2) 随机。
 */

export interface HumanRequest {
  rule: RuleId;
  moves: readonly Point[];
  /** 不是黑白交替的局面，有它就不看 moves；banned 是不能下的点 */
  pos?: Position;
  banned?: readonly Point[];
  profile: HumanProfile;
  /** 棋钟允许引擎最多算多久 */
  maxMs?: number;
}

/** 让引擎给出前几个候选点（好的在前，胜率是轮到走棋的一方的） */
export type HumanAnalyze = (rule: RuleId, moves: readonly Point[] | Position, opts: { nodes: number; maxMs: number; nbest: number; banned?: readonly Point[] }) => Promise<Candidate[]>;

export interface HumanDecision {
  move: Point;
  winrate?: number;
  /** 这手有多显然，0–1：只有一个点可走是 1，几个点差不多就低 */
  ease: number;
}

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/** 真人第一眼会不会想到这些点，加起来是 1 */
function instinct(pos: Position, points: readonly Point[]): number[] {
  const ranked = rankMoves(pos);
  const last = pos.stones.at(-1);
  const w = points.map((p) => {
    const score = ranked.find((r) => same(r, p))?.score ?? 1;
    const far = last ? Math.max(Math.abs(p.x - last.x), Math.abs(p.y - last.y)) : 0;
    return Math.sqrt(Math.max(1, Math.min(score, 1e6))) * Math.exp(-far / 6);
  });
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / sum);
}

/** 从引擎的候选里像真人那样挑一个；没有候选返回 null */
export function pickHumanMove(pos: Position, candidates: readonly Candidate[], profile: HumanProfile, random: () => number = Math.random): HumanDecision | null {
  const best = candidates[0];
  if (!best) return null;
  // 看到必胜就走；怎么走都输时走引擎认为最顽强的
  const settled = best.mate !== undefined;
  const pool = settled ? [best] : candidates.filter((c) => (c.mate === undefined || c.mate > 0) && best.winrate - c.winrate <= profile.maxLoss);
  const seen = instinct(pos, candidates.map((c) => c.move));
  if (settled) return { move: best.move, winrate: best.winrate, ease: seen[0]! };
  const w = pool.map((c) => {
    const loss = Math.max(0, best.winrate - c.winrate);
    const value = profile.looseness > 0 ? Math.exp(-loss / profile.looseness) : c === best ? 1 : 0;
    return seen[candidates.indexOf(c)]! * value;
  });
  const sum = w.reduce((a, b) => a + b, 0);
  let r = random() * sum;
  let i = 0;
  while (i < w.length - 1 && r >= w[i]!) r -= w[i++]!;
  const c = pool[i]!;
  return { move: c.move, winrate: c.winrate, ease: w[i]! / sum };
}

/** 下一步棋。analyze 为 null（设备跑不了引擎、或规则引擎不会）时用简易算法的「中等」。没有空点返回 null */
export async function decideHuman(req: HumanRequest, analyze: HumanAnalyze | null, random: () => number = Math.random): Promise<HumanDecision | null> {
  const pos = req.pos ?? positionFromMoves(req.rule, req.moves);
  const { profile, banned = [] } = req;
  const free = (p: Point) => !banned.some((b) => same(b, p));
  if (getRule(req.rule).strongEngine) {
    const block = forcedBlock(pos);
    if (block?.kind === 'block' && free(block.move)) return { move: block.move, ease: 1 };
    if (analyze) {
      const maxMs = Math.min(profile.maxSeconds * 1000, req.maxMs ?? Infinity);
      const cands = await analyze(req.rule, req.pos ?? req.moves, { nodes: profile.nodes, maxMs, nbest: profile.nbest, ...(banned.length ? { banned } : {}) });
      const d = pickHumanMove(pos, cands.filter((c) => legalMove(pos, c.move) && free(c.move)), profile, random);
      if (d) return d;
    }
  }
  const move = localMove(pos, 3, random, banned);
  return move ? { move, ease: 0.5 } : null;
}

/** 从轮到自己起过多久落子（毫秒）；limitMs 是棋钟最多允许多久 */
export function humanThinkMs(ease: number, profile: HumanProfile, limitMs = Infinity, random: () => number = Math.random): number {
  const mean = (0.5 * profile.paceSeconds * 1000) / (Math.min(1, Math.max(0, ease)) + 0.1);
  // Gamma(2)：两个指数分布相加，多数偏快、偶尔长考
  const gamma = -Math.log(1 - random()) - Math.log(1 - random());
  return Math.round(Math.min((gamma * mean) / 2, profile.paceMaxSeconds * 1000, limitMs));
}
