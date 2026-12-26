import { DIRECTIONS, forcedMoves, getRule, lineLength, otherStone, positionToBoard, type Board, type Point, type Position, type RuleId, type Stone } from '@renju/core';
import { candidatePoints, rankMoves, SCORE, type ScoredPoint } from './simple.ts';
import type { Analysis } from './types.ts';
import { Vcf } from './vcf.ts';

/**
 * 简易算法的三档难度（入门 / 简单 / 中等），任何规则都能用，计算量很小。
 *
 * 每种规则提供一个“大脑”：给候选点打分，并说出哪些是“急招”——
 * 走了就赢的点、不挡就输的点、走了自己就输的点。三档难度在这上面用同一套方法分强弱：
 * - 入门：在很多点里随便挑，急招也有一定概率看漏。
 * - 简单：急招一定看到，对方要成活四的点一定挡，其余在前几个好点里随机。
 * - 中等：不随机，走最好的点，并多看一步（对方最好的回应）；标准五子棋还会算连续冲四。
 */

export interface LocalBrain {
  /** 我（pos.toMove）的候选点，分数从高到低；不含禁手和自杀点 */
  rank(pos: Position): ScoredPoint[];
  /** 走了直接赢的点 */
  wins(pos: Position): Point[];
  /** 对方下一手直接赢的点（我不挡就输） */
  threats(pos: Position): Point[];
  /** 走了自己直接输的点（反向五子棋） */
  suicides(pos: Position): Point[];
  /** 对方在这个分数以上的点（比如成活四）简单档以上一定要挡；没有这个概念给 Infinity */
  danger: number;
  /** 能不能用连续冲四求解 */
  vcf: boolean;
}

function flip(pos: Position): Position {
  return { ...pos, toMove: otherStone(pos.toMove) };
}

function place(pos: Position, p: Point): Position {
  return { ...pos, stones: [...pos.stones, { x: p.x, y: p.y, stone: pos.toMove }], toMove: otherStone(pos.toMove) };
}

function emptyPoints(b: Board): Point[] {
  const out: Point[] = [];
  for (let y = 0; y < b.size; y++) for (let x = 0; x < b.size; x++) if (b.isEmpty(x, y)) out.push({ x, y });
  return out;
}

/** (x, y) 周围八格里有没有 s 的子 */
function touches(b: Board, x: number, y: number, s: Stone): boolean {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && b.at(x + dx, y + dy) === s) return true;
  return false;
}

function longest(b: Board, p: Point, s: Stone): number {
  let m = 0;
  for (const [dx, dy] of DIRECTIONS) m = Math.max(m, lineLength(b, p.x, p.y, dx, dy, s));
  return m;
}

/** 在 board 上 s 走哪些点能直接赢（按规则的 isWin） */
function winPoints(pos: Position, s: Stone): Point[] {
  const b = positionToBoard(pos);
  const rule = getRule(pos.rule);
  const out: Point[] = [];
  for (const p of candidatePoints(b)) {
    if (rule.forbidden(b, p.x, p.y, s)) continue;
    b.place(p.x, p.y, s);
    if (rule.isWin(b, p.x, p.y, s)) out.push(p);
    b.remove(p.x, p.y);
  }
  return out;
}

/** 标准五子棋（无禁手 / 有禁手）：直接用简易 AI 的形状打分 */
const standard: LocalBrain = {
  rank: rankMoves,
  wins: (pos) => winPoints(pos, pos.toMove),
  threats: (pos) => winPoints(pos, otherStone(pos.toMove)),
  suicides: () => [],
  danger: SCORE.openFour,
  vcf: true,
};

/** 连六：按连子长度打分，进攻 + 防守 */
const six: LocalBrain = {
  rank(pos) {
    const b = positionToBoard(pos);
    const me = pos.toMove;
    const opp = otherStone(me);
    const table = [0, 1, 6, 40, 300, 2500, 1e7];
    const out: ScoredPoint[] = [];
    for (const p of candidatePoints(b)) {
      let score = 0;
      for (const who of [me, opp]) {
        b.place(p.x, p.y, who);
        for (const [dx, dy] of DIRECTIONS) score += (who === me ? 1 : 0.9) * table[Math.min(6, lineLength(b, p.x, p.y, dx, dy, who))]!;
        b.remove(p.x, p.y);
      }
      out.push({ ...p, score: score + (7 - Math.max(Math.abs(p.x - 7), Math.abs(p.y - 7))) });
    }
    return out.sort((a, c) => c.score - a.score);
  },
  wins: (pos) => winPoints(pos, pos.toMove),
  threats: (pos) => winPoints(pos, otherStone(pos.toMove)),
  suicides: () => [],
  danger: Infinity,
  vcf: false,
};

/**
 * 反向五子棋：连五的一方输，并且有强制着法（见 core 的 forced.ts），只能在合法点里挑。
 * 好点 = 自己不连五、并且让对方的“安全合法点”尽量少；对方一个安全点都没有（只能自己连五）时，这手就是“赢棋”。
 */
const reverse: LocalBrain = {
  rank(pos) {
    const b = positionToBoard(pos);
    const me = pos.toMove;
    const opp = otherStone(me);
    /** who 能走、并且走了不会自己连五的点有几个 */
    const safeCount = (who: Stone) => {
      const forcedNow = forcedMoves(b, who);
      let n = 0;
      if (forcedNow) {
        for (const p of forcedNow.points) {
          b.place(p.x, p.y, who);
          if (longest(b, p, who) < 5) n++;
          b.remove(p.x, p.y);
        }
        return n;
      }
      // 没有强制着法：空点都能走。连五一定挨着自己的子，所以只有挨着自己子的空点要试，其余直接算安全
      for (let y = 0; y < b.size; y++) {
        for (let x = 0; x < b.size; x++) {
          if (!b.isEmpty(x, y)) continue;
          if (!touches(b, x, y, who)) {
            n++;
            continue;
          }
          b.place(x, y, who);
          if (longest(b, { x, y }, who) < 5) n++;
          b.remove(x, y);
        }
      }
      return n;
    };
    const forced = forcedMoves(b, me);
    const near = candidatePoints(b);
    const pool = forced ? forced.points : near.length ? near : emptyPoints(b);
    const out: ScoredPoint[] = [];
    for (const p of pool) {
      b.place(p.x, p.y, me);
      const bad = longest(b, p, me) >= 5;
      // 对方的安全点越少越好；自己被逼的程度也看一眼
      const theirs = bad ? 0 : safeCount(opp);
      // 对方一个安全点都没有：这手等于赢了
      const score = bad ? -1e9 : theirs === 0 ? 1e6 : 1000 - theirs + safeCount(me) * 0.2;
      b.remove(p.x, p.y);
      out.push({ ...p, score });
    }
    return out.sort((a, c) => c.score - a.score);
  },
  wins(pos) {
    // 走完以后对方没有安全点
    return this.rank(pos).filter((p) => p.score >= 1e6);
  },
  threats: () => [],
  suicides(pos) {
    return this.rank(pos).filter((p) => p.score <= -1e9);
  },
  danger: Infinity,
  vcf: false,
};

const BRAINS: Record<RuleId, LocalBrain> = { freestyle: standard, renju: standard, six, reverse };

export function brainOf(rule: RuleId): LocalBrain {
  return BRAINS[rule];
}

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/**
 * 简易算法下一步。level 1–3；大于 3 的按 3 算（强引擎不可用时的兜底）。
 * 空棋盘下天元。没有空点时返回 null。banned 是另外不能下的点（搅局的禁点）。
 */
export function localMove(pos: Position, level: number, random: () => number = Math.random, banned: readonly Point[] = []): Point | null {
  const p = choose(pos, level, random, banned);
  return p ? { x: p.x, y: p.y } : null;
}

function choose(pos: Position, level: number, random: () => number, banned: readonly Point[]): Point | null {
  if (pos.stones.length === 0) return { x: 7, y: 7 };
  const lv = Math.min(3, level);
  const brain = brainOf(pos.rule);
  const open = <T extends Point>(list: T[]) => (banned.length ? list.filter((p) => !banned.some((b) => same(b, p))) : list);
  let ranked = open(brain.rank(pos));
  if (!ranked.length && banned.length) ranked = open(emptyPoints(positionToBoard(pos))).map((p) => ({ ...p, score: 0 }));
  if (!ranked.length) return null;
  const pickFrom = (list: ScoredPoint[], n: number) => list[Math.floor(random() * Math.min(n, list.length))]!;

  // 1. 能赢就赢（入门偶尔也会看漏）
  const wins = open(brain.wins(pos));
  if (wins.length && (lv > 1 || random() < 0.9)) return wins[0]!;

  // 2. 对方下一手要赢：挡（入门有四成概率看漏）
  const threats = brain.threats(pos);
  if (threats.length && (lv > 1 || random() < 0.6)) {
    const block = ranked.find((p) => threats.some((t) => same(t, p)));
    if (block) return block;
  }

  if (lv === 1) {
    // 入门：反向五子棋里偶尔不小心自己连五
    if (pos.rule === 'reverse' && random() < 0.1) {
      const s = brain.suicides(pos);
      if (s.length) return s[Math.floor(random() * s.length)]!;
    }
    return pickFrom(ranked, 8);
  }

  // 3. 中等：自己有连续冲四就走；对方有就提前挡
  if (lv === 3 && brain.vcf) {
    const me = new Vcf(pos.rule, pos.stones, pos.walls).solve(pos.toMove, 9, 40_000);
    if (me && ranked.some((p) => same(p, me))) return me;
  }

  // 4. 对方要成活四（或同等威胁）的点一定挡
  if (brain.danger < Infinity) {
    const opp = brain.rank(flip(pos));
    const hot = opp[0];
    if (hot && hot.score >= brain.danger) {
      const mine = ranked[0]!;
      // 自己能成活四以上就先攻，否则挡
      if (mine.score < SCORE.openFour) {
        const block = ranked.find((p) => same(p, hot));
        if (block) return block;
      }
    }
  }

  if (lv === 2) {
    const best = ranked[0]!.score;
    const pool = ranked.filter((p) => p.score >= best * 0.5);
    return pickFrom(pool.length ? pool : ranked, 4);
  }

  // 中等：前几个点里多看一步——我走这里以后，对方最好的回应有多好
  const top = ranked.slice(0, 6);
  let best = top[0]!;
  let bestVal = -Infinity;
  for (const p of top) {
    const next = place(pos, p);
    const reply = brain.rank(next)[0];
    let val = p.score - 0.6 * (reply?.score ?? 0);
    // 标准五子棋：走完以后对方有连续冲四，这步不好
    if (brain.vcf && new Vcf(pos.rule, next.stones, next.walls).solve(next.toMove, 7, 15_000)) val -= 1e8;
    if (val > bestVal) {
      bestVal = val;
      best = p;
    }
  }
  return best;
}

/** 简易算法的局面分析（趣味规则、或强引擎不可用时）：前 nbest 个点，胜率不估，只给排序 */
export function localAnalyze(pos: Position, nbest: number): Analysis {
  const started = Date.now();
  const ranked = brainOf(pos.rule).rank(pos).slice(0, Math.max(1, nbest));
  return {
    candidates: ranked.map((m) => ({ move: { x: m.x, y: m.y }, winrate: 0.5, eval: Math.min(m.score, 1e9), pv: [{ x: m.x, y: m.y }], depth: 0 })),
    engine: 'simple',
    timeMs: Date.now() - started,
  };
}

