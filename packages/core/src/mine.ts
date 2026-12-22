import type { PackedAnalysis } from './gameAnalysis.ts';
import type { Stone } from './board.ts';
import type { RuleId } from './rules/index.ts';

export const MY_GAMES_LIMIT = 200;
export const FAVORITES_LIMIT = 500;
export const WRONG_PUZZLES_LIMIT = 500;
export const MY_GAME_TITLE_MAX = 20;

/** 我的棋谱，一份 2–3 KB；localStorage 键 renju.myGames，最多 200 份 */
export interface MyGame {
  id: string;
  v: 1;
  title: string;
  rule: RuleId;
  moves: string;
  source: 'image' | 'code' | 'manual' | 'share';
  analysis?: PackedAnalysis;
  savedAt: number;
  updatedAt: number;
}

/** 收藏；localStorage 键 renju.favorites，最多 500 条 */
export type Favorite =
  | { id: string; kind: 'game'; gameId: string; roomId: string; number: number; title: string; savedAt: number; updatedAt: number }
  | { id: string; kind: 'position'; rule: RuleId; moves: string; at: number; title: string; note?: string; savedAt: number; updatedAt: number }
  | { id: string; kind: 'puzzle'; puzzleId: string; level: number; title: string; savedAt: number; updatedAt: number };

/** 错题本里的一道题；自制题的 id 是 p:题号，其余是题库题号 */
export interface WrongPuzzle {
  id: string;
  at: number;
  /** 自己点「加入错题本」加的，没有就是做错进来的 */
  added?: boolean;
  /** 后来做对了 */
  solved?: boolean;
  title?: string;
  side?: Stone;
  /** 局面代码 b:…;w:…，列表画小棋盘用；空字符串是题库里找不到这道题了 */
  code?: string;
}

/** 残局进度；localStorage 键 renju.puzzleProgress，只有一条（id 固定 'me'） */
export interface PuzzleProgress {
  id: 'me';
  v: 1;
  level: number;
  bestLevel: number;
  bestScore: number;
  day: string;
  todayTried: number;
  todayCorrect: number;
  totalTried: number;
  totalCorrect: number;
  solved: string[];
  wrong: WrongPuzzle[];
  answerQuota: Record<string, number>;
  answerCorrect: Record<string, number>;
  answerSeen: string[];
  /** 今天看过答案的三手胜题 */
  sanshouSeenToday?: string[];
  updatedAt: number;
}

/** 确定性 32 位 FNV-1a 短哈希（8 位十六进制），前后端通用 */
export function shortHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** 复盘推演整盘分析与「我的棋谱」共用的唯一键 */
export function studyKey(rule: RuleId, moves: string): string {
  return `study:${shortHash(`${rule}|${moves}`)}`;
}

export function favoriteGameId(gameId: string): string {
  return `game:${gameId}`;
}

export function favoritePositionId(rule: RuleId, moves: string, at: number): string {
  return `pos:${shortHash(`${rule}|${moves}|${at}`)}`;
}

export function favoritePuzzleId(puzzleId: string): string {
  return `puzzle:${puzzleId}`;
}

/** 北京时间 YYYY-MM-DD */
export function beijingDay(now = Date.now()): string {
  const shifted = new Date(now + 8 * 3600_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function emptyPuzzleProgress(now = Date.now()): PuzzleProgress {
  return {
    id: 'me',
    v: 1,
    level: 1,
    bestLevel: 1,
    bestScore: 0,
    day: beijingDay(now),
    todayTried: 0,
    todayCorrect: 0,
    totalTried: 0,
    totalCorrect: 0,
    solved: [],
    wrong: [],
    answerQuota: {},
    answerCorrect: {},
    answerSeen: [],
    updatedAt: now,
  };
}
