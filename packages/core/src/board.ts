/** 棋盘与坐标。坐标系：x 为列（0 = A），y 为行（0 = 最上方，记谱时为 15）。 */

export const BOARD_SIZE = 15;
/** 复盘推演能选的路数，上限是引擎能算的最大棋盘 */
export const MIN_BOARD = 5;
export const MAX_BOARD = 22;
export const COLUMN_LETTERS = 'ABCDEFGHIJKLMNO';

export type Stone = 'black' | 'white';

export interface Point {
  x: number;
  y: number;
}

export function otherStone(stone: Stone): Stone {
  return stone === 'black' ? 'white' : 'black';
}

export function inBoard(x: number, y: number, size = BOARD_SIZE): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < size && y < size;
}

/** 点 → 记谱坐标，如 (7,7) → "H8"。 */
export function toCoord(p: Point, size = BOARD_SIZE): string {
  return `${String.fromCharCode(65 + p.x)}${size - p.y}`;
}

/** 记谱坐标 → 点，如 "h8" → (7,7)。不合法返回 null。 */
export function parseCoord(coord: string, size = BOARD_SIZE): Point | null {
  const m = /^([a-vA-V])(\d{1,2})$/.exec(coord.trim());
  if (!m) return null;
  const x = m[1]!.toUpperCase().charCodeAt(0) - 65;
  const y = size - Number(m[2]);
  return inBoard(x, y, size) ? { x, y } : null;
}

const centerOf = (size: number): number => Math.floor((size - 1) / 2);

/** 换棋盘大小时棋子怎么挪：中心对中心，出界就往回推；怎么挪都放不下返回 null */
export function resizeShift(points: readonly Point[], from: number, to: number): Point | null {
  const along = (vs: number[]): number | null => {
    const d = centerOf(to) - centerOf(from);
    if (!vs.length) return d;
    const lo = Math.min(...vs);
    const hi = Math.max(...vs);
    return hi - lo >= to ? null : Math.min(Math.max(d, 0 - lo), to - 1 - hi);
  };
  const x = along(points.map((p) => p.x));
  const y = along(points.map((p) => p.y));
  return x === null || y === null ? null : { x, y };
}

/** 可变棋盘。规则判定、对局状态、AI 和残局都基于它。 */
export class Board {
  readonly size: number;
  private readonly cells: (Stone | 'wall' | null)[];

  constructor(size = BOARD_SIZE, cells?: (Stone | 'wall' | null)[]) {
    this.size = size;
    this.cells = cells ? cells.slice() : new Array<Stone | 'wall' | null>(size * size).fill(null);
  }

  at(x: number, y: number): Stone | null {
    if (!inBoard(x, y, this.size)) return null;
    const c = this.cells[y * this.size + x];
    return c && c !== 'wall' ? c : null;
  }

  /** 能不能落子：在棋盘里、没有子、不是墙 */
  isEmpty(x: number, y: number): boolean {
    return inBoard(x, y, this.size) && this.cells[y * this.size + x] === null;
  }

  /** 放一堵墙：谁都不能下，和棋盘边缘一样隔断经过它的线 */
  wall(x: number, y: number): void {
    if (this.isEmpty(x, y)) this.cells[y * this.size + x] = 'wall';
  }

  place(x: number, y: number, stone: Stone): void {
    if (!this.isEmpty(x, y)) throw new Error(`cannot place at ${x},${y}`);
    this.cells[y * this.size + x] = stone;
  }

  remove(x: number, y: number): void {
    if (inBoard(x, y, this.size)) this.cells[y * this.size + x] = null;
  }

  count(): number {
    return this.cells.reduce((n, c) => (c && c !== 'wall' ? n + 1 : n), 0);
  }

  isFull(): boolean {
    return this.count() === this.size * this.size;
  }

  clone(): Board {
    return new Board(this.size, this.cells);
  }
}

/** 四个方向：横、竖、两条斜线。 */
export const DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/** 经过 (x,y) 在某方向上与 stone 同色的连续长度（含自身位置，假设该点就是 stone）。 */
export function lineLength(board: Board, x: number, y: number, dx: number, dy: number, stone: Stone): number {
  let n = 1;
  for (const sign of [1, -1]) {
    let k = 1;
    while (board.at(x + dx * k * sign, y + dy * k * sign) === stone) {
      n++;
      k++;
    }
  }
  return n;
}
