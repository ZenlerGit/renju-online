/**
 * 看棋形猜真人会下哪：每个空点看四个方向各 9 格的棋形，加上离前几手的远近，算出一个分，分高的真人更常下。
 * 从真人对局学来，水平是输入的一项：同一份模型能像新手也能像高手那样选点。训练在仓库外，这里只负责算。
 */

const N = 15;
const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
/** 离一手的远近有几档，看前几手 */
export const FAR = 29;
export const BACK = 3;
/** 离天元的远近几档，只在前几手有用 */
export const MID = 8;
export const MID_PLIES = 8;

/** 8 格的棋形倒过来读是同一个，都取小的那个 */
const CANON = (() => {
  const t = new Uint16Array(65536);
  for (let c = 0; c < 65536; c++) {
    let r = 0;
    for (let i = 0; i < 8; i++) r |= ((c >> (2 * i)) & 3) << (2 * (7 - i));
    t[c] = Math.min(c, r);
  }
  return t;
})();

/** 每个格子四个方向上旁边 8 格的编号（从 -4 到 4，不含自己），棋盘外是 225 */
export const RAYS = (() => {
  const t = new Uint8Array(225 * 32);
  for (let c = 0; c < 225; c++) {
    DIRS.forEach(([dx, dy], d) => {
      let i = 0;
      for (let k = -4; k <= 4; k++) {
        if (!k) continue;
        const x = (c % N) + dx * k;
        const y = Math.floor(c / N) + dy * k;
        t[c * 32 + d * 8 + i++] = x >= 0 && y >= 0 && x < N && y < N ? y * N + x : 225;
      }
    });
  }
  return t;
})();

const FAR_OF = (() => {
  const t = new Uint8Array(225 * 225);
  for (let a = 0; a < 225; a++) {
    for (let b = 0; b < 225; b++) {
      const dx = Math.abs((a % N) - (b % N));
      const dy = Math.abs(Math.floor(a / N) - Math.floor(b / N));
      const hi = Math.max(dx, dy);
      const lo = Math.min(dx, dy);
      t[a * 225 + b] = hi > 6 ? 28 : (hi * (hi + 1)) / 2 + lo;
    }
  }
  return t;
})();

/** 一个局面里要打分的空点，和它们的特征 */
export interface Spots {
  cells: Uint8Array;
  n: number;
  /** 每个点四个棋形 */
  shapes: Uint16Array;
  /** 每个点离前 BACK 手的远近 */
  far: Uint8Array;
  mid: Uint8Array;
}

export const newSpots = (): Spots => ({ cells: new Uint8Array(225), n: 0, shapes: new Uint16Array(900), far: new Uint8Array(225 * BACK), mid: new Uint8Array(225) });

/** 空格 0、轮到走的一方 1、对方 2、棋盘外 3；board 要有 226 格，最后一格放 3。moves 是下过的格子，按先后 */
export function readSpots(board: Uint8Array, moves: ArrayLike<number>, count: number, s: Spots): Spots {
  let n = 0;
  for (let c = 0; c < 225; c++) {
    if (board[c]) continue;
    let near = false;
    const at = n * 4;
    for (let d = 0; d < 4; d++) {
      const r = c * 32 + d * 8;
      let code = 0;
      for (let i = 0; i < 8; i++) {
        const v = board[RAYS[r + i]!]!;
        code |= v << (2 * i);
        if (i > 1 && i < 6 && (v === 1 || v === 2)) near = true;
      }
      s.shapes[at + d] = CANON[code]!;
    }
    if (!near) {
      // 斜日字的位置不在四条线上，也算旁边
      const x = c % N;
      const y = Math.floor(c / N);
      for (const [dx, dy] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] as const) {
        const a = x + dx;
        const b = y + dy;
        if (a >= 0 && b >= 0 && a < N && b < N && board[b * N + a]) near = true;
      }
      if (!near) continue;
    }
    s.cells[n] = c;
    for (let k = 0; k < BACK; k++) s.far[n * BACK + k] = count > k ? FAR_OF[c * 225 + moves[count - 1 - k]!]! : 28;
    s.mid[n] = count < MID_PLIES ? Math.max(Math.abs((c % N) - 7), Math.abs(Math.floor(c / N) - 7)) : 7;
    n++;
  }
  s.n = n;
  return s;
}

/** 一方的权重；棋形按 index 找到第几行，0 行是没见过的 */
export interface SideNet {
  index: Uint16Array;
  /** 每个棋形的分、随水平变的分、向量 */
  flat: Float32Array;
  slope: Float32Array;
  vec: Float32Array;
  far: Float32Array;
  mid: Float32Array;
  /** 向量加完以后：偏置、随水平变的偏置、出去的权重；向量多长看 out 的长度 */
  bias: Float32Array;
  tilt: Float32Array;
  out: Float32Array;
}

/** 给每个点打分，写进 to；skill 0 是中等水平，±1 约差 200 分 */
export function scoreSpots(net: SideNet, s: Spots, skill: number, to: Float32Array): void {
  const dim = net.out.length;
  const h = new Float32Array(dim);
  for (let i = 0; i < s.n; i++) {
    for (let j = 0; j < dim; j++) h[j] = net.bias[j]! + skill * net.tilt[j]!;
    let sum = net.mid[s.mid[i]!]!;
    for (let k = 0; k < BACK; k++) sum += net.far[k * FAR + s.far[i * BACK + k]!]!;
    for (let d = 0; d < 4; d++) {
      const r = net.index[s.shapes[i * 4 + d]!]!;
      sum += net.flat[r]! + skill * net.slope[r]!;
      for (let j = 0; j < dim; j++) h[j] = h[j]! + net.vec[r * dim + j]!;
    }
    for (let j = 0; j < dim; j++) if (h[j]! > 0) sum += h[j]! * net.out[j]!;
    to[i] = sum;
  }
}

/** 局面好坏的权重：棋形编号和 SideNet 一样，按第几手（每 4 手一格）再加一项 */
export interface ValueNet {
  index: Uint16Array;
  flat: Float32Array;
  vec: Float32Array;
  bias: Float32Array;
  out: Float32Array;
  ply: Float32Array;
}

/** 轮到走的一方（board 里记 1 的）的胜率 0–1；s 是这个局面的 readSpots，count 是已经下了几手 */
export function valueOf(net: ValueNet, s: Spots, count: number): number {
  const dim = net.out.length;
  const h = new Float32Array(dim);
  const k = 1 / Math.max(1, s.n);
  let z = net.ply[Math.min(net.ply.length - 1, count >> 2)]!;
  for (let i = 0; i < s.n * 4; i++) {
    const r = net.index[s.shapes[i]!]!;
    z += net.flat[r]! * k;
    for (let j = 0; j < dim; j++) h[j] = h[j]! + net.vec[r * dim + j]!;
  }
  for (let j = 0; j < dim; j++) {
    const x = net.bias[j]! + h[j]! * k;
    if (x > 0) z += net.out[j]! * x;
  }
  return 1 / (1 + Math.exp(-z));
}
