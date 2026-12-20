import { getRule, positionToBoard, type Point, type Position } from '@renju/core';
import type { Analysis, Candidate } from './types.ts';
import { Vcf } from './vcf.ts';

/** 引擎给出的点用我们自己的规则再查一遍：没被占、轮到的一方能下（禁手） */
export function legalMove(pos: Position, p: Point): boolean {
  const board = positionToBoard(pos);
  return board.isEmpty(p.x, p.y) && !getRule(pos.rule).forbidden(board, p.x, p.y, pos.toMove);
}

/** 引擎发现一步成五时不搜索、不给估值，这里用我们自己的规则补上 */
export function markWin(pos: Position, c: Candidate): Candidate {
  if (c.mate !== undefined) return c;
  const board = positionToBoard(pos);
  board.place(c.move.x, c.move.y, pos.toMove);
  if (!getRule(pos.rule).isWin(board, c.move.x, c.move.y, pos.toMove)) return c;
  return { ...c, mate: 1, winrate: 1, eval: 29999 };
}

/**
 * 轮到的一方有连续冲四必胜就给出这一个点和整条冲四线，没有返回 null。
 * 只按手数从少到多快速找一遍（约 0.3 秒封顶），更长的必胜留给引擎。
 */
export function vcfWin(pos: Position): Analysis | null {
  const started = Date.now();
  const me = pos.toMove;
  const v = new Vcf(pos.rule, pos.stones);
  let first: Point | null = null;
  let depth = 0;
  while (!first && depth < 20 && Date.now() - started < 300) first = v.solve(me, ++depth, 5_000);
  if (!first) return null;
  const pv: Point[] = [];
  let mate = 0;
  let move: Point | null = first;
  while (move && depth > 0) {
    pv.push(move);
    mate++;
    const five = v.winsAt(move.x, move.y, me);
    const { block, attackerWon } = v.reply(move, me);
    if (attackerWon || !block) {
      if (!five) mate++; // 活四、四四或对方挡不了：还要再下一手成五
      break;
    }
    v.board.place(move.x, move.y, me);
    v.board.place(block.x, block.y, me === 'black' ? 'white' : 'black');
    pv.push(block);
    move = v.solve(me, --depth, 5_000);
  }
  return { candidates: [{ move: first, winrate: 1, eval: 30000 - mate, mate, pv, depth: mate }], engine: 'vcf', timeMs: Date.now() - started };
}
