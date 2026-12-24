import type { BoardSize, FunPosition, Point, Stone } from '@renju/core';

/**
 * 趣味 VCF 出题：棋子的位置定死，只配黑白，让黑先（有禁）只剩一种连续冲四的杀法，再尽量用上更多棋子。
 * 「一种」指所有赢法最后落成同一个局面，冲四的先后可以换。
 */

export const MAKE_MIN = 16;
export const MAKE_MAX = 240;

export interface FunBest {
  stones: (Point & { stone: Stone })[];
  /** 黑棋几手赢 */
  moves: number;
  /** 组成过四的原有黑子 */
  used: number;
  score: number;
}

const DIRS = [[1, 0], [0, 1], [1, 1], [-1, 1]] as const;
const BLACK = 0;
const WHITE = 1;
type Side = 0 | 1;

/** 会增删的下标列表：O(1) 加、删、遍历 */
class Bag {
  readonly items: Int32Array;
  private readonly pos: Int32Array;
  n = 0;
  constructor(size: number) {
    this.items = new Int32Array(size);
    this.pos = new Int32Array(size);
  }
  add(i: number): void {
    this.pos[i] = this.n;
    this.items[this.n++] = i;
  }
  del(i: number): void {
    const last = this.items[--this.n]!;
    const p = this.pos[i]!;
    this.items[p] = last;
    this.pos[last] = p;
  }
}

/** 增量记着每个「连续五格」里黑白各几颗的棋盘；格子值 0 空、1 黑、2 白 */
export class FunSolver {
  readonly w: number;
  readonly cells: Int8Array;
  /** windows[i] 是第 i 个连续五格 */
  readonly windows: number[][] = [];
  private readonly through: number[][];
  private readonly count: [Int8Array, Int8Array];
  /** 只有一方的子、正好三颗 / 四颗的五格 */
  readonly threes: [Bag, Bag];
  readonly fours: [Bag, Bag];
  /** 已经连五的五格数 */
  readonly done: [number, number] = [0, 0];
  /** 每格每个方向前后各六格；界外是 -1 */
  private readonly rays: Int32Array[] = [];
  private readonly zobrist: [Float64Array, Float64Array, Float64Array, Float64Array];
  private h1 = 0;
  private h2 = 0;

  constructor({ w, h }: BoardSize) {
    this.w = w;
    const n = w * h;
    this.cells = new Int8Array(n);
    this.through = Array.from({ length: n }, () => []);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (const [dx, dy] of DIRS) {
          this.rays.push(Int32Array.from({ length: 13 }, (_, k) => {
            const X = x + (k - 6) * dx;
            const Y = y + (k - 6) * dy;
            return X < 0 || Y < 0 || X >= w || Y >= h ? -1 : Y * w + X;
          }));
          const ex = x + 4 * dx;
          if (ex < 0 || ex >= w || y + 4 * dy >= h) continue;
          const id = this.windows.length;
          const win = [0, 1, 2, 3, 4].map((k) => (y + k * dy) * w + x + k * dx);
          this.windows.push(win);
          for (const c of win) this.through[c]!.push(id);
        }
      }
    }
    const m = this.windows.length;
    this.count = [new Int8Array(m), new Int8Array(m)];
    this.threes = [new Bag(m), new Bag(m)];
    this.fours = [new Bag(m), new Bag(m)];
    const rand = (bits: number) => Float64Array.from({ length: n }, () => Math.floor(Math.random() * 2 ** bits));
    this.zobrist = [rand(26), rand(26), rand(27), rand(27)];
  }

  private tally(i: number, on: boolean): void {
    const b = this.count[0][i]!;
    const w = this.count[1][i]!;
    if (b && w) return;
    const s: Side = w ? WHITE : BLACK;
    const k = w || b;
    if (k === 3) on ? this.threes[s].add(i) : this.threes[s].del(i);
    else if (k === 4) on ? this.fours[s].add(i) : this.fours[s].del(i);
    else if (k === 5) this.done[s] += on ? 1 : -1;
  }

  private change(c: number, s: Side, by: 1 | -1): void {
    this.cells[c] = by === 1 ? s + 1 : 0;
    this.h1 ^= this.zobrist[s]![c]!;
    this.h2 ^= this.zobrist[s + 2]![c]!;
    for (const i of this.through[c]!) {
      this.tally(i, false);
      this.count[s][i]! += by;
      this.tally(i, true);
    }
  }
  put(c: number, s: Side): void {
    this.change(c, s, 1);
  }
  take(c: number): void {
    this.change(c, (this.cells[c]! - 1) as Side, -1);
  }
  key(): number {
    return this.h1 * 2 ** 27 + this.h2;
  }

  /** c 已放黑：这条线上经过 c 的黑子从第几格到第几格 */
  private run(ray: Int32Array): [number, number] {
    let i = 6;
    let j = 6;
    while (i > 0 && this.cells[ray[i - 1]!] === 1) i--;
    while (j < 12 && this.cells[ray[j + 1]!] === 1) j++;
    return [i, j];
  }
  /** 黑下空格 c 是不是正好连五 */
  private blackFive(c: number): boolean {
    this.cells[c] = 1;
    let five = false;
    for (let d = 0; d < 4 && !five; d++) {
      const [i, j] = this.run(this.rays[c * 4 + d]!);
      five = j - i === 4;
    }
    this.cells[c] = 0;
    return five;
  }
  /** c 已放黑：这个方向上经过 c 有几个四，是不是活四 */
  private foursAt(c: number, d: number): { n: number; open: boolean } {
    const ray = this.rays[c * 4 + d]!;
    const [i, j] = this.run(ray);
    const at: number[] = [];
    for (let k = 2; k <= 10; k++) {
      const q = ray[k]!;
      if (q < 0 || this.cells[q]) continue;
      this.cells[q] = 1;
      const [a, b] = this.run(this.rays[q * 4 + d]!);
      this.cells[q] = 0;
      if (b - a === 4 && k + a - 6 <= 6 && k + b - 6 >= 6) at.push(k);
    }
    const open = at.length === 2 && j - i === 3 && at[0] === i - 1 && at[1] === j + 1;
    return { n: open ? 1 : at.length, open };
  }
  /** 黑下空格 c 是不是禁手（正好连五优先） */
  forbidden(c: number, depth = 0): boolean {
    this.cells[c] = 1;
    let five = false;
    let over = false;
    for (let d = 0; d < 4; d++) {
      const [i, j] = this.run(this.rays[c * 4 + d]!);
      if (j - i === 4) five = true;
      else if (j - i > 4) over = true;
    }
    let bad = over && !five;
    if (!five && !over) {
      const fours = [0, 1, 2, 3].map((d) => this.foursAt(c, d).n);
      if (fours.reduce((a, b) => a + b, 0) > 1) bad = true;
      else {
        let threes = 0;
        for (let d = 0; d < 4 && !bad; d++) if (!fours[d] && this.liveThree(c, d, depth) && ++threes > 1) bad = true;
      }
    }
    this.cells[c] = 0;
    return bad;
  }
  private liveThree(c: number, d: number, depth: number): boolean {
    const ray = this.rays[c * 4 + d]!;
    for (let k = 3; k <= 9; k++) {
      const q = ray[k]!;
      if (q < 0 || this.cells[q]) continue;
      this.cells[q] = 1;
      const [i, j] = this.run(this.rays[q * 4 + d]!);
      const ok = j - i === 3 && k + i - 6 <= 6 && k + j - 6 >= 6 && this.foursAt(q, d).open;
      this.cells[q] = 0;
      if (ok && (depth > 6 || !this.forbidden(q, depth + 1))) return true;
    }
    return false;
  }

  /** 一方现有的成五点 */
  fives(s: Side): number[] {
    const out: number[] = [];
    const bag = this.fours[s];
    for (let k = 0; k < bag.n; k++) {
      for (const c of this.windows[bag.items[k]!]!) if (!this.cells[c] && !out.includes(c) && (s === WHITE || this.blackFive(c))) out.push(c);
    }
    return out;
  }
  /** 黑能冲四的点 → 白要挡的点 */
  private rushes(): Map<number, number> {
    const out = new Map<number, number>();
    const bag = this.threes[BLACK];
    for (let k = 0; k < bag.n; k++) {
      const [p, q] = this.windows[bag.items[k]!]!.filter((c) => !this.cells[c]) as [number, number];
      for (const [a, b] of [[p, q], [q, p]] as const) {
        if (out.has(a)) continue;
        this.cells[a] = 1;
        const ok = this.blackFive(b);
        this.cells[a] = 0;
        if (ok) out.set(a, b);
      }
    }
    for (const c of [...out.keys()]) if (this.forbidden(c)) out.delete(c);
    return out;
  }

  /** 走完所有连续冲四的赢法。kinds：最后落成几种不同局面；over：超过 limit 个局面没算完 */
  solve(limit: number, cap: number): { broken: number; over: boolean; kinds: number; path: number[]; deep: number } {
    const broken = this.done[0] || this.done[1] ? 9 : this.fives(BLACK).length + this.fives(WHITE).length;
    if (broken) return { broken, over: false, kinds: 0, path: [], deep: 0 };
    const seen = new Map<number, boolean>();
    const ends = new Map<number, number[]>();
    const line: number[] = [];
    let nodes = 0;
    let over = false;
    let deep = 0;
    const go = (): boolean => {
      if (++nodes > limit) {
        over = true;
        return false;
      }
      deep = Math.max(deep, line.length);
      const threats = this.fives(WHITE);
      if (threats.length > 1) return false;
      const key = this.key();
      const old = seen.get(key);
      if (old !== undefined) return old;
      let win = false;
      for (const [move, block] of this.rushes()) {
        if (threats.length && move !== threats[0]) continue;
        this.put(move, BLACK);
        line.push(move);
        if (this.fives(BLACK).length > 1) {
          if (!ends.has(this.key())) ends.set(this.key(), line.slice());
          win = true;
        } else {
          this.put(block, WHITE);
          line.push(block);
          if (go()) win = true;
          line.pop();
          this.take(block);
        }
        line.pop();
        this.take(move);
        if (over || ends.size > cap) return win;
      }
      seen.set(key, win);
      return win;
    };
    go();
    return { broken: 0, over, kinds: ends.size, path: ends.values().next().value ?? [], deep: deep >> 1 };
  }

  /** 这条杀法里组成过四的原有黑子有几颗 */
  usedBlack(path: readonly number[]): number {
    const init = new Set<number>();
    this.cells.forEach((v, c) => v === 1 && init.add(c));
    const used = new Set<number>();
    path.forEach((c, i) => {
      this.put(c, (i % 2) as Side);
      if (i % 2) return;
      const bag = this.fours[BLACK];
      const five = new Set(this.fives(BLACK));
      for (let k = 0; k < bag.n; k++) {
        const win = this.windows[bag.items[k]!]!;
        if (win.some((q) => five.has(q))) for (const q of win) if (init.has(q)) used.add(q);
      }
    });
    for (let i = path.length - 1; i >= 0; i--) this.take(path[i]!);
    return used.size;
  }
}

/** 一直配色，直到 stop() 为真；每做出更好的一版就回报 */
export function makeFun(size: BoardSize, points: readonly Point[], onBest: (b: FunBest) => void, stop: () => boolean): void {
  const v = new FunSolver(size);
  const cells = points.map((p) => p.y * size.w + p.x);
  const near = (p: number) => cells.filter((q) => Math.max(Math.abs((q % size.w) - (p % size.w)), Math.abs(Math.floor(q / size.w) - Math.floor(p / size.w))) <= 6);
  const around = new Map(cells.map((c) => [c, near(c)]));
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;
  /** 黑子比白子多几颗 */
  let diff = 0;
  const color = (c: number) => (v.cells[c]! - 1) as Side;
  const paint = (c: number, s: Side) => {
    if (v.cells[c]) {
      if (color(c) === s) return;
      v.take(c);
      diff += s ? -1 : 1;
    }
    v.put(c, s);
    diff += s ? -1 : 1;
  };

  interface State {
    score: number;
    one?: { path: number[]; used: number; moves: number };
  }
  const judge = (grow: boolean): State => {
    const uneven = Math.abs(diff) * 0.4;
    const r = v.solve(grow ? 12000 : 3000, grow ? 1 : 5);
    if (r.broken) return { score: -60 - 5 * r.broken };
    if (r.over) return { score: -42 - v.threes[BLACK].n * 0.3 - uneven };
    if (!r.kinds) return { score: -36 + 2 * Math.min(9, r.deep) - uneven };
    if (r.kinds > 1) return { score: -3 - 3 * r.kinds - uneven };
    const used = v.usedBlack(r.path);
    const moves = (r.path.length + 1) >> 1;
    return { score: used * 2 + moves - uneven, one: { path: r.path, used, moves } };
  };

  let best: { score: number; colors: Side[] } | null = null;
  /** 随机改一到三颗的颜色；变好就留，变差按温度偶尔留。grow 时只在唯一解之间走 */
  const step = (cur: State, heat: number, grow: boolean, from: readonly number[]): State => {
    const first = pick(from);
    const n = Math.random() < 0.4 ? 1 : Math.random() < 0.6 ? 2 : 3;
    const old: [number, Side][] = [];
    for (let k = 0; k < n; k++) {
      const c = k ? pick(around.get(first)!) : first;
      old.push([c, color(c)]);
      paint(c, (1 - color(c)) as Side);
    }
    const next = judge(grow);
    if ((!grow || next.one) && (next.score >= cur.score || Math.random() < Math.exp((next.score - cur.score) / heat))) {
      if (next.one && diff === 0 && (!best || next.score > best.score)) {
        best = { score: next.score, colors: cells.map(color) };
        onBest({ stones: points.map((p, i) => ({ x: p.x, y: p.y, stone: best!.colors[i] ? 'white' : 'black' })), moves: next.one.moves, used: next.one.used, score: next.score });
      }
      return next;
    }
    for (const [c, s] of old.reverse()) paint(c, s);
    return cur;
  };

  /** 把整盘配成几乎没有现成的三 */
  const calm = () => {
    const noise = () => v.threes[BLACK].n + v.threes[WHITE].n * 0.3 + (v.fours[BLACK].n + v.fours[WHITE].n + v.done[0] + v.done[1]) * 4 + Math.abs(diff) * 0.3;
    let cur = noise();
    const all = 60000;
    for (let i = 0; i < all && cur > 0.5; i++) {
      const c = pick(cells);
      const s = color(c);
      paint(c, (1 - s) as Side);
      const next = noise();
      if (next <= cur || Math.random() < Math.exp((cur - next) / (0.05 + 1.5 * (1 - i / all)))) cur = next;
      else paint(c, s);
    }
  };

  const ROUND = 45_000;
  while (!stop()) {
    const kept = best as { colors: Side[] } | null;
    if (kept && Math.random() < 0.6) cells.forEach((c, i) => paint(c, kept.colors[i]!));
    else {
      for (const c of cells) paint(c, Math.random() < 0.5 ? BLACK : WHITE);
      calm();
    }
    // 先只在一小块里找出一种杀法，再往外长
    const spot = around.get(pick(cells))!;
    let cur = judge(false);
    for (let k = 0; !cur.one && k < 8000 && !stop(); k++) cur = step(cur, Math.max(0.5, 5 * (1 - k / 5000)), false, spot);
    if (!cur.one) continue;
    const start = Date.now();
    for (let t = 0; t < ROUND && !stop(); t = Date.now() - start) cur = step(cur, 0.3 + 2.2 * (1 - t / ROUND), true, cells);
  }
}

/** 黑先、有禁的一条连续冲四杀法，黑白交替；没有或太复杂算不完返回 null */
export function solveFun({ size, black, white }: FunPosition): Point[] | null {
  const v = new FunSolver(size);
  for (const p of black) v.put(p.y * size.w + p.x, BLACK);
  for (const p of white) v.put(p.y * size.w + p.x, WHITE);
  const { path } = v.solve(200_000, 0);
  return path.length ? path.map((c) => ({ x: c % size.w, y: Math.floor(c / size.w) })) : null;
}
