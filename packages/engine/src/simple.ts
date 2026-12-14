import { Board, DIRECTIONS, getRule, otherStone, positionToBoard, type Point, type Position, type Stone } from '@renju/core';
import type { Analysis, Candidate, Engine, SuggestResult } from './types.ts';

/**
 * 自研简易 AI：逐点看四个方向的连子形状（成五、活四、冲四、活三……）打分，
 * 进攻分 + 防守分取最高。不做搜索，几毫秒出结果。
 * 用途：入门难度机器人；Rapfi 不可用时的兜底。
 */

export const SCORE = {
  five: 10_000_000,
  openFour: 500_000,
  four: 20_000,
  openThree: 8_000,
  three: 600,
  openTwo: 400,
  two: 40,
  one: 10,
};

/** 在 (x,y) 落 stone 后，某个方向的形状分。只看这条线上以该点为中心的 9 格。 */
function lineScore(board: Board, x: number, y: number, dx: number, dy: number, stone: Stone): number {
  // 连续同色（含自身）
  let count = 1;
  let openEnds = 0;
  let gapBonus = 0;
  for (const sign of [1, -1]) {
    let k = 1;
    while (board.at(x + dx * k * sign, y + dy * k * sign) === stone) {
      count++;
      k++;
    }
    const nx = x + dx * k * sign;
    const ny = y + dy * k * sign;
    if (board.isEmpty(nx, ny)) {
      openEnds++;
      // 跳一格后还有自己的子（如 XX_X），算半个连子
      if (board.at(nx + dx * sign, ny + dy * sign) === stone) gapBonus++;
    }
  }
  if (count >= 5) return SCORE.five;
  const eff = count + (gapBonus > 0 ? 1 : 0);
  if (eff >= 5) return SCORE.four; // 跳四：一步成五
  if (count === 4) return openEnds === 2 ? SCORE.openFour : openEnds === 1 ? SCORE.four : 0;
  if (eff === 4) return openEnds === 2 ? SCORE.openThree * 1.2 : openEnds === 1 ? SCORE.three : 0;
  if (count === 3) return openEnds === 2 ? SCORE.openThree : openEnds === 1 ? SCORE.three : 0;
  if (eff === 3 || count === 2) return openEnds === 2 ? SCORE.openTwo : openEnds === 1 ? SCORE.two : 0;
  return openEnds > 0 ? SCORE.one : 0;
}

export function pointScore(board: Board, x: number, y: number, stone: Stone): number {
  let total = 0;
  let strong = 0; // 活三及以上的方向数，两个以上就是双杀
  for (const [dx, dy] of DIRECTIONS) {
    const s = lineScore(board, x, y, dx, dy, stone);
    total += s;
    if (s >= SCORE.openThree) strong++;
  }
  if (strong >= 2 && total < SCORE.openFour) total += SCORE.openFour / 2;
  return total;
}

/** 已有棋子周围两格内的空点；空棋盘返回天元。 */
export function candidatePoints(board: Board): Point[] {
  const out: Point[] = [];
  const n = board.size;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!board.isEmpty(x, y)) continue;
      let near = false;
      for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2 && !near; dx++) if (board.at(x + dx, y + dy)) near = true;
      if (near) out.push({ x, y });
    }
  }
  if (out.length === 0 && board.isEmpty(7, 7)) out.push({ x: 7, y: 7 });
  return out;
}

export interface ScoredPoint extends Point {
  score: number;
}

/** 所有合法候选点按分数从高到低。黑棋在有禁手规则下不会走禁手。 */
export function rankMoves(pos: Position): ScoredPoint[] {
  const board = positionToBoard(pos);
  const rule = getRule(pos.rule);
  const me = pos.toMove;
  const opp = otherStone(me);
  const list: ScoredPoint[] = [];
  for (const p of candidatePoints(board)) {
    if (rule.forbidden(board, p.x, p.y, me)) continue;
    board.place(p.x, p.y, me);
    const win = rule.isWin(board, p.x, p.y, me);
    board.remove(p.x, p.y);
    if (win) {
      list.push({ ...p, score: Number.MAX_SAFE_INTEGER });
      continue;
    }
    const attack = pointScore(board, p.x, p.y, me);
    // 对方在这里会不会成五（对方是黑且这是禁手就不用防）
    let defend = pointScore(board, p.x, p.y, opp) * 0.9;
    if (opp === 'black' && rule.forbidden(board, p.x, p.y, opp)) defend = 0;
    // 中心略加分，开局不至于走到边上
    const center = 7 - Math.max(Math.abs(p.x - 7), Math.abs(p.y - 7));
    list.push({ ...p, score: attack + defend + center });
  }
  return list.sort((a, b) => b.score - a.score);
}

export interface SimpleOptions {
  /** 0 = 总是选最高分；越大越随意（在接近最高分的点里随机） */
  randomness?: number;
  random?: () => number;
}

export class SimpleEngine implements Engine {
  readonly id = 'simple';
  private readonly randomness: number;
  private readonly random: () => number;

  constructor(opts: SimpleOptions = {}) {
    this.randomness = opts.randomness ?? 0;
    this.random = opts.random ?? Math.random;
  }

  pick(pos: Position, randomness = this.randomness): Point | null {
    const ranked = rankMoves(pos);
    const best = ranked[0];
    if (!best) return null;
    // 能赢、或必须挡的点不随机
    if (randomness <= 0 || best.score >= SCORE.four) return { x: best.x, y: best.y };
    const floor = best.score * (1 - Math.min(0.9, randomness));
    const pool = ranked.filter((m) => m.score >= floor).slice(0, 6);
    const m = pool[Math.floor(this.random() * pool.length)] ?? best;
    return { x: m.x, y: m.y };
  }

  async suggest(pos: Position): Promise<SuggestResult> {
    const move = this.pick(pos);
    if (!move) throw new Error('没有可走的点');
    return { move, engine: this.id };
  }

  async analyze(pos: Position, opts: { nbest: number }): Promise<Analysis> {
    const started = Date.now();
    const ranked = rankMoves(pos).slice(0, Math.max(1, opts.nbest));
    const candidates: Candidate[] = ranked.map((m) => ({
      move: { x: m.x, y: m.y },
      // 简易 AI 不估胜率，界面上只显示排序
      winrate: 0.5,
      eval: Math.min(m.score, 1e9),
      pv: [{ x: m.x, y: m.y }],
      depth: 0,
    }));
    return { candidates, engine: this.id, timeMs: Date.now() - started };
  }

  close(): void {}
}
