import { BOARD_SIZE, getRule, movesFromString, movesToString, positionFromMoves, positionToBoard, RULE_IDS, type AnalysisPoint, type Point, type RuleId } from '@renju/core';

/**
 * 复盘局面分析的结果：在玩家自己的浏览器里算，算完存到服务器，下一个人看同一局面直接读。
 * 谁都能提交、覆盖（结果不准就重新算一遍）。按局面存，不按对局存：同一个局面不管从哪盘棋来都共用。
 * 存的格式（一行约 100–200 字节）：每个候选点 [x, y, 胜率×1000, 必胜/必败手数或 0, 后续变化的局面代码]。
 */

const MAX_POINTS = 5;
const MAX_PV = 12;

export type StoredPoint = [number, number, number, number, string];

/** 局面的键：规则 + 黑子 + 白子（各自按格子排序），和走子顺序无关 */
export function analysisKey(rule: RuleId, moves: readonly Point[]): string {
  const cells = (color: number) =>
    moves
      .filter((_, i) => i % 2 === color)
      .map((m) => m.y * BOARD_SIZE + m.x)
      .sort((a, b) => a - b)
      .join('.');
  return `${rule}|${cells(0)}|${cells(1)}`;
}

/** 网址参数或请求体里的规则和局面代码；不对返回 null */
export function parsePosition(rule: unknown, code: unknown): { rule: RuleId; moves: Point[] } | null {
  if (!RULE_IDS.includes(rule as RuleId) || typeof code !== 'string' || code.length > BOARD_SIZE * BOARD_SIZE * 3) return null;
  let moves: Point[];
  try {
    moves = movesFromString(code);
  } catch {
    return null;
  }
  if (movesToString(moves) !== code.toLowerCase()) return null;
  const seen = new Set(moves.map((m) => m.y * BOARD_SIZE + m.x));
  if (seen.size !== moves.length || moves.length >= BOARD_SIZE * BOARD_SIZE) return null;
  return { rule: rule as RuleId, moves };
}

/** 检查提交上来的候选点，转成存储格式；不对返回 null */
export function packPoints(rule: RuleId, moves: Point[], raw: unknown): StoredPoint[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_POINTS) return null;
  const pos = positionFromMoves(rule, moves);
  const board = positionToBoard(pos);
  const r = getRule(rule);
  const inBoard = (x: unknown, y: unknown) => Number.isInteger(x) && Number.isInteger(y) && (x as number) >= 0 && (y as number) >= 0 && (x as number) < BOARD_SIZE && (y as number) < BOARD_SIZE;
  const out: StoredPoint[] = [];
  for (const p of raw as Partial<AnalysisPoint>[]) {
    if (!p || !inBoard(p.x, p.y) || !board.isEmpty(p.x!, p.y!) || r.forbidden(board, p.x!, p.y!, pos.toMove)) return null;
    if (typeof p.winrate !== 'number' || !(p.winrate >= 0 && p.winrate <= 1)) return null;
    if (p.mate !== undefined && (!Number.isInteger(p.mate) || p.mate === 0 || Math.abs(p.mate) > BOARD_SIZE * BOARD_SIZE)) return null;
    if (!Array.isArray(p.pv) || p.pv.length > MAX_PV * 4) return null;
    const pv = p.pv.slice(0, MAX_PV);
    if (!pv.every((q) => q && inBoard(q.x, q.y))) return null;
    out.push([p.x!, p.y!, Math.round(p.winrate * 1000), p.mate ?? 0, movesToString(pv)]);
  }
  return out;
}

export function unpackPoints(stored: StoredPoint[]): AnalysisPoint[] {
  return stored.map(([x, y, w, mate, pv]) => ({ x, y, winrate: w / 1000, ...(mate ? { mate } : {}), pv: movesFromString(pv) }));
}
