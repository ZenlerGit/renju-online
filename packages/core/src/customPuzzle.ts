import { BOARD_SIZE, Board, parseCoord, toCoord, type Point, type Stone } from './board.ts';
import { movesFromString, movesToString } from './record.ts';
import { getRule } from './rules/index.ts';
import type { PuzzleKind } from './answerTree.ts';

/** 玩家自己出的题：局面代码、查重、出题和作答的校验，前后端共用 */

/** 自己出题的上限和定期清理（后台可配） */
export interface CustomPuzzleConfig {
  /** 每人每天最多出几道题 */
  perDay: number;
  titleMax: number;
  noteMax: number;
  /** 每题每人最多交几次答案 */
  triesPerPuzzle: number;
  /** 答案和批改最多摆几手 */
  maxMoves: number;
  /** 每隔几天自动下架一次旧题；0 = 不清理 */
  cleanupEveryDays: number;
  /** 下架发布超过几天的题；0 = 不清理 */
  cleanupOlderThanDays: number;
}

export const DEFAULT_CUSTOM_PUZZLE_CONFIG: CustomPuzzleConfig = {
  perDay: 10,
  titleMax: 20,
  noteMax: 60,
  triesPerPuzzle: 3,
  maxMoves: 40,
  cleanupEveryDays: 0,
  cleanupOlderThanDays: 0,
};

export type PuzzleRule = 'freestyle' | 'renju';
/** open 在广场上；off 出题人下架或被定期清理；hidden 后台屏蔽 */
export type PuzzleStatus = 'open' | 'off' | 'hidden';
/** 空字符串是还没批改；partial 对但缺分支，mixed 有分支错（这两种只有 VCT 题有） */
export type PuzzleVerdict = '' | 'ok' | 'partial' | 'mixed' | 'wrong';
export const PUZZLE_VERDICTS: readonly PuzzleVerdict[] = ['', 'ok', 'partial', 'mixed', 'wrong'];

export interface PuzzlePosition {
  black: Point[];
  white: Point[];
}

/** 题目（接口返回给网页的样子）；black / white 是坐标连写 */
export interface CustomPuzzle {
  id: string;
  author: string;
  mine: boolean;
  rule: PuzzleRule;
  side: Stone;
  /** VCF 只摆自己一方、系统判；VCT 摆整棵树、出题人批 */
  kind: PuzzleKind;
  /** 趣味题的棋盘大小，如 24x13；普通题是空字符串（15 路） */
  board: string;
  black: string;
  white: string;
  title: string;
  note: string;
  status: PuzzleStatus;
  likes: number;
  answers: number;
  /** 待批改的份数，只有出题人能看到 */
  pending: number;
  publishedAt: number;
}

/**
 * 一份答案。VCF 题：moves 是做题人一方的落子（h8i9 连写）。VCT 题：moves 是答案树（JSON），line 是批改后的树（带标记）。
 * 以前的人工批改答案：line 是出题人从题目局面摆的变化。
 */
export interface PuzzleAnswer {
  id: number;
  puzzleId: string;
  nickname: string;
  avatar: string;
  mine: boolean;
  moves: string;
  verdict: PuzzleVerdict;
  line: string;
  seen: boolean;
  /** 出题人点开看过了：之后做题人不能改 */
  opened: boolean;
  /** VCF 自动判的原因 */
  note: string;
  createdAt: number;
  reviewedAt: number | null;
}

export interface PuzzleBadges {
  /** 别人交给我、我还没批的 */
  toReview: number;
  /** 我交的、批回来还没看过的 */
  newResults: number;
}

export const CUSTOM_PUZZLE_ID = /^\d{8}$/;

/** 残局局面代码：黑白子分开写，如 b:h8i9;w:k7l7 */
export function positionCode(pos: PuzzlePosition): string {
  return `b:${movesToString(pos.black)};w:${movesToString(pos.white)}`;
}

/** 读局面代码：b:…;w:… 或按手顺连写的 h8i9j10（黑白交替）；写错或有重复的点返回 null */
export function parsePositionCode(text: string): PuzzlePosition | null {
  const t = text.toLowerCase().replace(/[\s,，]+/g, '').replace(/：/g, ':').replace(/；/g, ';');
  const moves = (s: string): Point[] | null => {
    if (!/^(?:[a-o]\d{1,2})*$/.test(s)) return null;
    try {
      return movesFromString(s);
    } catch {
      return null;
    }
  };
  const split = /^b:([^;]*);w:([^;]*);?$/.exec(t);
  let pos: PuzzlePosition;
  if (split) {
    const black = moves(split[1]!);
    const white = moves(split[2]!);
    if (!black || !white) return null;
    pos = { black, white };
  } else {
    const all = moves(t);
    if (!all) return null;
    pos = { black: all.filter((_, i) => i % 2 === 0), white: all.filter((_, i) => i % 2 === 1) };
  }
  return hasRepeat([...pos.black, ...pos.white]) ? null : pos;
}

function hasRepeat(points: readonly Point[]): boolean {
  return new Set(points.map((p) => toCoord(p))).size !== points.length;
}

/** 能不能当题目发布：返回中文原因，可以就返回 null */
export function checkPuzzlePosition(pos: PuzzlePosition): string | null {
  if (pos.black.length + pos.white.length === 0) return '先在棋盘上摆好局面';
  if (hasRepeat([...pos.black, ...pos.white])) return '有两颗子摆在同一个点';
  const board = new Board();
  for (const p of pos.black) board.place(p.x, p.y, 'black');
  for (const p of pos.white) board.place(p.x, p.y, 'white');
  if (board.isFull()) return '棋盘摆满了';
  const rule = getRule('freestyle');
  for (const [stone, list] of [['black', pos.black], ['white', pos.white]] as const) {
    if (list.some((p) => rule.isWin(board, p.x, p.y, stone))) return '局面里已经有连五了';
  }
  return null;
}

/** 答案或批改的变化：都要落在题目局面的空点上、不重复；返回中文原因，可以就返回 null */
export function checkPuzzleMoves(pos: PuzzlePosition, moves: readonly Point[], max: number): string | null {
  if (moves.length > max) return `最多 ${max} 手`;
  if (hasRepeat([...pos.black, ...pos.white, ...moves])) return '有落子重复的点';
  return null;
}

/** 同一局面去重用：8 种旋转/镜像里取最小的写法 */
export function positionKey(side: Stone, black: string[], white: string[]): string {
  const pts = (list: string[]) => list.map((c) => parseCoord(c)).filter((p): p is Point => !!p);
  const b = pts(black);
  const w = pts(white);
  const n = BOARD_SIZE - 1;
  const maps: ((p: Point) => [number, number])[] = [
    (p) => [p.x, p.y], (p) => [n - p.x, p.y], (p) => [p.x, n - p.y], (p) => [n - p.x, n - p.y],
    (p) => [p.y, p.x], (p) => [n - p.y, p.x], (p) => [p.y, n - p.x], (p) => [n - p.y, n - p.x],
  ];
  let best = '';
  for (const f of maps) {
    const enc = (list: Point[]) => list.map((p) => { const [x, y] = f(p); return y * BOARD_SIZE + x; }).sort((a, c) => a - c).join(',');
    const s = `${enc(b)}/${enc(w)}`;
    if (!best || s < best) best = s;
  }
  return `${side}:${best}`;
}
