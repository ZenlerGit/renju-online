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
