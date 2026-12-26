import { BOARD_SIZE, inBoard, type Point, type Position, type RuleId } from '@renju/core';
import type { Candidate } from './types.ts';

/** Piskvork / Rapfi 协议里的规则编号 */
/** 强引擎认识的规则；趣味规则不在这里（不会交给强引擎） */
export const RULE_CODE: Partial<Record<RuleId, number>> = { freestyle: 0, renju: 4 };

const MATE = 30000;

/** "7,7" → {x:7,y:7}。坐标系与我们一致：x 为列，y 为行（0 在最上方）。 */
export function parseMoveLine(line: string): Point | null {
  const m = /^(\d{1,2}),(\d{1,2})$/.exec(line.trim());
  if (!m) return null;
  const p = { x: Number(m[1]), y: Number(m[2]) };
  return inBoard(p.x, p.y, BOARD_SIZE) ? p : null;
}

/** 局面 → BOARD / YXBOARD 的行。1 = 轮到走棋的一方，2 = 对方；按落子顺序给出。3 = 墙，只有认得墙的引擎能收。 */
export function boardLines(pos: Position): string[] {
  return [...pos.stones.map((s) => `${s.x},${s.y},${s.stone === pos.toMove ? 1 : 2}`), ...(pos.walls ?? []).map((w) => `${w.x},${w.y},3`)];
}

/** "+M23" / "-M10" / "153" → 分数与必胜手数 */
export function parseEval(text: string): { eval: number; mate?: number } {
  const m = /^([+-])M(\d+|\*)$/.exec(text);
  if (m) {
    const n = m[2] === '*' ? 0 : Number(m[2]);
    const sign = m[1] === '+' ? 1 : -1;
    return { eval: sign * (MATE - n), mate: sign * Math.max(1, n) };
  }
  const v = Number(text);
  return { eval: Number.isFinite(v) ? v : 0 };
}

/**
 * 从引擎输出里取出多点分析结果。Rapfi 在 `INFO show_detail` 打开时，每完成一层搜索、
 * 每个候选点输出一组：
 *   INFO PV 0 / INFO DEPTH 12 / INFO EVAL 153 / INFO WINRATE 0.62 / INFO BESTLINE 7,7 8,8 / INFO PV DONE
 * 同一个候选序号以最后一次（搜索最深）为准。
 */
export function parseCandidates(lines: readonly string[]): Candidate[] {
  const byIdx = new Map<number, Candidate>();
  let cur: { idx: number; depth: number; eval: number; mate?: number; winrate: number; pv: Point[] } | null = null;
  for (const line of lines) {
    const m = /^INFO (\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, key, rest] = m as unknown as [string, string, string];
    switch (key) {
      case 'PV':
        if (rest === 'DONE') {
          if (cur && cur.pv[0]) byIdx.set(cur.idx, { move: cur.pv[0], winrate: cur.winrate, eval: cur.eval, mate: cur.mate, pv: cur.pv, depth: cur.depth });
          cur = null;
        } else {
          cur = { idx: Number(rest) || 0, depth: 0, eval: 0, winrate: 0.5, pv: [] };
        }
        break;
      case 'DEPTH':
        if (cur) cur.depth = Number(rest) || 0;
        break;
      case 'EVAL':
        if (cur) Object.assign(cur, parseEval(rest));
        break;
      case 'WINRATE':
        if (cur) cur.winrate = Math.min(1, Math.max(0, Number(rest) || 0));
        break;
      case 'BESTLINE':
        if (cur) cur.pv = rest.split(/\s+/).map(parseMoveLine).filter((p): p is Point => !!p);
        break;
    }
  }
  const list = [...byIdx.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  // 去掉重复的落点（同一点只保留排名靠前的）
  const seen = new Set<string>();
  return list.filter((c) => {
    const k = `${c.move.x},${c.move.y}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
