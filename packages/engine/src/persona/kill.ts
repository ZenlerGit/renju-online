import { getRule, otherStone, positionToBoard, type Board, type Position, type RuleSet, type Stone } from '@renju/core';
import { RAYS } from './net.ts';

/**
 * 看杀：连续冲四（和 vcf.ts 判得一样）和冲四活三连着走的杀，直接在格子数组上算，能放在服务器上跑。只用于连五赢的规则。
 * 活三的杀是简化的：对方只在这条线上挡（能让这条线成四的点都算挡点），不算对方先冲四再挡；对方自己有连续冲四就不算杀。
 */
export class Kill {
  private readonly rule: RuleSet;
  private readonly board: Board;
  /** 0 空、1 黑、2 白、3 棋盘外（第 226 格） */
  private readonly grid = new Uint8Array(226);
  private readonly exact: boolean;
  private budget = 0;
  /** 算到这个时刻（performance.now）就停，当作没看到 */
  private deadline = Infinity;

  constructor(pos: Position) {
    this.rule = getRule(pos.rule);
    this.board = positionToBoard(pos);
    this.exact = pos.rule === 'renju';
    this.grid[225] = 3;
    for (const s of pos.stones) this.grid[s.y * 15 + s.x] = s.stone === 'black' ? 1 : 2;
  }

  put(c: number, s: Stone): void {
    this.grid[c] = s === 'black' ? 1 : 2;
    this.board.place(c % 15, Math.floor(c / 15), s);
  }

  take(c: number): void {
    this.grid[c] = 0;
    this.board.remove(c % 15, Math.floor(c / 15));
  }

  legal(c: number, s: Stone): boolean {
    return !this.grid[c] && !this.rule.forbidden(this.board, c % 15, Math.floor(c / 15), s);
  }

  /** 在空格 c 下 v，在方向 d 上能不能成五 */
  private fiveOn(c: number, v: number, d: number): boolean {
    const at = c * 32 + d * 8;
    let run = 1;
    for (let i = 4; i < 8 && this.grid[RAYS[at + i]!] === v; i++) run++;
    for (let i = 3; i >= 0 && this.grid[RAYS[at + i]!] === v; i--) run++;
    return this.exact && v === 1 ? run === 5 : run >= 5;
  }

  /** s 的成五点 */
  fives(s: Stone): number[] {
    const v = s === 'black' ? 1 : 2;
    const out: number[] = [];
    for (let c = 0; c < 225; c++) if (!this.grid[c] && [0, 1, 2, 3].some((d) => this.fiveOn(c, v, d))) out.push(c);
    return out;
  }

  /** c 旁边方向 d 上有几个 v */
  private near(c: number, v: number, d: number): number {
    const at = c * 32 + d * 8;
    let n = 0;
    for (let i = 0; i < 8; i++) if (this.grid[RAYS[at + i]!] === v) n++;
    return n;
  }

  /** c 上已经是 v：方向 d 上的成五点 */
  private fivesOn(c: number, v: number, d: number, out: number[]): void {
    const at = c * 32 + d * 8;
    for (let i = 0; i < 8; i++) {
      const f = RAYS[at + i]!;
      if (!this.grid[f] && this.fiveOn(f, v, d) && !out.includes(f)) out.push(f);
    }
  }

  /** s 下在 c 以后，同一条线上新成的成五点 */
  private after(c: number, s: Stone): number[] {
    const v = s === 'black' ? 1 : 2;
    const out: number[] = [];
    for (let d = 0; d < 4; d++) {
      if (this.near(c, v, d) < 3) continue;
      this.grid[c] = v;
      this.fivesOn(c, v, d, out);
      this.grid[c] = 0;
    }
    return out;
  }

  /** c 上已经是 v：方向 d 上成的活三，返回对方的挡点（这条线上能让 v 成四的点），没有活三返回空 */
  private threeOn(c: number, v: number, d: number): number[] {
    if (this.near(c, v, d) < 2) return [];
    const at = c * 32 + d * 8;
    const here: number[] = [];
    let open = false;
    for (let i = 0; i < 8; i++) {
      const e = RAYS[at + i]!;
      if (this.grid[e]) continue;
      this.grid[e] = v;
      const f: number[] = [];
      this.fivesOn(e, v, d, f);
      this.grid[e] = 0;
      if (f.length) here.push(e);
      if (f.length > 1) open = true;
    }
    return open ? here : [];
  }

  /** s 下在 c（已经下了）以后成的活三，四个方向的挡点合在一起 */
  private threeBlocks(c: number, s: Stone): number[] {
    const v = s === 'black' ? 1 : 2;
    return [...new Set([0, 1, 2, 3].flatMap((d) => this.threeOn(c, v, d)))];
  }

  /** s 下在 c 能不能冲四或成活三（先手） */
  forcing(c: number, s: Stone): { four: boolean; three: boolean } {
    if (this.after(c, s).length) return { four: true, three: false };
    const v = s === 'black' ? 1 : 2;
    if (![0, 1, 2, 3].some((d) => this.near(c, v, d) >= 2)) return { four: false, three: false };
    this.grid[c] = v;
    const three = this.threeBlocks(c, s).length > 0;
    this.grid[c] = 0;
    return { four: false, three };
  }

  /** s 在 c 冲的四是不是白冲：只有一条线成四，没同时成活三，也没占掉对方冲四、活三的点 */
  idleFour(c: number, s: Stone): boolean {
    const v = s === 'black' ? 1 : 2;
    this.grid[c] = v;
    let fours = 0;
    let three = false;
    for (let d = 0; d < 4; d++) {
      const f: number[] = [];
      if (this.near(c, v, d) >= 3) this.fivesOn(c, v, d, f);
      if (f.length) fours += f.length;
      else if (this.threeOn(c, v, d).length) three = true;
    }
    this.grid[c] = 0;
    if (fours !== 1 || three) return false;
    const foe = this.forcing(c, otherStone(s));
    return !foe.four && !foe.three;
  }

  /**
   * 轮到 me 走，是不是怎么走都输：now 是对方下一手就成五、挡不住，soon 是挡不住对方的连续冲四（四三之类）。
   * 算不完、拿不准都当没输（null）。最多算 ms 毫秒
   */
  lost(me: Stone, ms: number): 'now' | 'soon' | null {
    const foe = otherStone(me);
    const end = performance.now() + ms;
    if (this.fives(me).length) return null;
    const must = this.fives(foe);
    if (must.length > 1 || (must.length && !this.legal(must[0]!, me))) return 'now';
    const wins = (s: Stone) => this.find(s, 6, 600, end - performance.now()) !== null;
    if (wins(me) || (!must.length && !wins(foe))) return null;
    for (let c = 0; c < 225; c++) {
      if (must.length ? must[0] !== c : !this.legal(c, me)) continue;
      this.put(c, me);
      const four = this.fives(me);
      // 冲四只是拖一手：对方挡完还有杀就不算躲开
      const block = four.length === 1 && this.legal(four[0]!, foe) ? four[0]! : -1;
      if (block >= 0) this.put(block, foe);
      const safe = !wins(foe);
      if (block >= 0) this.take(block);
      this.take(c);
      if (safe || performance.now() > end) return null;
    }
    return 'soon';
  }

  /** a 先走，最多冲 depth 次能不能赢；返回第一手，看不到返回 null。budget 是最多看几个局面，最多算 ms 毫秒 */
  find(a: Stone, depth: number, budget: number, ms = Infinity): number | null {
    this.budget = budget;
    this.deadline = performance.now() + ms;
    const found = this.search(a, depth);
    this.deadline = Infinity;
    return found;
  }

  /** 到点了：当作看不到，后面也不再算 */
  private late(): boolean {
    if (this.deadline === Infinity || performance.now() <= this.deadline) return this.budget < 0;
    this.budget = -1;
    return true;
  }

  /** a 先走，冲四、活三连着走，最多 depth 手能不能赢；返回第一手。最多算 ms 毫秒 */
  findThreat(a: Stone, depth: number, budget: number, ms: number): number | null {
    this.budget = budget;
    this.deadline = performance.now() + ms;
    const found = this.threat(a, depth);
    this.deadline = Infinity;
    return found;
  }

  private search(a: Stone, depth: number): number | null {
    if (depth <= 0 || --this.budget < 0) return null;
    const win = this.fives(a)[0];
    if (win !== undefined) return win;
    const d = otherStone(a);
    const must = this.fives(d);
    if (must.length > 1) return null;
    for (let c = 0; c < 225; c++) {
      if (this.grid[c] || (must.length && must[0] !== c)) continue;
      if (this.fourWins(c, a, d, () => this.search(a, depth - 1) !== null)) return c;
      if (this.late()) return null;
    }
    return null;
  }

  /** a 在 c 冲四，对方挡完以后 next() 能不能赢 */
  private fourWins(c: number, a: Stone, d: Stone, next: () => boolean): boolean {
    const five = this.after(c, a);
    if (!five.length || !this.legal(c, a)) return false;
    this.put(c, a);
    let ok = five.length > 1;
    if (!ok) {
      const block = five[0]!;
      if (!this.legal(block, d)) ok = true;
      else if (![0, 1, 2, 3].some((k) => this.fiveOn(block, d === 'black' ? 1 : 2, k))) {
        this.put(block, d);
        ok = next();
        this.take(block);
      }
    }
    this.take(c);
    return ok;
  }

  /** 对方 d 有没有连续冲四；用掉的局面数从 budget 里扣 */
  private counter(d: Stone): boolean {
    const left = this.budget;
    this.budget = 60;
    const found = this.search(d, 6) !== null;
    this.budget = left - (60 - Math.max(0, this.budget));
    return found;
  }

  private threat(a: Stone, depth: number): number | null {
    if (depth <= 0 || --this.budget < 0 || this.late()) return null;
    const win = this.fives(a)[0];
    if (win !== undefined) return win;
    const d = otherStone(a);
    const must = this.fives(d);
    if (must.length > 1) return null;
    const v = a === 'black' ? 1 : 2;
    // 先试冲四
    for (let c = 0; c < 225; c++) {
      if (this.grid[c] || (must.length && must[0] !== c)) continue;
      if (this.fourWins(c, a, d, () => this.threat(a, depth - 1) !== null)) return c;
      if (this.late()) return null;
    }
    // 再试活三：对方每个挡点挡完都还能赢才算
    for (let c = 0; c < 225; c++) {
      if (this.grid[c] || (must.length && must[0] !== c) || ![0, 1, 2, 3].some((k) => this.near(c, v, k) >= 2)) continue;
      this.grid[c] = v;
      const blocks = this.threeBlocks(c, a);
      this.grid[c] = 0;
      if (!blocks.length || !this.legal(c, a)) continue;
      this.put(c, a);
      let ok = !this.counter(d);
      for (const b of blocks) {
        if (!ok || this.late()) break;
        if (!this.legal(b, d)) continue;
        this.put(b, d);
        ok = this.threat(a, depth - 1) !== null;
        this.take(b);
      }
      this.take(c);
      if (ok && this.budget >= 0) return c;
      if (this.late()) return null;
    }
    return null;
  }
}
