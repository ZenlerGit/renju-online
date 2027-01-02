import { glicko2 } from 'glicko2-lite';
import { rate } from 'openskill';
import type { Rating, RatingConfig } from '@renju/core';

/**
 * 下完一局每个人的新分，和传进来的两队一一对应；score 是第一队的得分：赢 1、和 0.5、输 0。
 * 1 对 1 用 Glicko-2，一队多个人用 OpenSkill，两种的分是同一把尺子。
 */
export function rateGame(teams: [Rating[], Rating[]], score: 0 | 0.5 | 1, c: RatingConfig): [Rating[], Rating[]] {
  const [a, b] = teams;
  const next = (me: Rating, to: Pick<Rating, 'score' | 'rd'> & Partial<Rating>): Rating => ({ vol: me.vol, ...to, rd: Math.max(c.minSpread, to.rd), games: me.games + 1 });
  if (a.length === 1 && b.length === 1) {
    const one = (me: Rating, foe: Rating, s: number): Rating => {
      const r = glicko2(me.score, me.rd, me.vol, [[foe.score, foe.rd, s]], { rating: c.start });
      return next(me, { score: r.rating, rd: r.rd, vol: r.vol });
    };
    return [[one(a[0]!, b[0]!, score)], [one(b[0]!, a[0]!, 1 - score)]];
  }
  // OpenSkill 自带的 25 / 8.33 换成我们的分，beta、tau 按它默认的比例跟着放大
  const out = rate(teams.map((t) => t.map((r) => ({ mu: r.score, sigma: r.rd }))), {
    rank: score === 0.5 ? [1, 1] : score === 1 ? [1, 2] : [2, 1],
    mu: c.start,
    sigma: c.spread,
    beta: c.spread / 2,
    tau: c.spread / 100,
  });
  return teams.map((t, i) => t.map((r, j) => next(r, { score: out[i]![j]!.mu, rd: out[i]![j]!.sigma }))) as [Rating[], Rating[]];
}

