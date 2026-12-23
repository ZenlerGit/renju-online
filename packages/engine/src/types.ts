import type { Point, Position } from '@renju/core';

/** 一个候选点的分析结果。胜率、估值都是“轮到走棋的一方”的视角。 */
export interface Candidate {
  move: Point;
  /** 0–1 */
  winrate: number;
  /** 引擎内部分数；必胜/必败时为 ±(30000 - 步数) */
  eval: number;
  /** 算出必胜（正数）或必败（负数），值为还需要的手数 */
  mate?: number;
  /** 主变化（从这个候选点开始） */
  pv: Point[];
  depth: number;
}

export interface Analysis {
  /** 按好坏排序，第一个是推荐点 */
  candidates: Candidate[];
  /** 用的是哪个引擎（rapfi / simple） */
  engine: string;
  timeMs: number;
}

/** 机器人难度：1 入门（自研）… 5 大师 */
export type BotLevel = 1 | 2 | 3 | 4 | 5;

export interface SuggestResult {
  move: Point;
  engine: string;
  winrate?: number;
}

/** 一个能下棋、能分析的引擎。 */
export interface Engine {
  readonly id: string;
  suggest(pos: Position, opts: { timeMs: number; maxNodes?: number }): Promise<SuggestResult>;
  /** match：一盘总共给多少毫秒、还剩多少，引擎按它分配每步用多久，不给就是不限；skill：棋力 %，不给就是 100 */
  analyze(pos: Position, opts: { timeMs: number; nbest: number; maxNodes?: number; match?: { totalMs: number; leftMs: number }; skill?: number }): Promise<Analysis>;
  close(): void;
}

export class EngineError extends Error {
  readonly code: 'unavailable' | 'timeout' | 'crashed' | 'protocol' | 'no-move';
  constructor(code: EngineError['code'], message: string) {
    super(message);
    this.code = code;
  }
}
