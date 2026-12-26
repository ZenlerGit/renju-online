import { isAlternating, moveStones, movesToString, wallsToString, type AnalysisPoint, type GameAnalysis, type MovePoint, type Point, type RuleId } from '@renju/core';

const MAX = 14;

/** 15×15 棋盘的 8 种对称变换（4 旋转 × 2 镜像） */
export function transformPoint(p: Point, t: number): Point {
  switch (t & 7) {
    case 0:
      return { x: p.x, y: p.y };
    case 1:
      return { x: MAX - p.y, y: p.x };
    case 2:
      return { x: MAX - p.x, y: MAX - p.y };
    case 3:
      return { x: p.y, y: MAX - p.x };
    case 4:
      return { x: MAX - p.x, y: p.y };
    case 5:
      return { x: p.y, y: p.x };
    case 6:
      return { x: p.x, y: MAX - p.y };
    default:
      return { x: MAX - p.y, y: MAX - p.x };
  }
}

/** 逆变换：把规范方向下的坐标转回原方向 */
export function untransformPoint(p: Point, t: number): Point {
  // 1 和 3 互为逆变换，其余 6 种都是自身的逆变换
  const inv = (t & 7) === 1 ? 3 : (t & 7) === 3 ? 1 : t & 7;
  return transformPoint(p, inv);
}

/** 返回 8 种对称变换下字典序最小的规范手顺（有禁点时后面接 #禁点）与所用变换编号 */
export function canonicalMoves(moves: readonly Point[], walls: readonly Point[] = []): { key: string; transform: number } {
  let bestKey = '';
  let bestT = 0;
  for (let t = 0; t < 8; t++) {
    const code = movesToString(moves.map((m) => transformPoint(m, t))) + (walls.length ? `#${wallsToString(walls.map((w) => transformPoint(w, t)))}` : '');
    if (t === 0 || code < bestKey) {
      bestKey = code;
      bestT = t;
    }
  }
  return { key: bestKey, transform: bestT };
}

export function canonicalPositionKey(rule: RuleId, moves: readonly MovePoint[], walls: readonly Point[] = []): { key: string; transform: number } {
  const c = canonicalMoves(moves, walls);
  const colors = isAlternating(moves) ? '' : `:${moveStones(moves).map((s) => s[0]).join('')}`;
  return { key: `${rule}:${c.key}${colors}`, transform: c.transform };
}

/** 把单步分析的候选点及后续变化转换到目标方向 */
export function transformAnalysisPoints(points: readonly AnalysisPoint[], transform: number, inverse = false): AnalysisPoint[] {
  const fn = inverse ? untransformPoint : transformPoint;
  return points.map((p) => {
    const np = fn(p, transform);
    return {
      ...p,
      x: np.x,
      y: np.y,
      pv: p.pv.map((m) => fn(m, transform)),
    };
  });
}

/** 把整盘分析报告（scan 和 lines）转换到目标方向 */
export function transformGameAnalysis(a: GameAnalysis, transform: number, inverse = false): GameAnalysis {
  const fn = inverse ? untransformPoint : transformPoint;
  const lines: Record<number, Point[]> = {};
  for (const [k, line] of Object.entries(a.lines)) {
    lines[Number(k)] = line.map((m) => fn(m, transform));
  }
  return {
    ...a,
    scan: a.scan.map((s) => {
      if (!s) return null;
      const np = fn(s, transform);
      return { ...s, x: np.x, y: np.y };
    }),
    lines,
  };
}
