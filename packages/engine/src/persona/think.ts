import type { PersonaMove } from './play.ts';

/** 前几手不用想 */
const QUICK_PLIES = 6;

/**
 * 分身想多久（毫秒）：前几手、成五、挡五很快；棋越往后、越难选想得越久，难选的时候偶尔长考。
 * pace 是这个人平均想几秒，limitMs 是棋钟最多允许多久。
 */
export function personaThinkMs({ kind, hard }: Pick<PersonaMove, 'kind' | 'hard'>, ply: number, pace: number, limitMs = Infinity, random: () => number = Math.random): number {
  // Gamma(2)，平均 1：多数偏快，偶尔慢
  const g = (-Math.log(1 - random()) - Math.log(1 - random())) / 2;
  let mean: number;
  if (ply < QUICK_PLIES) mean = 0.3;
  else if (kind === 'five' || kind === 'block') mean = random() < 0.12 ? 0.9 : 0.3;
  else if (kind === 'book') mean = 0.5;
  else if (kind === 'kill') mean = 0.8;
  else {
    mean = (0.55 + Math.min(0.6, ply / 60)) * (0.4 + 1.4 * hard);
    if (random() < 0.03 + 0.2 * hard * hard) mean *= 2.5 + 2.5 * random();
  }
  const ms = (0.15 + g) * mean * pace * 1000;
  return Math.round(ms > limitMs ? limitMs * (0.7 + 0.3 * random()) : ms);
}
