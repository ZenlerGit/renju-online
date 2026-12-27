import { BOARD_SIZE, MAX_BOARD, MIN_BOARD, parseCoord, toCoord, type Point } from './board.ts';
import type { GameConfig } from './config.ts';
import type { GameAction, GameResult, Roster } from './game.ts';

/**
 * 棋谱：一局完整的、可保存可分享的记录。
 * 服务端存库、复盘、以后的棋谱库和导入导出都用这个结构。
 */
export interface GameRecord {
  id: string;
  roomId: string;
  /** 本房间第几局 */
  number: number;
  config: GameConfig;
  roster: Roster;
  /** 开局时各玩家的昵称快照 */
  nicknames: Record<string, string>;
  actions: GameAction[];
  result: GameResult | null;
  startedAt: number;
  endedAt: number | null;
}

/** 着法串：如 "h8i9j10"，与大多数五子棋软件的简写兼容。 */
export function movesToString(points: readonly Point[], size = BOARD_SIZE): string {
  return points.map((p) => toCoord(p, size).toLowerCase()).join('');
}

/** 禁点的坐标串：和放的先后无关，同一组点总是同一个串 */
export function wallsToString(walls: readonly Point[], size = BOARD_SIZE): string {
  return movesToString([...walls].sort((a, b) => a.y - b.y || a.x - b.x), size);
}

/** 局面代码：落子顺序，有禁点时后面接「禁点」和坐标；不是 15 路时开头写大小，如 6x6;c3d4 */
export const boardCode = (moves: readonly Point[], walls: readonly Point[], size = BOARD_SIZE): string =>
  (size === BOARD_SIZE ? '' : `${size}x${size};`) + movesToString(moves, size) + (walls.length ? ` 禁点${wallsToString(walls, size)}` : '');

/** 棋盘最右一列的小写字母 */
const lastColumn = (size: number): string => String.fromCharCode(96 + size);

/** 读局面代码，没写大小就是 15 路；读不懂返回给人看的提示 */
export function parseBoardCode(text: string): { size: number; moves: Point[]; walls: Point[] } | string {
  const head = /^\s*(\d+)\s*[x×*]\s*(\d+)\s*[;；]?/i.exec(text);
  const size = head ? Number(head[1]) : BOARD_SIZE;
  if (head && (head[1] !== head[2] || size < MIN_BOARD || size > MAX_BOARD)) return `棋盘只能是 ${MIN_BOARD}x${MIN_BOARD} 到 ${MAX_BOARD}x${MAX_BOARD} 的正方形`;
  const range = `列是 a–${lastColumn(size)}，行是 1–${size}`;
  const [movePart = '', wallPart = '', ...more] = text.slice(head?.[0].length ?? 0).split('禁点');
  const rest = more.length ? '禁点' : (movePart + wallPart).replace(new RegExp(`[a-${lastColumn(size)}]\\d{1,2}`, 'gi'), '').replace(/[\s,，;；、.。\-—>→]+/g, '');
  if (rest) return `有看不懂的内容：${rest.slice(0, 12)}。${range}`;
  let moves: Point[];
  let walls: Point[];
  try {
    moves = movesFromString(movePart, size);
    walls = movesFromString(wallPart, size);
  } catch {
    return `局面代码里有不认识的坐标，${range}`;
  }
  if (!head && !moves.length && !walls.length) return '没读到坐标，局面代码长这样：h8i9j10';
  const at = (p: Point) => p.y * size + p.x;
  const taken = new Set(moves.map(at));
  if (taken.size !== moves.length) return '局面代码里有重复的落点，检查一下';
  if (walls.some((w) => taken.has(at(w)))) return '禁点上不能有棋子，检查一下';
  return { size, moves, walls: walls.filter((w, i) => walls.findIndex((o) => at(o) === at(w)) === i) };
}

export function movesFromString(text: string, size = BOARD_SIZE): Point[] {
  const out: Point[] = [];
  const re = new RegExp(`[a-${lastColumn(size)}]\\d{1,2}`, 'gi');
  for (const m of text.matchAll(re)) {
    const p = parseCoord(m[0], size);
    if (!p) throw new Error(`bad coordinate: ${m[0]}`);
    out.push(p);
  }
  return out;
}
