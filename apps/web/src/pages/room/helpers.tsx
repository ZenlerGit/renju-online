import { useEffect, useState } from 'preact/hooks';
import { getRule, type GameResult, type GameView, type RequestKind, type Point, type TeamId } from '@renju/core';
import { Board as BoardModel, FORBIDDEN_NAMES, type ForbiddenKind, type ForcedMoves } from '@renju/core';


/** 房间页用的小工具：计时、禁手点、强制着法、五连、结果文字 */
export const TEAM_COLOR = ['var(--team-a)', 'var(--team-b)'] as const;


export const REQUEST_NAMES: Record<RequestKind, string> = { undo: '悔棋', draw: '和棋', resign: '认输' };

/** 毫秒 → m:ss */
export function fmt(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 每 250 毫秒刷新一次，用于倒计时 */
export function useTicker(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}


/** 黑棋的禁手点（只在局面变化时重新计算） */
const hintCache = { key: '', points: [] as (Point & { kind: ForbiddenKind })[] };
export function forbiddenPoints(g: GameView): (Point & { kind: ForbiddenKind })[] {
  const key = g.id + ':' + g.moves.map((m) => m.x * 15 + m.y).join(',');
  if (hintCache.key === key) return hintCache.points;
  const board = new BoardModel();
  for (const m of g.moves) board.place(m.x, m.y, m.stone);
  const rule = getRule(g.config.rule);
  const points: (Point & { kind: ForbiddenKind })[] = [];
  for (let y = 0; y < board.size; y++) {
    for (let x = 0; x < board.size; x++) {
      if (!board.isEmpty(x, y)) continue;
      const kind = rule.forbidden(board, x, y, 'black');
      if (kind) points.push({ x, y, kind });
    }
  }
  hintCache.key = key;
  hintCache.points = points;
  return points;
}

/** 局后自由棋盘上黑棋的禁手点（只在棋盘变化时重新计算） */
const freeHintCache = { key: '', points: [] as Point[] };
export function freeForbidden(moves: readonly (Point & { stone: 'black' | 'white' })[]): Point[] {
  const key = moves.map((m) => m.x * 15 + m.y).join(',');
  if (freeHintCache.key === key) return freeHintCache.points;
  const board = new BoardModel();
  for (const m of moves) board.place(m.x, m.y, m.stone);
  const rule = getRule('renju');
  const points: Point[] = [];
  for (let y = 0; y < board.size; y++) for (let x = 0; x < board.size; x++) if (board.isEmpty(x, y) && rule.forbidden(board, x, y, 'black')) points.push({ x, y });
  freeHintCache.key = key;
  freeHintCache.points = points;
  return points;
}

/** 反向五子棋：轮到的一方的强制着法（只在局面变化时重新计算）；自由落子为 null */
const forcedCache = { key: '', value: null as ForcedMoves | null };
export function forcedFor(g: GameView, stone: 'black' | 'white'): ForcedMoves | null {
  const rule = getRule(g.config.rule);
  if (!rule.legalMoves) return null;
  const key = g.id + ':' + stone + ':' + g.moves.map((m) => m.x * 15 + m.y).join(',');
  if (forcedCache.key === key) return forcedCache.value;
  const board = new BoardModel();
  for (const m of g.moves) board.place(m.x, m.y, m.stone);
  forcedCache.key = key;
  forcedCache.value = rule.legalMoves(board, stone);
  return forcedCache.value;
}

/** 终局时连成五子的那一串（含最后一手）；不是五连结束的返回 undefined */
export function winLineOf(g: GameView): { x: number; y: number }[] | undefined {
  const r = g.result;
  if (!r || r.kind !== 'win' || (r.reason !== 'five' && r.reason !== 'gave-five')) return undefined;
  const last = g.moves[g.moves.length - 1];
  if (!last) return undefined;
  const at = new Map(g.moves.map((m) => [m.x * 15 + m.y, m.stone]));
  const same = (x: number, y: number) => x >= 0 && y >= 0 && x < 15 && y < 15 && at.get(x * 15 + y) === last.stone;
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
    let a = 0;
    while (same(last.x - (a + 1) * dx, last.y - (a + 1) * dy)) a++;
    let b = 0;
    while (same(last.x + (b + 1) * dx, last.y + (b + 1) * dy)) b++;
    if (a + b + 1 >= 5) return Array.from({ length: a + b + 1 }, (_, i) => ({ x: last.x + (i - a) * dx, y: last.y + (i - a) * dy }));
  }
  return undefined;
}

/** team 给出队名（xx队），没给用黑方 / 白方（按这局的执子） */
export function resultText(g: GameView, team: (t: TeamId) => string = (t) => (g.colors[t] === 'black' ? '黑方' : '白方')): { title: string; sub: string } {
  const r = g.result as GameResult;
  if (r.kind === 'draw') return { title: '和棋', sub: r.reason === 'board-full' ? '棋盘下满' : '双方同意和棋' };
  const why = { five: '连成五子', resign: '对方认输', forbidden: `对方禁手（${r.forbidden ? FORBIDDEN_NAMES[r.forbidden] : ''}）`, timeout: '对方超时', 'gave-five': '对方连成五子', away: '对方掉线超时' }[r.reason];
  return { title: `${team(r.winner)}获胜`, sub: `${why} · 共 ${g.moves.length} 手` };
}
