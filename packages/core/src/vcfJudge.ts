import { Board, DIRECTIONS, otherStone, type Point, type Stone } from './board.ts';
import { getRule, type RuleId, type RuleSet } from './rules/index.ts';

/**
 * 残局判题（VCF）：残局页判题与提示、后台上传题目时回放校验答案，用的都是这一份。
 */
export class VcfJudge {
  readonly rule: RuleSet;
  readonly board: Board;
  private budget = 0;

  constructor(rule: RuleId, stones: readonly (Point & { stone: Stone })[], board = new Board()) {
    this.rule = getRule(rule);
    this.board = board;
    for (const s of stones) this.board.place(s.x, s.y, s.stone);
  }

  winsAt(x: number, y: number, s: Stone): boolean {
    const b = this.board;
    if (!b.isEmpty(x, y)) return false;
    b.place(x, y, s);
    const w = this.rule.isWin(b, x, y, s);
    b.remove(x, y);
    return w;
  }

  fivePoints(s: Stone): Point[] {
    const out: Point[] = [];
    const b = this.board;
    for (let y = 0; y < b.size; y++) {
      for (let x = 0; x < b.size; x++) {
        if (b.isEmpty(x, y) && this.reaches(x, y, s, 4) && this.winsAt(x, y, s)) out.push({ x, y });
      }
    }
    return out;
  }

  /** 经过空点 (x,y) 的某个连续五格里，已经有 n 颗 s 的子、没有对方的子：再下几颗才可能成五 */
  private reaches(x: number, y: number, s: Stone, n: number): boolean {
    const b = this.board;
    for (const [dx, dy] of DIRECTIONS) {
      for (let from = -4; from <= 0; from++) {
        let mine = 0;
        for (let k = from; k < from + 5; k++) {
          if (!k) continue;
          const v = b.at(x + dx * k, y + dy * k);
          if (v === s) mine++;
          else if (!b.isEmpty(x + dx * k, y + dy * k)) {
            mine = -1;
            break;
          }
        }
        if (mine >= n) return true;
      }
    }
    return false;
  }

  private fivesThrough(p: Point, s: Stone): Point[] {
    const out: Point[] = [];
    for (const [dx, dy] of DIRECTIONS) {
      for (let k = -4; k <= 4; k++) {
        if (!k) continue;
        const x = p.x + dx * k;
        const y = p.y + dy * k;
        if (this.board.isEmpty(x, y) && this.winsAt(x, y, s) && !out.some((q) => q.x === x && q.y === y)) {
          out.push({ x, y });
        }
      }
    }
    return out;
  }

  fourMoves(s: Stone): { move: Point; fives: Point[] }[] {
    const b = this.board;
    const out: { move: Point; fives: Point[] }[] = [];
    for (let y = 0; y < b.size; y++) {
      for (let x = 0; x < b.size; x++) {
        if (!b.isEmpty(x, y) || !this.reaches(x, y, s, 3)) continue;
        b.place(x, y, s);
        const fives = this.fivesThrough({ x, y }, s);
        b.remove(x, y);
        if (fives.length && !(s === 'black' && this.rule.forbidden(b, x, y, s))) out.push({ move: { x, y }, fives });
      }
    }
    return out;
  }

  solve(attacker: Stone, maxDepth: number, budget = 150_000): Point | null {
    this.budget = budget;
    return this.search(attacker, maxDepth);
  }

  private search(a: Stone, depth: number): Point | null {
    if (depth <= 0 || --this.budget < 0) return null;
    const d = otherStone(a);
    const myFives = this.fivePoints(a);
    if (myFives.length) return myFives[0]!;
    const theirFives = this.fivePoints(d);
    if (theirFives.length > 1) return null;
    const cands = this.fourMoves(a).filter(
      (c) => !theirFives.length || (c.move.x === theirFives[0]!.x && c.move.y === theirFives[0]!.y),
    );
    const b = this.board;
    for (const { move, fives } of cands) {
      b.place(move.x, move.y, a);
      let ok = false;
      if (fives.length >= 2) ok = true;
      else {
        const block = fives[0]!;
        if (d === 'black' && this.rule.forbidden(b, block.x, block.y, d)) ok = true;
        else {
          b.place(block.x, block.y, d);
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

  /**
   * 找一条连续冲四的杀法（不求最短），返回进攻方依次下的点；全部走完都赢不了返回 null。
   * 走过的死路按局面记住，不重复算。
   */
  prove(attacker: Stone): Point[] | null {
    const b = this.board;
    const d = otherStone(attacker);
    const dead = new Set<string>();
    /** 题目之后下的子：进攻方和挡的点各自排好序，次序不同、局面相同的只算一次 */
    const mine: number[] = [];
    const theirs: number[] = [];
    const line: Point[] = [];
    const go = (): boolean => {
      const key = `${[...mine].sort((x, y) => x - y)}/${[...theirs].sort((x, y) => x - y)}`;
      if (dead.has(key)) return false;
      const five = this.fivePoints(attacker)[0];
      if (five) return !!line.push(five);
      const must = this.fivePoints(d);
      if (must.length < 2) {
        for (const { move } of this.fourMoves(attacker)) {
          if (must[0] && (move.x !== must[0].x || move.y !== must[0].y)) continue;
          const { block, attackerWon } = this.reply(move, attacker);
          line.push(move);
          if (attackerWon) return true;
          b.place(move.x, move.y, attacker);
          b.place(block!.x, block!.y, d);
          mine.push(move.y * b.size + move.x);
          theirs.push(block!.y * b.size + block!.x);
          const won = go();
          mine.pop();
          theirs.pop();
          b.remove(block!.x, block!.y);
          b.remove(move.x, move.y);
          if (won) return true;
          line.pop();
        }
      }
      dead.add(key);
      return false;
    };
    return go() ? line : null;
  }

  /** 判断进攻方在 move 落子后是否构成冲四（含直接成五） */
  isFourMove(move: Point, attacker: Stone): boolean {
    if (!this.board.isEmpty(move.x, move.y)) return false;
    if (attacker === 'black' && this.rule.forbidden(this.board, move.x, move.y, attacker)) return false;
    if (this.winsAt(move.x, move.y, attacker)) return true;
    this.board.place(move.x, move.y, attacker);
    const fives = this.fivesThrough(move, attacker);
    this.board.remove(move.x, move.y);
    return fives.length > 0;
  }

  reply(
    move: Point,
    attacker: Stone,
  ): { block: Point | null; attackerWon: boolean; defenderWon?: boolean; reason?: string } {
    const b = this.board;
    if (this.winsAt(move.x, move.y, attacker)) return { block: null, attackerWon: true, reason: '五连胜' };
    b.place(move.x, move.y, attacker);
    const d = otherStone(attacker);
    // 先检查防守方是否原本就有直接成五点：有则直接反杀，不能再机械去挡四
    const dFives = this.fivePoints(d);
    let res: { block: Point | null; attackerWon: boolean; defenderWon?: boolean; reason?: string };
    if (dFives.length > 0) {
      res = { block: dFives[0]!, attackerWon: false, defenderWon: true, reason: '对方成五反杀' };
    } else {
      const fives = this.fivesThrough(move, attacker);
      if (fives.length >= 2) {
        res = { block: fives[0]!, attackerWon: true, reason: '活四/四四必胜' };
      } else if (fives.length === 1) {
        const f = fives[0]!;
        res =
          d === 'black' && this.rule.forbidden(b, f.x, f.y, d)
            ? { block: null, attackerWon: true, reason: '抓禁胜' }
            : { block: f, attackerWon: false };
      } else {
        res = { block: null, attackerWon: false };
      }
    }
    b.remove(move.x, move.y);
    return res;
  }

  /** 提取一条最短参考正解（用于看答案/提示） */
  line(attacker: Stone, maxDepth: number): Point[] {
    const seq: Point[] = [];
    const copy = new VcfJudge(
      this.rule.id,
      this.dumpStones(),
    );
    const d = otherStone(attacker);
    for (let step = 0; step < maxDepth; step++) {
      const m = copy.solve(attacker, maxDepth - step, 80_000);
      if (!m) break;
      seq.push(m);
      const r = copy.reply(m, attacker);
      copy.board.place(m.x, m.y, attacker);
      if (r.attackerWon) break;
      if (r.block) copy.board.place(r.block.x, r.block.y, d);
      else break;
    }
    return seq;
  }

  private dumpStones(): (Point & { stone: Stone })[] {
    const out: (Point & { stone: Stone })[] = [];
    for (let y = 0; y < this.board.size; y++) {
      for (let x = 0; x < this.board.size; x++) {
        const s = this.board.at(x, y);
        if (s) out.push({ x, y, stone: s });
      }
    }
    return out;
  }
}
