import type { Point } from '../board.ts';

/**
 * 双人成棋「同心点」的结算：★ 和 ? 同时各点一处，点到一起得 ♥，没点到一起按 ★ 的下。
 * 这里只算结果，不管计时和落子；没揭晓的点由服务端房间保管。规则见 docs/双人成棋/规则设计.md 模式三。
 */

/** 连续几颗 ♥ 换一个道具 ↩ */
export const SYNC_HEARTS = 3;

/** 一队这一手点的两处；到时间没点的是 null */
export interface SyncPicks {
  star: Point | null;
  guess: Point | null;
}

export interface SyncReveal {
  /** 棋子落在哪 */
  point: Point;
  /** hit 点到一起；miss 没点到一起；none 不算（★ 没点） */
  outcome: 'hit' | 'miss' | 'none';
}

/** 揭晓。fallback：两人都没点时系统替下的位置 */
export function revealSync({ star, guess }: SyncPicks, fallback: () => Point): SyncReveal {
  if (!star) return { point: guess ?? fallback(), outcome: 'none' };
  return { point: star, outcome: guess?.x === star.x && guess.y === star.y ? 'hit' : 'miss' };
}

/** 一队的 ♥、道具和默契度 */
export interface SyncScore {
  /** 亮着几颗 ♥ */
  hearts: number;
  /** 手里有没有 ↩ */
  power: boolean;
  /** 刚用过 ↩，重下的这一手不算 */
  skip: boolean;
  hits: number;
  total: number;
  /** 正在连中几次 */
  streak: number;
  /** 最长连中 */
  best: number;
}

export const NEW_SYNC_SCORE: SyncScore = { hearts: 0, power: false, skip: false, hits: 0, total: 0, streak: 0, best: 0 };

export function addSyncRound(s: SyncScore, outcome: SyncReveal['outcome']): SyncScore {
  if (s.skip) return { ...s, skip: false };
  if (outcome === 'none') return s;
  if (outcome === 'miss') return { ...s, hearts: 0, streak: 0, total: s.total + 1 };
  const streak = s.streak + 1;
  const hearts = Math.min(SYNC_HEARTS, s.hearts + 1);
  // 手里已经有道具时 ♥ 停在满格，用掉后下一次点中再换
  const gain = hearts === SYNC_HEARTS && !s.power;
  return { ...s, hearts: gain ? 0 : hearts, power: s.power || gain, hits: s.hits + 1, total: s.total + 1, streak, best: Math.max(s.best, streak) };
}

/** 用掉 ↩：♥ 和默契度都不变，重下的那一手不算 */
export function spendSyncPower(s: SyncScore): SyncScore {
  return { ...s, power: false, skip: true };
}

/** 默契度，0 到 100；一次都没算过是 null */
export function syncPercent(s: SyncScore): number | null {
  return s.total ? Math.round((s.hits / s.total) * 100) : null;
}
