import { parseCoord, toCoord, type Point } from './board.ts';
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
export function movesToString(points: readonly Point[]): string {
  return points.map((p) => toCoord(p).toLowerCase()).join('');
}

/** 禁点的坐标串：和放的先后无关，同一组点总是同一个串 */
export function wallsToString(walls: readonly Point[]): string {
  return movesToString([...walls].sort((a, b) => a.y - b.y || a.x - b.x));
}

/** 局面代码：落子顺序，有禁点时后面接「禁点」和坐标 */
export const boardCode = (moves: readonly Point[], walls: readonly Point[]): string =>
  movesToString(moves) + (walls.length ? ` 禁点${wallsToString(walls)}` : '');

export function movesFromString(text: string): Point[] {
  const out: Point[] = [];
  const re = /([a-oA-O])(\d{1,2})/g;
  for (const m of text.matchAll(re)) {
    const p = parseCoord(m[0]);
    if (!p) throw new Error(`bad coordinate: ${m[0]}`);
    out.push(p);
  }
  return out;
}
