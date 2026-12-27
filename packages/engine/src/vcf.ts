import { Board, DIRECTIONS, getRule, otherStone, type Point, type RuleId, type RuleSet, type Stone } from '@renju/core';

/**
 * 连续冲四取胜（VCF）求解：进攻方每一手都必须成四（下一手能成五），
 * 防守方只能挡在成五点上；进攻方形成两个成五点（活四、四四）或防守方挡不了（禁手）即胜。
 * 用在残局：判断玩家这步对不对、自动应对、给提示；也用来离线出题。
 */

export class Vcf {
  readonly rule: RuleSet;
  readonly board: Board;
  /** 搜索的节点上限，防止卡住 */
  private budget = 0;

  constructor(rule: RuleId, stones: readonly (Point & { stone: Stone })[], walls: readonly Point[] = []) {
    this.rule = getRule(rule);
    this.board = new Board();
    for (const s of stones) this.board.place(s.x, s.y, s.stone);
    for (const w of walls) this.board.wall(w.x, w.y);
  }

  /** 在 (x,y) 下 s 能不能直接成五（黑棋有禁手时长连不算） */
  winsAt(x: number, y: number, s: Stone): boolean {
    const b = this.board;
    if (!b.isEmpty(x, y)) return false;
    b.place(x, y, s);
    const w = this.rule.isWin(b, x, y, s);
    b.remove(x, y);
    return w;
  }

  /** s 现在所有的成五点 */
  fivePoints(s: Stone): Point[] {
    const out: Point[] = [];
    const b = this.board;
    for (let y = 0; y < b.size; y++) for (let x = 0; x < b.size; x++) if (b.isEmpty(x, y) && this.near(x, y, s) && this.winsAt(x, y, s)) out.push({ x, y });
    return out;
  }

  /** 周围 4 格内有 s 的子（成五点只可能在这里） */
  private near(x: number, y: number, s: Stone): boolean {
    for (const [dx, dy] of DIRECTIONS) for (let k = -4; k <= 4; k++) if (k && this.board.at(x + dx * k, y + dy * k) === s) return true;
    return false;
  }

  /** 在 p 下 s 之后，经过 p 的四条线上的成五点 */
  private fivesThrough(p: Point, s: Stone): Point[] {
    const out: Point[] = [];
    for (const [dx, dy] of DIRECTIONS) {
      for (let k = -4; k <= 4; k++) {
        if (!k) continue;
        const x = p.x + dx * k;
        const y = p.y + dy * k;
        if (this.board.isEmpty(x, y) && this.winsAt(x, y, s) && !out.some((q) => q.x === x && q.y === y)) out.push({ x, y });
      }
    }
    return out;
  }

  /** 能成四的点：下完以后至少有一个成五点 */
  fourMoves(s: Stone): { move: Point; fives: Point[] }[] {
    const b = this.board;
    const out: { move: Point; fives: Point[] }[] = [];
    for (let y = 0; y < b.size; y++) {
      for (let x = 0; x < b.size; x++) {
        if (!b.isEmpty(x, y) || !this.near(x, y, s)) continue;
        if (s === 'black' && this.rule.forbidden(b, x, y, s)) continue;
        b.place(x, y, s);
        const fives = this.fivesThrough({ x, y }, s);
        b.remove(x, y);
        if (fives.length) out.push({ move: { x, y }, fives });
      }
    }
    return out;
  }

  /**
   * attacker 先走，maxDepth 手（进攻方的手数）内能否 VCF 取胜。
   * 返回第一手（直接成五也算一手），找不到返回 null。
   */
  solve(attacker: Stone, maxDepth: number, budget = 200_000): Point | null {
    this.budget = budget;
    return this.search(attacker, maxDepth);
  }

  private search(a: Stone, depth: number): Point | null {
    if (depth <= 0 || --this.budget < 0) return null;
    const d = otherStone(a);
    const myFives = this.fivePoints(a);
    if (myFives.length) return myFives[0]!;
    // 对方已经有成五点：只能先挡，挡的这手也必须成四
    const theirFives = this.fivePoints(d);
    if (theirFives.length > 1) return null;
    const cands = this.fourMoves(a).filter((c) => !theirFives.length || (c.move.x === theirFives[0]!.x && c.move.y === theirFives[0]!.y));
    const b = this.board;
    for (const { move, fives } of cands) {
      b.place(move.x, move.y, a);
      let ok = false;
      if (fives.length >= 2) ok = true;
      else {
        const block = fives[0]!;
        // 防守方是黑、挡的点是禁手：挡不了
        if (d === 'black' && this.rule.forbidden(b, block.x, block.y, d)) ok = true;
        else {
          b.place(block.x, block.y, d);
          // 防守方挡这一下自己成五了：失败
          ok = !this.rule.isWin(b, block.x, block.y, d) && this.search(a, depth - 1) !== null;
          b.remove(block.x, block.y);
        }
      }
      b.remove(move.x, move.y);
      if (ok) return move;
      if (this.budget < 0) return null;
    }
    return null;
  }

  /** 最短几手取胜（逐层加深），maxDepth 内没有返回 0 */
  shortest(attacker: Stone, maxDepth: number, budget = 200_000): number {
    for (let d = 1; d <= maxDepth; d++) if (this.solve(attacker, d, budget)) return d;
    return 0;
  }

  /** 进攻方下 move 之后，防守方唯一的应手（挡成五点）；进攻方已赢或防守方挡不住返回 null */
  reply(move: Point, attacker: Stone): { block: Point | null; attackerWon: boolean } {
    const b = this.board;
    if (this.winsAt(move.x, move.y, attacker)) return { block: null, attackerWon: true };
    b.place(move.x, move.y, attacker);
    const fives = this.fivesThrough(move, attacker);
    const d = otherStone(attacker);
    let res: { block: Point | null; attackerWon: boolean };
    if (fives.length >= 2) res = { block: fives[0]!, attackerWon: true };
    else if (fives.length === 1) {
      const f = fives[0]!;
      res = d === 'black' && this.rule.forbidden(b, f.x, f.y, d) ? { block: null, attackerWon: true } : { block: f, attackerWon: false };
    } else res = { block: null, attackerWon: false };
    b.remove(move.x, move.y);
    return res;
  }
}
