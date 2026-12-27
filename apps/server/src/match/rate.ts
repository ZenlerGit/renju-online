import { glicko2 } from 'glicko2-lite';
import { NEW_RATING, type Rating } from '@renju/core';

/** 下多了以后每局至少还能动一点 */
const MIN_RD = 45;

/** 下完一局两人的新分；score 是 a 的得分：赢 1、和 0.5、输 0 */
export function rateGame(a: Rating, b: Rating, score: number): [Rating, Rating] {
  const next = (me: Rating, foe: Rating, s: number): Rating => {
    const r = glicko2(me.score, me.rd, me.vol, [[foe.score, foe.rd, s]], { rating: NEW_RATING.score });
    return { score: r.rating, rd: Math.max(MIN_RD, r.rd), vol: r.vol, games: me.games + 1 };
  };
  return [next(a, b, score), next(b, a, 1 - score)];
}
