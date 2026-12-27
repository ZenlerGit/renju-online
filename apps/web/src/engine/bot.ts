import { positionFromMoves, type BotJob, type Point } from '@renju/core';
import { decideHuman, localMove, type HumanAnalyze } from '@renju/engine/browser';
import { reverseMove } from './reverse.ts';
import { engineCandidates, engineUsable, lastEngineSpeed, urgentJob } from './analyze.ts';

/**
 * 替房间里的机器人（或托管）算一步：服务器派来的活在这台设备上算，算好交回去。
 * 入门、简单、中等用简易算法；困难、大师用 Rapfi，时间、计算量、棋力都按服务器派来的（后台「困难 / 大师」的设置），走引擎最后选的点。
 * 反向五子棋的困难、大师用自己写的小引擎（reverse.ts）。
 * 拟人（job.human）的选点在 packages/engine/src/human.ts，这里只把本机的 Rapfi 交给它。
 * 这台设备跑不了 Rapfi（不支持 WebAssembly SIMD），或者引擎连着出错、到点还没反应时，退回简易算法的“中等”，机器人一定走得出一步。
 */

/** 引擎超过每步最长时间多久还没结果就不等了（比服务器重新派活的 15 秒早一点） */
const ENGINE_GRACE_MS = 12_000;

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
  return (rule, moves, o) => urgentJob(() => engineCandidates(rule, moves, { nodes: o.nodes, maxSeconds: o.maxMs / 1000, nbest: o.nbest, tag, signal, source: 'room', banned: o.banned }));
}

export async function computeBotMove(job: BotJob): Promise<BotAnswer | null> {
  const pos = job.pos ?? positionFromMoves(job.rule, job.moves);
  const simple = (level: 1 | 2 | 3) => {
    const move = localMove(pos, level, Math.random, job.banned);
    return move ? { move } : null;
  };
  if (job.human) {
    return decideHuman({ rule: job.rule, moves: job.moves, pos: job.pos, banned: job.banned, profile: job.human, maxMs: job.maxMs }, engineUsable(job.rule) ? deviceAnalyze('拟人机器人') : null);
  }
  if (job.level <= 3) return simple(job.level as 1 | 2 | 3);
  if (job.rule === 'reverse' && !job.pos) {
    // 开头随便换着下，不然每盘都一样
    if (job.moves.length < 2) return simple(2);
    return (await reverseMove(job.moves, job.level as 4 | 5, job.maxMs)) ?? simple(3);
  }
  if (!engineUsable(job.rule)) return simple(3);
  // 整盘分析在算时先让给机器人：它只在两个局面之间停下，最多多等一个局面
  const stop = new AbortController();
  const ask = () => urgentJob(() => engineCandidates(job.rule, job.pos ?? job.moves, { nodes: job.nodes, maxSeconds: job.maxMs / 1000, match: job.match, skill: job.skill, nbest: 1, stopWhen: 'win', tag: job.level === 5 ? '房间·大师' : '房间·困难', source: 'room', signal: stop.signal, banned: job.banned }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<[]>((ok) => {
    timer = setTimeout(() => {
      ok([]);
      stop.abort();
    }, job.maxMs + ENGINE_GRACE_MS);
  });
  const [best] = await Promise.race([ask().catch(ask).catch(() => []), late]);
  clearTimeout(timer);
  if (!best) return simple(3);
  return { move: best.move, winrate: best.winrate, speed: lastEngineSpeed() };
}
