import type { Board, Stone } from '../board.ts';
import type { ForcedMoves } from './forced.ts';

export type RuleId = 'freestyle' | 'renju' | 'reverse' | 'six';

export type ForbiddenKind = 'double-three' | 'double-four' | 'overline';

export const FORBIDDEN_NAMES: Record<ForbiddenKind, string> = { 'double-three': '三三', 'double-four': '四四', overline: '长连' };

/**
 * 一套落子与胜负规则。规则只认识黑/白，不认识队伍和玩家，
 * 所以同一套规则可以用于 1v1、组队、AI 对战、残局题。
 */
export interface RuleSet {
  readonly id: RuleId;
  readonly name: string;
  /** 是否已实现、可在房间设置里选择。 */
  readonly available: boolean;
  /** 在 (x,y) 落 stone 是否为禁手（棋子尚未放上）。无禁手返回 null。 */
  forbidden(board: Board, x: number, y: number, stone: Stone): ForbiddenKind | null;
  /** 棋子已放在 (x,y) 后，是否获胜。 */
  isWin(board: Board, x: number, y: number, stone: Stone): boolean;
  /** 棋子已放在 (x,y) 后，下这手的一方是否因此判负（反向五子棋：连五判负）。 */
  loses?(board: Board, x: number, y: number, stone: Stone): boolean;
  /** 强制着法：轮到 stone 时只能下这些点（反向五子棋）；自由落子返回 null。没有这个方法的规则不限制。 */
  legalMoves?(board: Board, stone: Stone): ForcedMoves | null;
  /** 强引擎（Rapfi）会不会这套规则；不会的只能用简易 AI 的难度，也不能做强引擎分析 */
  readonly strongEngine: boolean;
}
