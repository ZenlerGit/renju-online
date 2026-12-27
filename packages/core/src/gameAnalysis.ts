import { BOARD_SIZE, inBoard, type Point } from './board.ts';
import { movesFromString, movesToString } from './record.ts';
import { getRule, type RuleId } from './rules/index.ts';
import { moveStones, positionBefore, positionToBoard, stoneToMove, type MovePoint } from './position.ts';

/**
 * 整盘分析：一盘 N 手的棋，把每一手下之前的局面（共 N+1 个）各问一次引擎，
 * 比一比「这手前最好能有多少」和「下完以后实际剩多少」，挑出失误、疑问手和好手。
 * 引擎在看棋的人自己的浏览器里算；这里只放算完以后的打分、挑关键手和存储格式，前后端共用。
 */

/** 一个局面的快扫结果：最佳点、轮到走的一方的胜率，以及次优点的胜率（判断好手用） */
export interface ScanPoint extends Point {
  /** 轮到走的一方的胜率，0–1 */
  w: number;
  /** 算出必胜（正）或必败（负）：还要几手 */
  mate?: number;
  /** 次优点的胜率；只有一个像样的点时没有 */
  w2?: number;
}

export interface GameAnalysis {
  /** 第 k 项是第 k+1 手下之前的局面，共手数 + 1 项；终局是连五时最后一项为 null（不用算） */
  scan: (ScanPoint | null)[];
  /** 关键手的 AI 变化：键是第几手（下标从 0 起），值是从这一手之前的局面起、双方最好的下法 */
  lines: Record<number, Point[]>;
  /** 快扫每个局面算了多少步 */
  nodes: number;
}

export type MoveKind = 'blunder' | 'mistake' | 'dubious' | 'good';

export const MOVE_KIND_TEXT: Record<MoveKind, string> = { blunder: '大失误', mistake: '失误', dubious: '疑问手', good: '好手' };

/** 分级门槛（后台可配） */
export interface GradeConfig {
  /** 损失超过这个算失误 */
  mistake: number;
  /** 损失超过这个算疑问手 */
  dubious: number;
  /** 走的就是最佳点、并且比次优点高出这么多，算好手 */
  goodGap: number;
  /** 最多挑几手关键手 */
  keyMoves: number;
}

export interface KeyMove {
  /** 第几手（下标从 0 起） */
  i: number;
  kind: MoveKind;
  /** 下这手的一方：0 黑、1 白 */
  side: 0 | 1;
  /** 下这手的一方：这手之前最好的胜率、下完以后的胜率 */
  before: number;
  after: number;
  /** AI 认为这一手该下哪（快扫的最佳点） */
  best: Point;
}

export interface GameReport {
  /** 每个局面黑方的胜率，共手数 + 1 项；还没算到的是 NaN */
  curve: number[];
  /** 关键手，按手数排 */
  keys: KeyMove[];
}

/** 胜率过了这个，或算出必胜必败，就算胜负已定 */
const DECIDED = 0.97;

const value = (e: ScanPoint) => (e.mate !== undefined ? (e.mate > 0 ? 1 : 0) : e.w);
const winning = (e: ScanPoint) => (e.mate !== undefined ? e.mate > 0 : e.w > DECIDED);
const losing = (e: ScanPoint) => (e.mate !== undefined ? e.mate < 0 : e.w < 1 - DECIDED);

/**
 * 打分、挑关键手。scan 可以没算完（后面的项是 undefined），算到哪画到哪。
 * skip：前几手不评（开局库里的手、平衡开局）。
 */
export function gradeGame(moves: readonly MovePoint[], scan: readonly (ScanPoint | null | undefined)[], skip: number, cfg: GradeConfig): GameReport {
  const n = moves.length;
  const stones = moveStones(moves);
  const curve: number[] = [];
  for (let k = 0; k <= n; k++) {
    const e = scan[k];
    // 连五结束：最后一手的一方赢了
    if (e === null) curve.push(stones[n - 1] === 'black' ? 1 : 0);
    else if (e === undefined) curve.push(NaN);
    else curve.push(stoneToMove(moves, k) === 'black' ? value(e) : 1 - value(e));
  }

  const found: (KeyMove & { score: number })[] = [];
  for (let i = skip; i < n; i++) {
    const e = scan[i];
    const next = scan[i + 1];
    if (!e || next === undefined) continue;
    const side = stones[i] === 'black' ? 0 : 1;
    /** 下一手还是自己（对方那一手点错了） */
    const again = i + 1 < n && stones[i + 1] === stones[i];
    const before = value(e);
    const after = next === null ? 1 : again ? value(next) : 1 - value(next);
    const played = moves[i]!;
    const isBest = played.x === e.x && played.y === e.y;
    const loss = isBest ? 0 : Math.max(0, before - after);
    const key = (kind: MoveKind, score: number) => found.push({ i, kind, side, before, after, best: { x: e.x, y: e.y }, score });
    if (losing(e)) continue;
    if (winning(e)) {
      // 本来已经赢定：还赢定就不评，没了就是错过必胜
      const stillWins = next === null || (again ? winning(next) : losing(next));
      if (!stillWins && loss >= cfg.dubious) key('blunder', 1 + loss);
      continue;
    }
    if (next && (again ? losing(next) : winning(next)) && loss >= cfg.dubious) key('blunder', 1 + loss);
    else if (loss > cfg.mistake) key('mistake', loss);
    else if (loss >= cfg.dubious) key('dubious', loss);
    else if (isBest && e.w2 !== undefined && e.mate === undefined && before - e.w2 >= cfg.goodGap) key('good', before - e.w2);
  }
  const keys = found
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, cfg.keyMoves))
    .sort((a, b) => a.i - b.i)
    .map(({ score: _, ...k }) => k);
  return { curve, keys };
}

// ---------- 存储格式 ----------

/**
 * 存到服务器的紧凑格式（JSON）：
 * { v: 1, n: 快扫步数, s: 每个局面 [x, y, 胜率×1000, 必胜/必败手数或 0, 次优胜率×1000 或 -1]（连五的终局为 0）,
 *   l: [[第几手, AI 变化的局面代码], …] }
 * 一盘 80 手约 1.5–2 KB。
 */
export interface PackedAnalysis {
  v: 1;
  n: number;
  s: ([number, number, number, number, number] | 0)[];
  l: [number, string][];
}

export const MAX_LINE = 40;
const MAX_LINES = 10;

export function packAnalysis(a: GameAnalysis, size = BOARD_SIZE): PackedAnalysis {
  return {
    v: 1,
    n: a.nodes,
    s: a.scan.map((e) => (e ? [e.x, e.y, Math.round(e.w * 1000), e.mate ?? 0, e.w2 === undefined ? -1 : Math.round(e.w2 * 1000)] : 0)),
    l: Object.entries(a.lines).map(([i, line]) => [Number(i), movesToString(line.slice(0, MAX_LINE), size)]),
  };
}

const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

/**
 * 读存储格式，并对着这盘棋检查：局面数对得上、每个最佳点在那个局面能下（空位、不是禁手）、变化的第一手能下。
 * 不检查结果算得对不对（不对可以重新分析覆盖）。格式不对返回 null。
 */
export function unpackAnalysis(rule: RuleId, moves: readonly MovePoint[], raw: unknown, size = BOARD_SIZE): GameAnalysis | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<PackedAnalysis>;
  if (p.v !== 1 || !isInt(p.n, 1, 1_000_000_000) || !Array.isArray(p.s) || !Array.isArray(p.l)) return null;
  if (p.s.length !== moves.length + 1 || p.l.length > MAX_LINES) return null;
  const r = getRule(rule);
  const scan: (ScanPoint | null)[] = [];
  for (let k = 0; k < p.s.length; k++) {
    const e = p.s[k];
    if (e === 0) {
      if (k !== moves.length) return null;
      scan.push(null);
      continue;
    }
    if (!Array.isArray(e) || e.length !== 5) return null;
    const [x, y, w, mate, w2] = e;
    if (!isInt(x, 0, size - 1) || !isInt(y, 0, size - 1) || !isInt(w, 0, 1000) || !isInt(mate, -size * size, size * size) || !isInt(w2, -1, 1000)) return null;
    const pos = positionBefore(rule, moves, k);
    const board = positionToBoard({ ...pos, size });
    if (!board.isEmpty(x, y) || r.forbidden(board, x, y, pos.toMove)) return null;
    scan.push({ x, y, w: w / 1000, ...(mate ? { mate } : {}), ...(w2 >= 0 ? { w2: w2 / 1000 } : {}) });
  }
  const lines: Record<number, Point[]> = {};
  for (const item of p.l) {
    if (!Array.isArray(item) || item.length !== 2) return null;
    const [i, code] = item;
    if (!isInt(i, 0, moves.length - 1) || typeof code !== 'string' || code.length > MAX_LINE * 3) return null;
    let line: Point[];
    try {
      line = movesFromString(code, size);
    } catch {
      return null;
    }
    if (line.length === 0 || !line.every((q) => inBoard(q.x, q.y, size))) return null;
    const board = positionToBoard({ ...positionBefore(rule, moves, i), size });
    if (!board.isEmpty(line[0]!.x, line[0]!.y)) return null;
    lines[i] = line;
  }
  return { scan, lines, nodes: p.n };
}
