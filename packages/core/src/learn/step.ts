import { BOARD_SIZE, type Point } from '../board.ts';

/**
 * 一步一问的谱：手机发当前局面，服务器只回这一步。
 * 谱按局面存，换次序、转过、翻过的都是同一个局面，键是 8 个方向里最小的哈希；存的点都按那个方向写。
 * 一个局面（轮到白下）存若干个防点，每个 4 字节：白点、黑应手、标记、黑还要几手连五（不超过 255）。
 */

/** 没有黑应手 */
export const NO_REPLY = 225;
export const StepFlag = {
  /** 强防 */
  Strong: 1,
  /** 黑应完就连成五 */
  End: 2,
  /** 只是作者标的必胜，没有验证过 */
  Unproven: 4,
  /** 锁着（服务器回的时候才有） */
  Locked: 8,
  /** 只有结论，后面的变化敬请期待（服务器回的时候才有） */
  Soon: 16,
  /** 黑应完（没有黑应手的，白下完）谱就停笔了，黑已必胜，不用再问 */
  Tail: 32,
  /** 黑这一手没有算出必胜，谱有缺口 */
  Gap: 64,
} as const;

export interface StepMove {
  /** 白下在哪（0-224） */
  at: number;
  /** 黑应在哪，没有就是 NO_REPLY */
  reply: number;
  flags: number;
  /** 从白这一手算起，黑还要几手连五；0 是不知道 */
  left: number;
}

/** 白每步先标几个防点，后台没设时 */
export const STEP_SHOW = 5;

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

/** 局面的键（54 位）和它用的方向；turns 是所有同样小的方向，对称的局面不止一个 */
export function stepKey(cells: readonly number[]): { key: bigint; turn: number; turns: number[] } {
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
  return { key: (BigInt(high) << 32n) | BigInt(low), turn: turns[0]!, turns };
}

/** 换到存的方向；对称的局面把转过去也一样的防点补全 */
export function packStep(moves: readonly StepMove[], turns: readonly number[]): Uint8Array {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const m of moves)
    for (const t of turns) {
      const at = FWD[t]![m.at]!;
      const reply = m.reply === NO_REPLY ? NO_REPLY : FWD[t]![m.reply]!;
      // 前三手后面，同一个白 4 可以有几个打点
      if (seen.has(at * 256 + reply)) continue;
      seen.add(at * 256 + reply);
      out.push(at, reply, m.flags, Math.min(m.left, 255));
    }
  return Uint8Array.from(out);
}

/** 读出来，点换回棋盘上的方向；网络上发的已经是棋盘上的方向，不用给 turn */
export function readStep(bytes: Uint8Array, turn = 0): StepMove[] {
  const out: StepMove[] = [];
  const back = BACK[turn]!;
  for (let i = 0; i + 3 < bytes.length; i += 4) out.push({ at: back[bytes[i]!]!, reply: bytes[i + 1] === NO_REPLY ? NO_REPLY : back[bytes[i + 1]!]!, flags: bytes[i + 2]!, left: bytes[i + 3]! });
  return out;
}

export const pointToCell = (p: Point): number => p.y * BOARD_SIZE + p.x;
export const cellToPoint = (c: number): Point => ({ x: c % BOARD_SIZE, y: Math.floor(c / BOARD_SIZE) });

/** 网络上的一步：防点个数、防点（每个 4 字节，棋盘上的方向）、注释 */
export function encodeAnswer(moves: readonly StepMove[], note: string): Uint8Array {
  const text = new TextEncoder().encode(note);
  const out = new Uint8Array(1 + moves.length * 4 + text.length);
  out[0] = moves.length;
  out.set(packStep(moves, [0]), 1);
  out.set(text, 1 + moves.length * 4);
  return out;
}

export function decodeAnswer(bytes: Uint8Array): { moves: StepMove[]; note: string } {
  const end = 1 + (bytes[0] ?? 0) * 4;
  if (bytes.length < end) throw new Error('没有收全');
  return { moves: readStep(bytes.subarray(1, end)), note: new TextDecoder().decode(bytes.subarray(end)) };
}

/** 局面写进网址：每手两位十六进制，按下的次序 */
export const cellsToHex = (cells: readonly number[]): string => cells.map((c) => c.toString(16).padStart(2, '0')).join('');

/** 读网址里的局面；格式不对、有重复的点是 null */
export function hexToCells(s: string): number[] | null {
  if (!/^([0-9a-f]{2}){3,225}$/.test(s)) return null;
  const cells = s.match(/../g)!.map((x) => parseInt(x, 16));
  return cells.every((c) => c < CELLS) && new Set(cells).size === cells.length ? cells : null;
}
