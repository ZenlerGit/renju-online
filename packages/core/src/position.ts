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
}

export function positionToBoard(pos: Position): Board {
  const b = new Board();
  for (const s of pos.stones) b.place(s.x, s.y, s.stone);
  return b;
}

/** 按顺序的着法转成局面（黑先）。 */
export function positionFromMoves(rule: RuleId, moves: readonly Point[]): Position {
  return {
    rule,
    stones: moves.map((m, i) => ({ x: m.x, y: m.y, stone: i % 2 === 0 ? 'black' : 'white' })),
    toMove: moves.length % 2 === 0 ? 'black' : 'white',
  };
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
