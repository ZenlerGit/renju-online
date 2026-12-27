import { getRule, otherStone, positionToBoard, type Board, type Position, type RuleSet, type Stone } from '@renju/core';
import { RAYS } from './net.ts';

/** 看连续冲四：和 vcf.ts 判得一样，直接在格子数组上算，一步只要几毫秒，能放在服务器上跑。只用于连五赢的规则 */
export class Kill {
  private readonly rule: RuleSet;
  private readonly board: Board;
  /** 0 空、1 黑、2 白、3 棋盘外（第 226 格） */
  private readonly grid = new Uint8Array(226);
  private readonly exact: boolean;
  private budget = 0;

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

  /** s 下在 c 以后，同一条线上新成的成五点 */
  private after(c: number, s: Stone): number[] {
    const v = s === 'black' ? 1 : 2;
    const out: number[] = [];
    for (let d = 0; d < 4; d++) {
      const at = c * 32 + d * 8;
      let mine = 0;
      for (let i = 0; i < 8; i++) if (this.grid[RAYS[at + i]!] === v) mine++;
      if (mine < 3) continue;
      this.grid[c] = v;
      for (let i = 0; i < 8; i++) {
        const f = RAYS[at + i]!;
        if (!this.grid[f] && this.fiveOn(f, v, d) && !out.includes(f)) out.push(f);
      }
      this.grid[c] = 0;
    }
    return out;
  }

  /** a 先走，最多冲 depth 次能不能赢；返回第一手，看不到返回 null。budget 是最多看几个局面 */
  find(a: Stone, depth: number, budget: number): number | null {
    this.budget = budget;
    return this.search(a, depth);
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
      const next = this.after(c, a);
      if (!next.length || !this.legal(c, a)) continue;
      this.put(c, a);
      let ok = next.length > 1;
      if (!ok) {
        const block = next[0]!;
        if (!this.legal(block, d)) ok = true;
        else if (![0, 1, 2, 3].some((k) => this.fiveOn(block, d === 'black' ? 1 : 2, k))) {
          this.put(block, d);
          ok = this.search(a, depth - 1) !== null;
          this.take(block);
        }
      }
      this.take(c);
      if (ok) return c;
      if (this.budget < 0) return null;
    }
    return null;
  }
}
