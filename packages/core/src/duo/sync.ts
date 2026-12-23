import type { Point } from '../board.ts';
import type { DuoOutcome } from './score.ts';

/** 同心点：一队这一手点的两处；到时间没点的是 null */
export interface SyncPicks {
  star: Point | null;
  guess: Point | null;
}

export interface SyncReveal {
  /** 棋子落在哪 */
  point: Point;
  outcome: DuoOutcome;
}

/** 揭晓：点到一起得 ♥，没点到一起按 ★ 的下。fallback：两人都没点时系统替下的位置 */
export function revealSync({ star, guess }: SyncPicks, fallback: () => Point): SyncReveal {
  if (!star) return { point: guess ?? fallback(), outcome: 'none' };
  return { point: star, outcome: guess?.x === star.x && guess.y === star.y ? 'hit' : 'miss' };
}
