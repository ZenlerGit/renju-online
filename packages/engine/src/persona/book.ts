/**
 * 真人开局库：局面 → 真人下过哪些点、多少人下、下的一方得分率。
 * 换次序、旋转、镜像都算同一个局面。
 */

const SYMS: ((x: number, y: number) => number)[] = [
  (x, y) => y * 15 + x,
  (x, y) => y * 15 + 14 - x,
  (x, y) => (14 - y) * 15 + x,
  (x, y) => (14 - y) * 15 + 14 - x,
  (x, y) => x * 15 + y,
  (x, y) => x * 15 + 14 - y,
  (x, y) => (14 - x) * 15 + y,
  (x, y) => (14 - x) * 15 + 14 - y,
];
const TURN = SYMS.map((f) => Uint8Array.from({ length: 225 }, (_, c) => f(c % 15, Math.floor(c / 15))));

/** 前 count 手的局面键，和把点转成键那个方向的函数 */
export function bookKey(moves: ArrayLike<number>, count: number): { key: string; turn: (cell: number) => number } {
  let best = '';
  let at = 0;
  for (let s = 0; s < 8; s++) {
    const side: number[][] = [[], []];
    for (let i = 0; i < count; i++) side[i % 2]!.push(TURN[s]![moves[i]!]!);
    const key = side.map((l) => l.sort((a, b) => a - b).map((c) => c.toString(16).padStart(2, '0')).join('')).join('|');
    if (!best || key < best) {
      best = key;
      at = s;
    }
  }
  return { key: best, turn: (cell) => TURN[at]![cell]! };
}

/** 一串 [点, 人数, 得分率 0–100] */
export type Book = Record<string, number[]>;

export interface BookMove {
  cell: number;
  /** 多少人下 */
  n: number;
  /** 下的一方得分率，已经按双方水平差修正，0–1 */
  won: number;
}

export function bookMoves(book: Book, moves: ArrayLike<number>): BookMove[] {
  const { key, turn } = bookKey(moves, moves.length);
  const row = Object.hasOwn(book, key) ? book[key]! : null;
  if (!row) return [];
  const taken = new Set(Array.from(moves));
  const out: BookMove[] = [];
  for (let c = 0; c < 225; c++) {
    if (taken.has(c)) continue;
    const t = turn(c);
    for (let i = 0; i < row.length; i += 3) if (row[i] === t) out.push({ cell: c, n: row[i + 1]!, won: row[i + 2]! / 100 });
  }
  return out;
}
