import { Board, type Point, type Stone } from './board.ts';
import type { RuleId } from './rules/index.ts';

/**
 * 局面：脱离房间和玩家的纯棋盘状态。
 * 扩展点：AI 引擎、残局解题、棋谱研究都以 Position 为输入。
 */
export interface Position {
  rule: RuleId;
  stones: { x: number; y: number; stone: Stone }[];
  toMove: Stone;
  /** 双方整局都不能下的点（搅局的禁点），推算时当棋盘边缘 */
  walls?: Point[];
  /** 几路棋盘，不写就是 15 */
  size?: number;
}

export function positionToBoard(pos: Position): Board {
  const b = new Board(pos.size);
  for (const s of pos.stones) b.place(s.x, s.y, s.stone);
  for (const w of pos.walls ?? []) b.wall(w.x, w.y);
  return b;
}

/** 一手棋。不写颜色就是和上一手黑白交替（黑先）；搅局点错不落子，会出现同色连下，那种棋谱每手带颜色 */
export interface MovePoint extends Point {
  stone?: Stone;
}

const flip = (s: Stone): Stone => (s === 'black' ? 'white' : 'black');

/** 每一手是什么颜色 */
export function moveStones(moves: readonly MovePoint[]): Stone[] {
  const out: Stone[] = [];
  moves.forEach((m, i) => out.push(m.stone ?? (i ? flip(out[i - 1]!) : 'black')));
  return out;
}

/** 第 k 手（从 0 数，可以是还没下的那一手）轮到谁 */
export function stoneToMove(moves: readonly MovePoint[], k: number): Stone {
  const stones = moveStones(moves.slice(0, k + 1));
  return stones[k] ?? (k ? flip(stones[k - 1]!) : 'black');
}

/** 是不是从黑棋开始、黑白交替 */
export const isAlternating = (moves: readonly MovePoint[]): boolean => moveStones(moves).every((s, i) => (s === 'black') === (i % 2 === 0));

/** 按顺序的着法转成局面（黑先）。 */
export function positionFromMoves(rule: RuleId, moves: readonly MovePoint[]): Position {
  const stones = moveStones(moves);
  return {
    rule,
    stones: moves.map((m, i) => ({ x: m.x, y: m.y, stone: stones[i]! })),
    toMove: stoneToMove(moves, moves.length),
  };
}

/** 第 k 手（从 0 数）下之前的局面 */
export function positionBefore(rule: RuleId, moves: readonly MovePoint[], k: number): Position {
  return { ...positionFromMoves(rule, moves.slice(0, k)), toMove: stoneToMove(moves, k) };
}

/** AI 引擎接口（预留）。实现可以是服务端子进程（如 Rapfi）或浏览器端 WASM。 */
export interface MoveEngine {
  readonly id: string;
  suggest(position: Position, options: { timeMs: number; level?: number }): Promise<{ move: Point; score?: number }>;
}

/** 残局题（预留）。解答是一棵着法树：黑方每一步唯一正解，白方的各种应对都要覆盖。 */
export interface Puzzle {
  id: string;
  title: string;
  position: Position;
  /** 例如 “黑先胜”“白先防” */
  goal: string;
  solution: PuzzleNode[];
}

export interface PuzzleNode {
  move: Point;
  comment?: string;
  replies?: PuzzleNode[];
}
