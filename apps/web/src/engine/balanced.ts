import { applyAction, createGame, currentTurn, type Point } from '@renju/core';
import { engineCandidates } from './analyze.ts';

/**
 * 后台「生成平衡开局」：在管理员自己的浏览器里用 Rapfi 试下前 5 手，再估黑方胜率，落在范围里的才要。
 * 第 1 手全盘随机（增加多样性），第 2～5 手从引擎前 5 个候选里挑最接近均势的 3 个之一。
 * 计算量按原来服务器上的时间换算：选点约 80 毫秒、估胜率约 250 毫秒的原生 Rapfi 节点数。
 */

type BalancedRule = 'freestyle' | 'renju';
const PICK_NODES = 30_000;
const EVAL_NODES = 100_000;
const MOVES = 5;

export interface BalancedFound {
  stones: Point[];
  blackWinrate: number;
}

async function seed(rule: BalancedRule): Promise<Point[] | null> {
  let state = createGame(
    { teamSizes: [1, 1], rule, opening: 'none', firstTeam: 0, clock: { gameSeconds: 600, moveSeconds: 60, incrementSeconds: 0 }, chatMode: 'single', undoLimit: 0, autoStart: false },
    [['seed-black'], ['seed-white']],
    0,
  );
  const points: Point[] = [];
  for (let i = 0; i < MOVES; i++) {
    let pick: Point | undefined;
    if (i === 0) pick = { x: Math.floor(Math.random() * 15), y: Math.floor(Math.random() * 15) };
    else {
      const cands = await engineCandidates(rule, points, { nodes: PICK_NODES, maxSeconds: 10, nbest: 5 });
      const pool = [...cands].sort((a, b) => Math.abs(a.winrate - 0.5) - Math.abs(b.winrate - 0.5)).slice(0, 3);
      const c = pool[Math.floor(Math.random() * pool.length)];
      if (c) pick = c.move;
    }
    const turn = currentTurn(state);
    if (!pick || !turn) return null;
    try {
      state = applyAction(state, { type: 'move', by: turn.userId, ...pick, at: 0 }, false);
    } catch {
      return null;
    }
    if (state.result) return null;
    points.push(pick);
  }
  return points;
}

/** 找 count 个平衡开局（最多试 count×4 次）；onTry 报告试了几次 */
export async function findBalanced(rule: BalancedRule, count: number, range: { min: number; max: number }, onTry: (tries: number, found: number) => void): Promise<BalancedFound[]> {
  const out: BalancedFound[] = [];
  const maxTries = Math.max(count * 4, 12);
  for (let tries = 1; tries <= maxTries && out.length < count; tries++) {
    onTry(tries, out.length);
    const stones = await seed(rule);
    if (!stones) continue;
    const best = (await engineCandidates(rule, stones, { nodes: EVAL_NODES, maxSeconds: 20, nbest: 1 }))[0];
    if (!best) continue;
    const blackWinrate = stones.length % 2 === 0 ? best.winrate : 1 - best.winrate;
    if (blackWinrate < range.min || blackWinrate > range.max) continue;
    if (out.some((o) => o.stones.every((p, i) => p.x === stones[i]!.x && p.y === stones[i]!.y))) continue;
    out.push({ stones, blackWinrate });
  }
  return out;
}
