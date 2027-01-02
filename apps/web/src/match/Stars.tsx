import type { SeasonView, SiteConfig, StarMove, StarRank } from '@renju/core';
import { starText, starWhy } from '@renju/core';
import { useEffect } from 'preact/hooks';
import { debugNote } from '../engine/debug.ts';
import { useMatchInfo } from './api.ts';
import './match.css';

/** 星星：攒到的是实心，还差的是空心；天元写积分 */
export function Stars({ r }: { r: StarRank }) {
  return (
    <span class="mt-stars" role="img" aria-label={r.need === null ? `${r.score} 分` : `${r.need} 颗星里的 ${r.stars} 颗`}>
      {r.need === null ? `${r.score} 分` : <>{'★'.repeat(r.stars)}<i>{'★'.repeat(r.need - r.stars)}</i></>}
    </span>
  );
}

/** 段位牌：段位名和星星 */
export function StarBadge({ r }: { r: StarRank }) {
  return (
    <span class="mt-rank">
      <b>{r.name}</b>
      <Stars r={r} />
    </span>
  );
}

/** 结算卡：段位、星星、这局加减几颗（天元是几分）；和平常不一样时写为什么 */
export function StarChange({ from, to, delta, why, buffer }: StarMove) {
  useEffect(() => debugNote('match', `段位 ${starText(from)} → ${starText(to)}，${delta}${why ? `，${why}` : ''}`), []);
  return (
    <div class="mt-change">
      <span>{from.seg === to.seg ? to.name : `${from.name} → ${to.name}`}</span>
      <Stars r={to} />
      {delta ? <b class={delta < 0 ? 'down' : ''}>{delta < 0 ? `−${-delta}` : `+${delta}`}</b> : null}
      {why ? <small>{starWhy(why, buffer)}</small> : null}
    </div>
  );
}

const daysLeft = (s: SeasonView) => Math.max(1, Math.ceil((s.endsAt - Date.now()) / 86_400_000));

/** 「我的」里的赛季卡：段位、星星、还剩几天、赛季最高、以前的称号；排位关着时不显示 */
export function SeasonCard({ site }: { site: SiteConfig }) {
  const on = site.match.enabled && site.match.rank;
  const s = useMatchInfo(on, 60_000)?.season;
  if (!on || !s) return null;
  return (
    <div class="card mt-season">
      <div class="mt-season-top">
        <StarBadge r={s.rank} />
        <span class="mt-season-info">
          <b>第 {s.n} 赛季</b>
          <span>还剩 {daysLeft(s)} 天</span>
          <span>最高 {s.best}</span>
        </span>
      </div>
      {s.history.length ? <div class="mt-titles">{s.history.map((h) => <span key={h.n}>第 {h.n} 赛季 <b>{h.title}</b></span>)}</div> : null}
    </div>
  );
}
