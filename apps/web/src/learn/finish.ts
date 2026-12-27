import { Vcf } from '@renju/engine/browser';
import { Board, getRule, type Point, type Stone } from '@renju/core';

/** 谱停笔以后黑棋接到连五：先在手机里算冲四，不用引擎。算这么多就停，不卡界面 */
const BUDGET = 60;
const LAST = 200;

function blackWin(v: Vcf): Point | null {
  for (let d = 1; d <= 4; d++) {
    const p = v.solve('black', d, BUDGET);
    if (p) return p;
  }
  return v.solve('black', 12, LAST);
}

/** 白只有一处能挡的那个点；黑没有冲四就没有 */
export function onlyBlock(moves: readonly (Point & { stone: Stone })[]): Point | null {
  return new Vcf('renju', moves).fivePoints('black')[0] ?? null;
}

/** 轮到的一方不用引擎就能定的一手：能连五就连五，对方要连五就挡；黑有连续冲四就冲，白就占住黑冲四的第一手。定不了是 null */
export function sureMove(moves: readonly (Point & { stone: Stone })[]): Point | null {
  const v = new Vcf('renju', moves);
  if (moves.length % 2) return v.fivePoints('white')[0] ?? v.fivePoints('black')[0] ?? blackWin(v);
  const win = blackWin(v);
  if (win) return win;
  const block = v.fivePoints('white')[0];
  if (!block) return null;
  const b = new Board();
  for (const m of moves) b.place(m.x, m.y, m.stone);
  return getRule('renju').forbidden(b, block.x, block.y, 'black') ? null : block;
}
