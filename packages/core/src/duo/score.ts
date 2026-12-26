/** 搅局的 ♥、🛡️ 和默契度。 */

/** 出厂：连续几颗 ♥ 换一个 🛡️ */
export const DUO_HEARTS = 3;

/** 一手的结果：hit 猜中；plain 猜中但太明显，不加 ♥；miss 没猜中；none 不算（队友没选点） */
export type DuoOutcome = 'hit' | 'plain' | 'miss' | 'none';

/** 一队的成绩 */
export interface DuoScore {
  /** 亮着几颗 ♥ */
  hearts: number;
  /** 手里有没有 🛡️，最多一个 */
  power: boolean;
  hits: number;
  total: number;
  /** 正在连中几次 */
  streak: number;
  /** 最长连中 */
  best: number;
}

export const NEW_DUO_SCORE: DuoScore = { hearts: 0, power: false, hits: 0, total: 0, streak: 0, best: 0 };

/** 记一手。need：几颗 ♥ 换 🛡️ */
export function addDuoRound(s: DuoScore, outcome: DuoOutcome, need = DUO_HEARTS): DuoScore {
  if (outcome === 'none') return s;
  if (outcome === 'miss') return { ...s, hearts: 0, streak: 0, total: s.total + 1 };
  const streak = s.streak + 1;
  const hearts = Math.min(need, s.hearts + (outcome === 'hit' ? 1 : 0));
  // 手里已经有 🛡️ 时 ♥ 停在满格，用掉后下一次猜中再换
  const gain = hearts === need && !s.power;
  return { ...s, hearts: gain ? 0 : hearts, power: s.power || gain, hits: s.hits + 1, total: s.total + 1, streak, best: Math.max(s.best, streak) };
}

/** 默契度，0 到 100；一次都没算过是 null */
export function duoPercent(s: DuoScore): number | null {
  return s.total ? Math.round((s.hits / s.total) * 100) : null;
}
