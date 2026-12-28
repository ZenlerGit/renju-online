import { BOARD_SIZE, type Point } from '../board.ts';

/**
 * 一步一问的谱：手机发当前局面，服务器只回这一步能走的点和标记。
 * 谱按局面存，换次序、转过、翻过的都是同一个局面，键是 8 个方向里最小的哈希；存的点都按那个方向写。
 */

/** 点上的标记，胜败都是对走这一手的一方说的 */
export const StepMark = {
  None: 0,
  Win: 1,
  Lose: 2,
  /** 强防 */
  Strong: 3,
  /** 骗招 */
  Trap: 4,
  /** 锁着 */
  Locked: 5,
  /** 只有结论，后面的变化敬请期待 */
  Soon: 6,
  /** 只在谱库里：作者列了这一手，写的不是胜败；发给手机是 None */
  Open: 7,
  /** 黑 5 的打点：Rank + 第几打 */
  Rank: 16,
} as const;

export interface StepMove {
  /** 下在哪（0-224） */
  at: number;
  mark: number;
}

const HALF = (BOARD_SIZE - 1) / 2;
const CELLS = BOARD_SIZE * BOARD_SIZE;
type Turn = (x: number, y: number) => [number, number];
const TURNS: Turn[] = [(x, y) => [x, y], (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [-x, -y], (x, y) => [y, x], (x, y) => [-y, x], (x, y) => [y, -x], (x, y) => [-y, -x]];
const FWD = TURNS.map((f) =>
  Uint8Array.from({ length: CELLS }, (_, c) => {
    const [a, b] = f((c % BOARD_SIZE) - HALF, Math.floor(c / BOARD_SIZE) - HALF);
    return (b + HALF) * BOARD_SIZE + a + HALF;
  }),
);
const BACK = FWD.map((m) => {
  const r = new Uint8Array(CELLS);
  m.forEach((v, i) => (r[v] = i));
  return r;
});

let seed = 0x2c1b3c6d;
const random = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) >>> 0;
};
const HIGH = Uint32Array.from({ length: CELLS * 2 }, () => random() & 0x3fffff);
const LOW = Uint32Array.from({ length: CELLS * 2 }, random);

/** 局面的键（54 位）；turns 是用的方向，对称的局面不止一个 */
export function stepKey(cells: readonly number[]): { key: bigint; turns: number[] } {
  let high = -1;
  let low = 0;
  let turns: number[] = [];
  for (let s = 0; s < 8; s++) {
    let h = 0;
    let l = 0;
    for (let i = 0; i < cells.length; i++) {
      const z = (i & 1) * CELLS + FWD[s]![cells[i]!]!;
      h ^= HIGH[z]!;
      l ^= LOW[z]!;
    }
    h >>>= 0;
    l >>>= 0;
    if (high < 0 || h < high || (h === high && l < low)) {
      high = h;
      low = l;
      turns = [s];
    } else if (h === high && l === low) turns.push(s);
  }
  return { key: (BigInt(high) << 32n) | BigInt(low), turns };
}

/** 存着的点换回棋盘上的方向；对称的局面，每个对称的点都给 */
export function stepBack(cell: number, turns: readonly number[]): number[] {
  return [...new Set(turns.map((t) => BACK[t]![cell]!))];
}

/** 转、翻的 8 个方向 */
export const stepTurns = (cells: readonly number[]): number[][] => FWD.map((m) => cells.map((c) => m[c]!));

export const pointToCell = (p: Point): number => p.y * BOARD_SIZE + p.x;
export const cellToPoint = (c: number): Point => ({ x: c % BOARD_SIZE, y: Math.floor(c / BOARD_SIZE) });

/** 网络上的一步：点的个数、每个点 2 字节（在哪、标记）、注释 */
export function encodeAnswer(moves: readonly StepMove[], note: string): Uint8Array {
  return Uint8Array.from([moves.length, ...moves.flatMap((m) => [m.at, m.mark]), ...new TextEncoder().encode(note)]);
}

export function decodeAnswer(bytes: Uint8Array): { moves: StepMove[]; note: string } {
  const end = 1 + (bytes[0] ?? 0) * 2;
  if (bytes.length < end) throw new Error('没有收全');
  return { moves: Array.from({ length: bytes[0]! }, (_, i) => ({ at: bytes[1 + i * 2]!, mark: bytes[2 + i * 2]! })), note: new TextDecoder().decode(bytes.subarray(end)) };
}

/** 局面写进网址：每手两位十六进制，按下的次序 */
export const cellsToHex = (cells: readonly number[]): string => cells.map((c) => c.toString(16).padStart(2, '0')).join('');

/** 读网址里的局面；格式不对、有重复的点是 null */
export function hexToCells(s: string): number[] | null {
  if (!/^([0-9a-f]{2}){3,225}$/.test(s)) return null;
  const cells = s.match(/../g)!.map((x) => parseInt(x, 16));
  return cells.every((c) => c < CELLS) && new Set(cells).size === cells.length ? cells : null;
}
