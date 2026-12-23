import { positionFromMoves, type BotJob, type Point } from '@renju/core';
import { decideHuman, localMove, type HumanAnalyze } from '@renju/engine/browser';
import { engineCandidates, engineUsable, urgentJob } from './analyze.ts';

/**
 * 替房间里的机器人（或托管）算一步：服务器派来的活在这台设备上算，算好交回去。
 * 入门、简单、中等用简易算法；困难、大师用 Rapfi，按计算量（节点数）算，到了最长时间就用当前最好的。
 * 拟人（job.human）的选点在 packages/engine/src/human.ts，这里只把本机的 Rapfi 交给它。
 * 这台设备跑不了 Rapfi（不支持 WebAssembly SIMD）时退回简易算法的“中等”。
 */

/** 困难：在前 3 个候选里、和最佳点胜率差 5% 以内的随机挑一个；大师：只走最佳点 */
const PICK = { 4: { nbest: 3, tolerance: 0.05 }, 5: { nbest: 1, tolerance: 0 } } as const;

export interface BotAnswer {
  move: Point;
  /** 机器人一方的胜率（Rapfi 才有） */
  winrate?: number;
  /** 这台设备每秒算多少步（Rapfi 才有） */
  speed?: number;
  /** 这手有多显然（拟人才有） */
  ease?: number;
}

/** 把这台设备上的 Rapfi 交给拟人模块用；算之前先让整盘分析停一下 */
export function deviceAnalyze(tag: string, signal?: AbortSignal): HumanAnalyze {
  return (rule, moves, o) => urgentJob(() => engineCandidates(rule, moves, { nodes: o.nodes, maxSeconds: o.maxMs / 1000, nbest: o.nbest, tag, signal, source: 'room' }));
}

export async function computeBotMove(job: BotJob): Promise<BotAnswer | null> {
  const pos = positionFromMoves(job.rule, job.moves);
  const simple = (level: 1 | 2 | 3) => {
    const move = localMove(pos, level);
    return move ? { move } : null;
  };
  if (job.human) {
    return decideHuman({ rule: job.rule, moves: job.moves, profile: job.human, maxMs: job.maxMs }, engineUsable(job.rule) ? deviceAnalyze('拟人机器人') : null);
  }
  if (job.level <= 3) return simple(job.level as 1 | 2 | 3);
  if (!engineUsable(job.rule)) return simple(3);
  const pick = PICK[job.level as 4 | 5];
  const started = Date.now();
  // 整盘分析在算时先让给机器人：它只在两个局面之间停下，最多多等一个局面
  const cands = await urgentJob(() => engineCandidates(job.rule, job.moves, { nodes: job.nodes, maxSeconds: job.maxMs / 1000, nbest: pick.nbest, tag: job.level === 5 ? '房间·大师' : '房间·困难', source: 'room' }));
  const best = cands[0];
  if (!best) return simple(3);
  const seconds = Math.max(0.05, (Date.now() - started) / 1000);
  // 有必胜就走必胜，对方要赢就走最佳防守，不送
  const pool = cands.filter((c) => c.mate === undefined || c.mate > 0).filter((c) => best.winrate - c.winrate <= pick.tolerance);
  const choice = best.mate !== undefined || pool.length === 0 ? best : pool[Math.floor(Math.random() * pool.length)]!;
  return { move: choice.move, winrate: choice.winrate, speed: Math.round(job.nodes / seconds) };
}
