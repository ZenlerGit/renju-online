import { Board, type Point, type Stone } from './board.ts';
import { getRule } from './rules/index.ts';
import type { PuzzlePosition } from './customPuzzle.ts';
import { VcfJudge } from './vcfJudge.ts';
import type { PuzzleRule } from './customPuzzle.ts';

/**
 * 趣味 VCF：用棋子摆成字的冲四题，棋盘宽高自定。
 * 局面代码前面多写棋盘大小：24x13;b:h8i9;w:aa3。列 a–z 后接 aa、ab……，行从最下面数起。
 */

export interface BoardSize {
  w: number;
  h: number;
}
export interface FunPosition extends PuzzlePosition {
  size: BoardSize;
}

export const FUN_MIN = 5;
export const FUN_MAX = 40;
/** 局面代码最长多少字 */
export const FUN_CODE_MAX = 6000;

export const isFunSize = ({ w, h }: BoardSize): boolean => [w, h].every((n) => Number.isInteger(n) && n >= FUN_MIN && n <= FUN_MAX);

/** 列号 → 字母：0 → A，25 → Z，26 → AA */
export const columnName = (x: number): string => (x >= 26 ? String.fromCharCode(64 + Math.floor(x / 26)) : '') + String.fromCharCode(65 + (x % 26));

export const funMoves = (points: readonly Point[], size: BoardSize): string => points.map((p) => `${columnName(p.x).toLowerCase()}${size.h - p.y}`).join('');

export const funCode = (pos: FunPosition): string => `${pos.size.w}x${pos.size.h};b:${funMoves(pos.black, pos.size)};w:${funMoves(pos.white, pos.size)}`;

/** 读带棋盘大小的局面代码；没写大小、写错、出界或有重复的点返回 null */
export function parseFunCode(text: string): FunPosition | null {
  if (text.length > FUN_CODE_MAX) return null;
  const t = text.toLowerCase().replace(/[\s,，]+/g, '').replace(/：/g, ':').replace(/；/g, ';').replace(/[×*]/g, 'x');
  const m = /^(\d{1,2})x(\d{1,2});b:((?:[a-z]{1,2}\d{1,2})*);w:((?:[a-z]{1,2}\d{1,2})*);?$/.exec(t);
  if (!m) return null;
  const size = { w: Number(m[1]), h: Number(m[2]) };
  if (!isFunSize(size)) return null;
  const seen = new Set<number>();
  const read = (s: string): Point[] | null => {
    const out: Point[] = [];
    for (const [, col, row] of s.matchAll(/([a-z]+)(\d+)/g)) {
      const x = [...col!].reduce((n, c) => n * 26 + c.charCodeAt(0) - 96, 0) - 1;
      const y = size.h - Number(row);
      const k = y * size.w + x;
      if (x >= size.w || y < 0 || y >= size.h || seen.has(k)) return null;
      seen.add(k);
      out.push({ x, y });
    }
    return out;
  };
  const black = read(m[3]!);
  const white = read(m[4]!);
  return black && white ? { size, black, white } : null;
}

/** 宽高不等的棋盘：格子按长边存，界外的点不算空点 */
class FunBoard extends Board {
  readonly area: BoardSize;
  constructor(area: BoardSize, cells?: (Stone | null)[]) {
    super(Math.max(area.w, area.h), cells);
    this.area = area;
  }
  override isEmpty(x: number, y: number): boolean {
    return x < this.area.w && y < this.area.h && super.isEmpty(x, y);
  }
  override clone(): Board {
    const b = new FunBoard(this.area);
    for (let y = 0; y < this.area.h; y++) {
      for (let x = 0; x < this.area.w; x++) {
        const s = this.at(x, y);
        if (s) b.place(x, y, s);
      }
    }
    return b;
  }
}

/** 某个局面的判题；moves 是题目之后双方交替下的子，先手方先下 */
export function funJudge(pos: FunPosition, rule: PuzzleRule, side: Stone, moves: readonly Point[] = []): VcfJudge {
  const other: Stone = side === 'black' ? 'white' : 'black';
  const stones = [
    ...pos.black.map((p) => ({ ...p, stone: 'black' as const })),
    ...pos.white.map((p) => ({ ...p, stone: 'white' as const })),
    ...moves.map((p, i) => ({ x: p.x, y: p.y, stone: i % 2 ? other : side })),
  ];
  return new VcfJudge(rule, stones, new FunBoard(pos.size));
}

/** 题目局面的判题：带棋盘大小的按趣味题，其余 15 路 */
export function vcfJudgeOf(pos: PuzzlePosition | FunPosition, rule: PuzzleRule): VcfJudge {
  if ('size' in pos) return funJudge(pos, rule, 'black');
  return new VcfJudge(rule, [...pos.black.map((p) => ({ ...p, stone: 'black' as const })), ...pos.white.map((p) => ({ ...p, stone: 'white' as const }))]);
}

/** 能不能当趣味题发布：返回中文原因，可以就返回 null */
export function checkFunPosition(pos: FunPosition, rule: PuzzleRule, side: Stone): string | null {
  if (!pos.black.length && !pos.white.length) return '先在棋盘上摆好局面';
  const { board } = funJudge(pos, rule, side);
  const win = getRule('freestyle');
  for (const [stone, list] of [['black', pos.black], ['white', pos.white]] as const) {
    if (list.some((p) => win.isWin(board, p.x, p.y, stone))) return '局面里已经有连五了';
  }
  return null;
}

/** 双方自由摆的这几手是不是一条正解：先手每手都冲四，对方每次都挡在该挡的点，最后一手对方挡不住 */
export function funSolved(pos: FunPosition, rule: PuzzleRule, side: Stone, moves: readonly Point[]): boolean {
  for (let i = 0; i < moves.length; i += 2) {
    const judge = funJudge(pos, rule, side, moves.slice(0, i));
    const move = moves[i]!;
    if (!judge.isFourMove(move, side)) return false;
    const { block, attackerWon, defenderWon } = judge.reply(move, side);
    if (attackerWon) return i === moves.length - 1;
    const next = moves[i + 1];
    if (defenderWon || !block || next?.x !== block.x || next.y !== block.y) return false;
  }
  return false;
}
