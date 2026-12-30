/**
 * 反向五子棋引擎：谁连成五谁输，每步要守强制着法（规则见 core 的 rules/forced.ts）。
 *
 * 棋形全部用窗口数子得到，落子和提子时只改经过那一格的窗口：
 * - 成五点 = 5 格窗口里 4 颗同色、1 个空的那个空
 * - 能成活四的点 = 6 格窗口两头空、中间 4 格是 3 颗同色 1 个空的那个空；有这样的窗口就是有活三
 * - 能成四的点 = 5 格窗口里 3 颗同色、2 个空的那两个空（这样的窗口叫眠三窗口，活三也算在内）
 *
 * 局面打分 = 每条线上 7 格的棋形分 + 每个 3×3 的棋形分 + 眠三和借冲四造活三的分，全部由自己对弈调出来。
 */

const N = 15;
export const CELLS = N * N;
const DIRS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [1, 1], [1, -1]];

export const LINE_SIZE = 4 ** 7;
export const BOX_SIZE = 3 ** 9;
/** 眠三分：我方、对方各一组，每组按“某个方向上有几个眠三窗口”0–5 */
export const THREE_SIZE = 12;
/** 造活三分：我方、对方各一组，按“有几种冲四能逼对方挡出活三”0–7 */
export const TRAP_SIZE = 16;
export const PHASE_SIZE = 10;
export const LINE_AT = 0;
export const BOX_AT = LINE_AT + LINE_SIZE;
export const THREE_AT = BOX_AT + BOX_SIZE;
export const TRAP_AT = THREE_AT + THREE_SIZE;
export const PHASE_AT = TRAP_AT + TRAP_SIZE;
export const WEIGHT_SIZE = PHASE_AT + PHASE_SIZE;

/** 打分的单位：100 分 = 胜负比的自然对数 1 */
export const SCALE = 100;
export const MATE = 30000;
const MATE_NEAR = MATE - 500;
const EVAL_MAX = 5000;

// ── 窗口表 ──

const w5: number[][] = [];
const w5dir: number[] = [];
const w6: number[][] = [];
const w6dir: number[] = [];
const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;
DIRS.forEach(([dx, dy], d) => {
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      for (const [len, list, dirs] of [[5, w5, w5dir], [6, w6, w6dir]] as const) {
        if (!inside(x + dx * (len - 1), y + dy * (len - 1))) continue;
        list.push(Array.from({ length: len }, (_, k) => (y + dy * k) * N + x + dx * k));
        dirs.push(d);
      }
    }
});
const W5 = Int16Array.from(w5.flat());
const W5DIR = Uint8Array.from(w5dir);
const W6 = Int16Array.from(w6.flat());
const W6DIR = Uint8Array.from(w6dir);

/** 把“每格属于哪些窗口”压成一维：AT[c]..AT[c+1] 是第 c 格的那一段 */
function pack(lists: number[][]): { at: Int32Array; items: Int32Array } {
  const at = new Int32Array(lists.length + 1);
  lists.forEach((l, i) => (at[i + 1] = at[i]! + l.length));
  return { at, items: Int32Array.from(lists.flat()) };
}
const perCell = () => Array.from({ length: CELLS }, (): number[] => []);
const c5 = perCell();
w5.forEach((w, i) => w.forEach((c) => c5[c]!.push(i)));
/** 6 格窗口：编号 × 2，头尾两格再加 1 */
const c6 = perCell();
w6.forEach((w, i) => w.forEach((c, k) => c6[c]!.push(i * 2 + (k === 0 || k === 5 ? 1 : 0))));
const C5 = pack(c5);
const C6 = pack(c6);

/** 打分窗口的底数：7 格线出界的格子记 3，所以离边多远也看得出来 */
const lineBase: number[] = [];
const cl = perCell();
DIRS.forEach(([dx, dy]) => {
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let base = 0;
      for (let k = 0; k < 7; k++) {
        const px = x + dx * (k - 3);
        const py = y + dy * (k - 3);
        if (inside(px, py)) cl[py * N + px]!.push(lineBase.length, 4 ** k);
        else base += 3 * 4 ** k;
      }
      lineBase.push(base);
    }
});
const cb = perCell();
let boxes = 0;
for (let y = 0; y + 2 < N; y++)
  for (let x = 0; x + 2 < N; x++, boxes++) for (let k = 0; k < 9; k++) cb[(y + Math.floor(k / 3)) * N + x + (k % 3)]!.push(boxes, 3 ** k);
const CL = pack(cl);
const CB = pack(cb);
const LINES = lineBase.length;
const BOXES = boxes;

/** 左右对称、旋转后一样的棋形共用一个分：CANON[i] 是这一类的代表 */
export const CANON: Int32Array = (() => {
  const out = Int32Array.from({ length: WEIGHT_SIZE }, (_, i) => i);
  for (let i = 0; i < LINE_SIZE; i++) {
    let r = 0;
    for (let k = 0, v = i; k < 7; k++, v >>= 2) r = r * 4 + (v & 3);
    out[LINE_AT + i] = LINE_AT + Math.min(i, r);
  }
  const maps: number[][] = [];
  for (let t = 0; t < 8; t++) {
    maps.push(
      Array.from({ length: 9 }, (_, k) => {
        let x = k % 3;
        let y = Math.floor(k / 3);
        if (t & 4) x = 2 - x;
        for (let q = 0; q < (t & 3); q++) [x, y] = [2 - y, x];
        return y * 3 + x;
      }),
    );
  }
  const digits = new Array<number>(9);
  for (let i = 0; i < BOX_SIZE; i++) {
    for (let k = 0, v = i; k < 9; k++, v = Math.floor(v / 3)) digits[k] = v % 3;
    let best = i;
    for (const m of maps) {
      let v = 0;
      for (let k = 8; k >= 0; k--) v = v * 3 + digits[m[k]!]!;
      if (v < best) best = v;
    }
    out[BOX_AT + i] = BOX_AT + best;
  }
  return out;
})();

// 置换表用的随机数（固定种子，结果可以重现）
let seed = 0x9e3779b9;
const rnd32 = () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed | 0;
};
const Z1 = Int32Array.from({ length: CELLS * 2 }, rnd32);
const Z2 = Int32Array.from({ length: CELLS * 2 }, rnd32);

/** 窗口的分类清单：0/1 = 黑/白四，2/3 = 黑/白眠三窗口，4/5 = 黑/白活三窗口 */
class Bucket {
  n = 0;
  readonly items: Int16Array;
  readonly pos: Int16Array;
  constructor(size: number) {
    this.items = new Int16Array(size);
    this.pos = new Int16Array(size);
  }
  add(w: number): void {
    this.pos[w] = this.n;
    this.items[this.n++] = w;
  }
  drop(w: number): void {
    const p = this.pos[w]!;
    const last = this.items[--this.n]!;
    this.items[p] = last;
    this.pos[last] = p;
  }
}

/** 0 黑 1 白。棋盘格：0 空 1 黑 2 白 */
export type Side = 0 | 1;

export class ReverseBoard {
  readonly cells = new Uint8Array(CELLS);
  count = 0;
  h1 = 0;
  h2 = 0;
  /** 分别从黑、白的角度看的棋形分合计 */
  readonly acc = new Float64Array(2);
  readonly weights: Float32Array;
  readonly four: readonly [Bucket, Bucket];
  readonly three: readonly [Bucket, Bucket];
  readonly open: readonly [Bucket, Bucket];
  private readonly n5 = new Uint8Array(W5DIR.length);
  private readonly n6 = new Uint8Array(W6DIR.length);
  private readonly ends = new Uint8Array(W6DIR.length);
  /** 从两方角度看的棋形编号：[黑, 白] 交替 */
  private readonly line = new Int32Array(LINES * 2);
  private readonly box = new Int32Array(BOXES * 2);
  private readonly dirCount = new Uint8Array(4);
  private readonly mark = new Int32Array(CELLS);
  private stamp = 0;

  /** weights 要先用 expand 展开 */
  constructor(weights: Float32Array) {
    this.weights = weights;
    const five = () => new Bucket(W5DIR.length);
    this.four = [five(), five()];
    this.three = [five(), five()];
    this.open = [new Bucket(W6DIR.length), new Bucket(W6DIR.length)];
    for (let i = 0; i < LINES; i++) this.line[i * 2] = this.line[i * 2 + 1] = lineBase[i]!;
    let s = 0;
    for (let i = 0; i < LINES; i++) s += weights[LINE_AT + lineBase[i]!]!;
    s += BOXES * weights[BOX_AT]!;
    this.acc.fill(s);
  }

  place(c: number, s: Side): void {
    this.change(c, s, 1);
  }

  remove(c: number, s: Side): void {
    this.change(c, s, -1);
  }

  private change(c: number, s: Side, sign: 1 | -1): void {
    this.cells[c] = sign > 0 ? s + 1 : 0;
    this.count += sign;
    this.h1 ^= Z1[c * 2 + s]!;
    this.h2 ^= Z2[c * 2 + s]!;
    // 数子：低 3 位黑、高 3 位白
    const add = sign * (s ? 8 : 1);
    for (let i = C5.at[c]!, e = C5.at[c + 1]!; i < e; i++) {
      const w = C5.items[i]!;
      const old = this.n5[w]!;
      const now = old + add;
      this.n5[w] = now;
      if (old === 4) this.four[0].drop(w);
      else if (old === 32) this.four[1].drop(w);
      else if (old === 3) this.three[0].drop(w);
      else if (old === 24) this.three[1].drop(w);
      if (now === 4) this.four[0].add(w);
      else if (now === 32) this.four[1].add(w);
      else if (now === 3) this.three[0].add(w);
      else if (now === 24) this.three[1].add(w);
    }
    for (let i = C6.at[c]!, e = C6.at[c + 1]!; i < e; i++) {
      const v = C6.items[i]!;
      const w = v >> 1;
      const oldN = this.n6[w]!;
      const oldE = this.ends[w]!;
      if (v & 1) this.ends[w] = oldE + sign;
      else this.n6[w] = oldN + add;
      if (oldE === 0) {
        if (oldN === 3) this.open[0].drop(w);
        else if (oldN === 24) this.open[1].drop(w);
      }
      if (this.ends[w] === 0) {
        if (this.n6[w] === 3) this.open[0].add(w);
        else if (this.n6[w] === 24) this.open[1].add(w);
      }
    }
    const W = this.weights;
    // 从黑的角度：黑 = 1、白 = 2；从白的角度反过来
    const db = sign * (s ? 2 : 1);
    const dw = sign * (s ? 1 : 2);
    let a0 = 0;
    let a1 = 0;
    for (let i = CL.at[c]!, e = CL.at[c + 1]!; i < e; i += 2) {
      const w = CL.items[i]! * 2;
      const p = CL.items[i + 1]!;
      const b = this.line[w]!;
      const h = this.line[w + 1]!;
      const b2 = b + db * p;
      const h2 = h + dw * p;
      a0 += W[b2]! - W[b]!;
      a1 += W[h2]! - W[h]!;
      this.line[w] = b2;
      this.line[w + 1] = h2;
    }
    for (let i = CB.at[c]!, e = CB.at[c + 1]!; i < e; i += 2) {
      const w = CB.items[i]! * 2;
      const p = CB.items[i + 1]!;
      const b = this.box[w]!;
      const h = this.box[w + 1]!;
      const b2 = b + db * p;
      const h2 = h + dw * p;
      a0 += W[BOX_AT + b2]! - W[BOX_AT + b]!;
      a1 += W[BOX_AT + h2]! - W[BOX_AT + h]!;
      this.box[w] = b2;
      this.box[w + 1] = h2;
    }
    this.acc[0] = this.acc[0]! + a0;
    this.acc[1] = this.acc[1]! + a1;
  }

  /** s 有几种冲四，对方被迫挡的那一子会给对方挡出活三 */
  private traps(s: Side): number {
    const list = this.three[s];
    const opp = s === 0 ? 2 : 1;
    let n = 0;
    for (let i = 0; i < list.n; i++) {
      const at = list.items[i]! * 5;
      let a = -1;
      let b = -1;
      for (let k = 0; k < 5; k++) {
        const c = W5[at + k]!;
        if (this.cells[c] === 0) {
          if (a < 0) a = c;
          else b = c;
        }
      }
      if (this.makesOpen(b, opp, a)) n++;
      if (this.makesOpen(a, opp, b)) n++;
    }
    return n;
  }

  /** stone 下在 c 以后，经过 c 有没有新的活三；not 这格会被对方占住 */
  makesOpen(c: number, stone: number, not: number): boolean {
    const two = stone === 1 ? 2 : 16;
    for (let i = C6.at[c]!, e = C6.at[c + 1]!; i < e; i++) {
      const v = C6.items[i]!;
      if (v & 1) continue;
      const w = v >> 1;
      if (this.n6[w] !== two || this.ends[w] !== 0) continue;
      let hit = false;
      for (let k = 0; k < 6; k++) if (W6[w * 6 + k] === not) hit = true;
      if (!hit) return true;
    }
    return false;
  }

  /** 眠三、造活三、手数这几项的编号（写进 out，返回个数） */
  extras(me: Side, out: Int32Array): number {
    let n = 0;
    for (let who = 0; who < 2; who++) {
      const s = (who === 0 ? me : 1 - me) as Side;
      const list = this.three[s];
      this.dirCount.fill(0);
      for (let i = 0; i < list.n; i++) this.dirCount[W5DIR[list.items[i]!]!]!++;
      for (let d = 0; d < 4; d++) out[n++] = THREE_AT + who * 6 + Math.min(5, this.dirCount[d]!);
      out[n++] = TRAP_AT + who * 8 + Math.min(7, this.traps(s));
    }
    out[n++] = PHASE_AT + Math.min(PHASE_SIZE - 1, Math.floor(this.count / 23));
    return n;
  }

  private readonly extra = new Int32Array(16);
  /** 轮到 me 时的打分，正数是 me 好 */
  evaluate(me: Side): number {
    let v = this.acc[me]!;
    const n = this.extras(me, this.extra);
    for (let i = 0; i < n; i++) v += this.weights[this.extra[i]!]!;
    return v > EVAL_MAX ? EVAL_MAX : v < -EVAL_MAX ? -EVAL_MAX : Math.round(v);
  }

  /** 训练用：轮到 me 时用到的全部分数编号（已归并对称） */
  features(me: Side): Int32Array {
    const out = new Int32Array(LINES + BOXES + 16);
    let n = 0;
    for (let i = 0; i < LINES; i++) out[n++] = CANON[this.line[i * 2 + me]!]!;
    for (let i = 0; i < BOXES; i++) out[n++] = CANON[BOX_AT + this.box[i * 2 + me]!]!;
    const tail = out.subarray(n);
    n += this.extras(me, tail);
    return out.subarray(0, n);
  }

  private put(out: Int16Array, n: number, c: number): number {
    if (this.mark[c] === this.stamp) return n;
    this.mark[c] = this.stamp;
    out[n] = c;
    return n + 1;
  }

  /** s 的成五点 */
  fives(s: Side, out: Int16Array): number {
    this.stamp++;
    let n = 0;
    const list = this.four[s];
    for (let i = 0; i < list.n; i++) {
      const at = list.items[i]! * 5;
      for (let k = 0; k < 5; k++) if (this.cells[W5[at + k]!] === 0) n = this.put(out, n, W5[at + k]!);
    }
    return n;
  }

  /** s 能走成活四的点 */
  openFours(s: Side, out: Int16Array): number {
    this.stamp++;
    let n = 0;
    const list = this.open[s];
    for (let i = 0; i < list.n; i++) {
      const at = list.items[i]! * 6;
      for (let k = 1; k < 5; k++) if (this.cells[W6[at + k]!] === 0) n = this.put(out, n, W6[at + k]!);
    }
    return n;
  }

  /** me 挡对方活三的点，加上 me 能成四的点；对方没有活三时别用 */
  answers(me: Side, out: Int16Array): number {
    this.stamp++;
    let n = 0;
    const list = this.open[1 - me]!;
    for (let i = 0; i < list.n; i++) {
      const wi = list.items[i]!;
      // 同一个活三可能有两个窗口（往两边都能成活四），要占住两个窗口共有的空格才算挡住
      let twin = -1;
      for (let j = 0; j < list.n && twin < 0; j++) if (j !== i && this.sameThree(wi, list.items[j]!)) twin = list.items[j]!;
      for (let k = 0; k < 6; k++) {
        const c = W6[wi * 6 + k]!;
        if (this.cells[c] !== 0) continue;
        if (twin >= 0) {
          let shared = false;
          for (let q = 0; q < 6; q++) if (W6[twin * 6 + q] === c) shared = true;
          if (!shared) continue;
        }
        n = this.put(out, n, c);
      }
    }
    return this.foursInto(me, out, n);
  }

  private sameThree(a: number, b: number): boolean {
    if (W6DIR[a] !== W6DIR[b]) return false;
    let same = 0;
    for (let k = 1; k < 5; k++) {
      const c = W6[a * 6 + k]!;
      if (this.cells[c] === 0) continue;
      for (let q = 1; q < 5; q++) if (W6[b * 6 + q] === c) same++;
    }
    return same === 3;
  }

  private foursInto(me: Side, out: Int16Array, n: number): number {
    const list = this.three[me];
    for (let i = 0; i < list.n; i++) {
      const at = list.items[i]! * 5;
      for (let k = 0; k < 5; k++) if (this.cells[W5[at + k]!] === 0) n = this.put(out, n, W5[at + k]!);
    }
    return n;
  }

  /** me 能成四的点 */
  fours(me: Side, out: Int16Array): number {
    this.stamp++;
    return this.foursInto(me, out, 0);
  }

  /** 按规则的合法点（和 core 的 forcedMoves 一致）；自由时返回 -1 */
  forced(me: Side, out: Int16Array): number {
    const opp = (1 - me) as Side;
    if (this.four[me].n) return this.fives(me, out);
    if (this.four[opp].n) return this.fives(opp, out);
    if (this.open[me].n) return this.openFours(me, out);
    if (this.open[opp].n) return this.answers(me, out);
    return -1;
  }

  /** me 下在 c 会不会自己连五 */
  makesFive(c: number, me: Side): boolean {
    const four = me === 0 ? 4 : 32;
    for (let i = C5.at[c]!, e = C5.at[c + 1]!; i < e; i++) if (this.n5[C5.items[i]!] === four) return true;
    return false;
  }
}

/** 把归并过对称的分数表展开成直接查的表 */
export function expand(weights: ArrayLike<number>): Float32Array {
  return Float32Array.from({ length: WEIGHT_SIZE }, (_, i) => weights[CANON[i]!]!);
}

export interface ReverseResult {
  move: number;
  /** 轮到的一方的分数；绝对值接近 MATE 就是已经算出输赢 */
  score: number;
  /** 正 = 几手内赢，负 = 几手内输 */
  mate?: number;
  depth: number;
  nodes: number;
  pv: number[];
}

const TT_BITS = 18;
const TT_MASK = (1 << TT_BITS) - 1;
const MAX_PLY = 96;
/** 正常深度走完以后，被逼的着法最多再往下跟几手 */
const FORCED_TAIL = -24;
const STOP = Symbol('stop');

export class ReverseEngine {
  readonly board: ReverseBoard;
  private nodes = 0;
  private maxNodes = 0;
  private deadline = 0;
  private readonly key1 = new Int32Array(TT_MASK + 1);
  private readonly key2 = new Int32Array(TT_MASK + 1);
  /** 分数、深度、类型（1 下界 2 上界 3 准确）、着法 */
  private readonly ttScore = new Int16Array(TT_MASK + 1);
  private readonly ttDepth = new Int8Array(TT_MASK + 1);
  private readonly ttKind = new Uint8Array(TT_MASK + 1);
  private readonly ttMove = new Uint8Array(TT_MASK + 1);
  private readonly history = [new Float64Array(CELLS), new Float64Array(CELLS)] as const;
  private readonly killers = new Int16Array(MAX_PLY * 2);
  private readonly moves = Array.from({ length: MAX_PLY }, () => new Int16Array(CELLS));
  private readonly order = Array.from({ length: MAX_PLY }, () => new Float64Array(CELLS));

  /** weights：归并过对称的分数表（训练结果） */
  constructor(weights: ArrayLike<number>) {
    this.board = new ReverseBoard(expand(weights));
  }

  /** 换一局时清空记忆 */
  reset(): void {
    this.key1.fill(0);
    this.key2.fill(0);
    this.ttKind.fill(0);
    this.history[0].fill(0);
    this.history[1].fill(0);
  }

  /** 给 board 当前局面、轮到 me，找一手。棋盘满了返回 move = -1 */
  think(me: Side, limit: { nodes?: number; ms?: number; depth?: number }): ReverseResult {
    this.nodes = 0;
    this.maxNodes = limit.nodes ?? Infinity;
    this.deadline = limit.ms ? performance.now() + limit.ms : Infinity;
    this.killers.fill(-1);
    for (const h of this.history) for (let i = 0; i < CELLS; i++) h[i]! *= 0.25;
    const legal = this.legal(me);
    if (!legal.length) return { move: -1, score: 0, depth: 0, nodes: 0, pv: [] };
    let best: ReverseResult = { move: legal[0]!, score: 0, depth: 0, nodes: 0, pv: [legal[0]!] };
    // 只有一个点能下时不用算，除非调用的人要分数（深度限制）
    const ordered = legal.map((move) => ({ move, score: 0 }));
    for (let depth = 1; depth <= (limit.depth ?? 40); depth++) {
      let done = 0;
      let alpha = -MATE;
      let top = ordered[0]!.move;
      try {
        for (const m of ordered) {
          let v: number;
          if (done === 0) v = this.child(m.move, me, depth, -MATE, MATE, 0);
          else {
            const r = depth >= 3 && done >= 8 ? (done >= 40 ? 2 : 1) : 0;
            v = this.child(m.move, me, depth - r, alpha, alpha + 1, 0);
            if (v > alpha) v = this.child(m.move, me, depth, alpha, MATE, 0);
          }
          m.score = v > alpha ? v : -MATE - done;
          if (v > alpha) {
            alpha = v;
            top = m.move;
            best = { move: top, score: v, depth, nodes: 0, pv: [] };
          }
          done++;
        }
      } catch (e) {
        if (e !== STOP) throw e;
        this.unwind();
        break;
      }
      ordered.sort((a, b) => b.score - a.score);
      if (Math.abs(alpha) >= MATE_NEAR) break;
      if (legal.length === 1 && depth >= 4) break;
    }
    if (Math.abs(best.score) >= MATE_NEAR) best.mate = Math.sign(best.score) * (MATE - Math.abs(best.score));
    best.nodes = this.nodes;
    best.pv = this.line(best.move, me);
    return best;
  }

  /**
   * 让着下的一手：只看棋子旁边两格内的点，每个点看一层，在比最好的差不到 margin 分的里面随便挑一个；看得出会输的不选（除非全都会输）。
   * 棋盘满了返回 -1
   */
  casual(me: Side, margin: number, random: () => number = Math.random): number {
    this.nodes = 0;
    this.maxNodes = Infinity;
    this.deadline = Infinity;
    this.killers.fill(-1);
    const legal = this.legal(me);
    const near = legal.filter((c) => NEAR(this.board.cells, c) > 0);
    const scored = (near.length ? near : legal).map((move) => ({ move, score: this.child(move, me, 1, -MATE, MATE, 0) }));
    if (!scored.length) return -1;
    const best = Math.max(...scored.map((m) => m.score));
    const pool = scored.filter((m) => m.score >= best - margin && (m.score > -MATE_NEAR || best <= -MATE_NEAR));
    return pool[Math.floor(random() * pool.length)]!.move;
  }

  /** 合法点；自由时是全部空点，会自己连五的已经被强制着法管住 */
  legal(me: Side): number[] {
    const buf = this.moves[MAX_PLY - 1]!;
    const n = this.board.forced(me, buf);
    if (n >= 0) return [...buf.subarray(0, n)];
    return this.sorted(me, -1, 0);
  }

  /** 从置换表里抄出后面几手 */
  private line(first: number, me: Side): number[] {
    const out = [first];
    /** 第 i 手是谁下的 */
    const side = (i: number) => (i % 2 ? 1 - me : me) as Side;
    this.board.place(first, me);
    while (out.length < 12) {
      const s = side(out.length);
      const i = this.board.h1 & TT_MASK;
      if (this.ttKind[i] === 0 || this.key1[i] !== this.keyOf(s) || this.key2[i] !== this.board.h2) break;
      const m = this.ttMove[i]!;
      if (this.board.cells[m] !== 0) break;
      out.push(m);
      this.board.place(m, s);
    }
    for (let i = out.length - 1; i >= 0; i--) this.board.remove(out[i]!, side(i));
    return out;
  }

  private readonly path = new Int16Array(MAX_PLY + 1);
  private depthNow = 0;
  /** 中途停下时把试下的子都拿掉 */
  private unwind(): void {
    while (this.depthNow > 0) {
      const v = this.path[--this.depthNow]!;
      this.board.remove(v >> 1, (v & 1) as Side);
    }
  }

  private child(c: number, me: Side, depth: number, alpha: number, beta: number, ply: number): number {
    this.path[this.depthNow++] = c * 2 + me;
    this.board.place(c, me);
    const v = -this.search((1 - me) as Side, depth - 1, -beta, -alpha, ply + 1);
    this.board.remove(c, me);
    this.depthNow--;
    return v;
  }

  private keyOf(me: Side): number {
    return me ? ~this.board.h1 : this.board.h1;
  }

  /** 自由局面的空点，按好坏排好 */
  private sorted(me: Side, hash: number, ply: number): number[] {
    const n = this.free(me, hash, ply);
    return Array.from({ length: n }, (_, i) => this.pick(ply, i, n));
  }

  /** 自由局面的空点和每个点的好坏（没排好，用 pick 一个个取） */
  private free(me: Side, hash: number, ply: number): number {
    const b = this.board;
    const out = this.moves[ply]!;
    const val = this.order[ply]!;
    const h = this.history[me];
    let n = 0;
    for (let c = 0; c < CELLS; c++) {
      if (b.cells[c] !== 0) continue;
      let v = h[c]! + NEAR(b.cells, c);
      if (c === hash) v = 1e12;
      else if (c === this.killers[ply * 2]) v += 1e9;
      else if (c === this.killers[ply * 2 + 1]) v += 5e8;
      val[n] = v;
      out[n++] = c;
    }
    return n;
  }

  /** 把第 i 个以后分最高的换到第 i 个。多数时候只试前几个，不用整排排好 */
  private pick(ply: number, i: number, n: number): number {
    const out = this.moves[ply]!;
    const val = this.order[ply]!;
    let k = i;
    for (let j = i + 1; j < n; j++) if (val[j]! > val[k]!) k = j;
    const c = out[k]!;
    out[k] = out[i]!;
    out[i] = c;
    const v = val[k]!;
    val[k] = val[i]!;
    val[i] = v;
    return c;
  }

  /** 被逼时的着法排序：先试记住的，再试能让对方挡出活三的冲四 */
  private rank(me: Side, n: number, hash: number, ply: number): void {
    const out = this.moves[ply]!;
    const val = this.order[ply]!;
    const h = this.history[me];
    for (let i = 0; i < n; i++) {
      const c = out[i]!;
      const v = c === hash ? 1e12 : h[c]! + (this.trapFour(c, me) ? 1e9 : 0);
      let j = i;
      while (j > 0 && val[j - 1]! < v) {
        val[j] = val[j - 1]!;
        out[j] = out[j - 1]!;
        j--;
      }
      val[j] = v;
      out[j] = c;
    }
  }

  /** c 冲四以后，对方挡的那一子会给他自己挡出活三 */
  private trapFour(c: number, me: Side): boolean {
    const b = this.board;
    const list = b.three[me];
    for (let i = 0; i < list.n; i++) {
      const at = list.items[i]! * 5;
      let mine = false;
      let other = -1;
      for (let k = 0; k < 5; k++) {
        const q = W5[at + k]!;
        if (q === c) mine = true;
        else if (b.cells[q] === 0) other = q;
      }
      if (mine && b.makesOpen(other, me === 0 ? 2 : 1, c)) return true;
    }
    return false;
  }

  private search(me: Side, depth: number, alpha: number, beta: number, ply: number): number {
    if (++this.nodes >= this.maxNodes || ((this.nodes & 255) === 0 && performance.now() >= this.deadline)) throw STOP;
    const b = this.board;
    if (b.count >= CELLS) return 0;
    const opp = (1 - me) as Side;
    // 自己有四：这手必须连五
    if (b.four[me].n) return -(MATE - ply - 1);
    const blockFour = b.four[opp].n > 0;
    // 自己有活三、对方没有四：走成活四，对方堵一头，另一头只能自己连五
    if (!blockFour && b.open[me].n) return b.count + 3 > CELLS ? 0 : -(MATE - ply - 3);
    if (ply >= MAX_PLY - 2) return b.evaluate(me);

    // 赢的手数再快也快不过下一手
    if (beta > MATE - ply - 2) {
      beta = MATE - ply - 2;
      if (alpha >= beta) return beta;
    }
    const slot = b.h1 & TT_MASK;
    const key = this.keyOf(me);
    let hash = -1;
    if (this.ttKind[slot] !== 0 && this.key1[slot] === key && this.key2[slot] === b.h2) {
      hash = this.ttMove[slot]!;
      if (this.ttDepth[slot]! >= depth) {
        let v = this.ttScore[slot]!;
        if (v >= MATE_NEAR) v -= ply;
        else if (v <= -MATE_NEAR) v += ply;
        const kind = this.ttKind[slot]!;
        if (kind === 3 || (kind === 1 && v >= beta) || (kind === 2 && v <= alpha)) return v;
      }
    }

    const threat = !blockFour && b.open[opp].n > 0;
    const buf = this.moves[ply]!;
    let n: number;
    let best = -MATE;
    const start = alpha;
    let quiet = false;
    if (blockFour) {
      n = b.fives(opp, buf);
      if (n > 1) this.rank(me, n, hash, ply);
    } else if (threat) {
      if (depth <= FORCED_TAIL) return b.evaluate(me);
      n = b.answers(me, buf);
      this.rank(me, n, hash, ply);
    } else if (depth <= 0) {
      // 局面平静了：可以停在这里打分，也可以试试能逼对方挡出活三的冲四
      best = b.evaluate(me);
      if (best >= beta || depth <= FORCED_TAIL) return best;
      if (best > alpha) alpha = best;
      n = b.fours(me, buf);
      let k = 0;
      for (let i = 0; i < n; i++) if (this.trapFour(buf[i]!, me)) buf[k++] = buf[i]!;
      n = k;
    } else {
      quiet = true;
      n = this.free(me, hash, ply);
    }

    let bestMove = -1;
    // 只有一个点能挡时不算深度
    const next = blockFour && n === 1 ? depth + 1 : depth;
    const enough = depth === 1 ? 14 : depth === 2 ? 24 : depth === 3 ? 40 : CELLS;
    for (let i = 0; i < n; i++) {
      // 浅的地方只看排在前面的点，除非前面的全都会输
      if (quiet && i >= enough && best > -MATE_NEAR) break;
      const c = quiet ? this.pick(ply, i, n) : buf[i]!;
      let v: number;
      if (i === 0) v = this.child(c, me, next, alpha, beta, ply);
      else {
        let r = 0;
        if (quiet && depth >= 2 && i >= 5) r = i >= 24 ? 2 : 1;
        if (quiet && depth >= 5 && i >= 12) r++;
        v = this.child(c, me, next - r, alpha, alpha + 1, ply);
        if (r && v > alpha) v = this.child(c, me, next, alpha, alpha + 1, ply);
        if (v > alpha && v < beta) v = this.child(c, me, next, alpha, beta, ply);
      }
      if (v > best) {
        best = v;
        bestMove = c;
        if (v > alpha) alpha = v;
        if (alpha >= beta) {
          if (quiet) {
            this.history[me][c]! += Math.max(1, depth * depth);
            if (this.killers[ply * 2] !== c) {
              this.killers[ply * 2 + 1] = this.killers[ply * 2]!;
              this.killers[ply * 2] = c;
            }
          }
          break;
        }
      }
    }
    if (bestMove >= 0) {
      this.key1[slot] = key;
      this.key2[slot] = b.h2;
      this.ttMove[slot] = bestMove;
      this.ttDepth[slot] = Math.max(-100, depth);
      this.ttScore[slot] = best >= MATE_NEAR ? best + ply : best <= -MATE_NEAR ? best - ply : best;
      this.ttKind[slot] = best >= beta ? 1 : best > start ? 3 : 2;
    }
    return best;
  }
}

/** 离已有的子近的先试 */
const AROUND = perCell();
for (let c = 0; c < CELLS; c++)
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) if ((dx || dy) && inside((c % N) + dx, Math.floor(c / N) + dy)) AROUND[c]!.push(c + dy * N + dx);
const RING = pack(AROUND);
function NEAR(cells: Uint8Array, c: number): number {
  let v = 0;
  for (let i = RING.at[c]!, e = RING.at[c + 1]!; i < e; i++) if (cells[RING.items[i]!] !== 0) v++;
  return v * 0.1;
}
