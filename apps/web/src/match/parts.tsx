import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { cutText, rankLabel, rankOf, ratingMode, type MatchSize, type PlayerCard, type RankMove, type Rating, type RatingConfig, type SiteConfig } from '@renju/core';
import { AvatarCircle } from '../components/Profile.tsx';
import { playerCard, useMatchInfo } from './api.ts';
import './match.css';

/** 「我的」里的段位和积分，下过哪种排哪种，都没下过显示未定级；排位关着时不显示 */
export function MyRank({ site }: { site: SiteConfig }) {
  const on = site.match.enabled && site.match.rank;
  const info = useMatchInfo(on, 60_000);
  if (!on || !info) return null;
  const mine = ([1, 2] as MatchSize[]).flatMap((n) => {
    const r = info.ratings[ratingMode(n)];
    return r ? [{ n, r }] : [];
  });
  return (
    <span class="mt-me">
      {mine.map(({ n, r }) => <span key={n}><b>{rankLabel(r, site.match.rating)}</b> {Math.round(r.score)} 分{mine.length > 1 || n > 1 ? <small> {n} 对 {n}</small> : null}</span>)}
      {mine.length ? null : <span>未定级</span>}
    </span>
  );
}

/** 段位牌：段位名、积分和离下一段的进度；没定级时进度是定级局数 */
export function RankBadge({ rating, cfg }: { rating: Rating; cfg: RatingConfig }) {
  const placing = rating.games < cfg.placement;
  return (
    <span class="mt-rank">
      <b>{rankLabel(rating, cfg)}</b>
      <small>{Math.round(rating.score)} 分</small>
      <i><i style={{ width: `${Math.round((placing ? rating.games / cfg.placement : rankOf(rating.score, cfg).progress) * 100)}%` }} /></i>
    </span>
  );
}

/** 点头像看到的战绩：段位（下过排位才有）、几胜几负、胜率 */
export function PlayerRecord({ id, cfg }: { id: string; cfg: RatingConfig }) {
  const [c, setC] = useState<PlayerCard | null>(null);
  useEffect(() => {
    let alive = true;
    void playerCard(id).then((r) => alive && setC(r), () => {});
    return () => void (alive = false);
  }, [id]);
  if (!c) return null;
  const rating = c.ratings[ratingMode(1)] ?? c.ratings[ratingMode(2)];
  return (
    <div class="pop-card">
      {rating ? <b>{rankLabel(rating, cfg)} · {Math.round(rating.score)} 分</b> : null}
      <span>{c.total ? `${c.wins} 胜 ${c.losses} 负${c.draws ? ` ${c.draws} 和` : ''} · 胜率 ${Math.round((c.wins / c.total) * 100)}%` : '还没下过'}</span>
    </div>
  );
}

/** 下完一局段位和积分怎么变的 */
export function RankChange({ from, to, score, delta: d, cut }: RankMove) {
  return (
    <div class="mt-change">
      <span>{from === to || to.startsWith('定级') ? to : `${from} → ${to}`}</span>
      <span>{score} 分</span>
      <b class={d < 0 ? 'down' : ''}>{d < 0 ? `−${-d}` : `+${d}`}</b>
      {cut ? <small>{cutText(cut, d)}</small> : null}
    </div>
  );
}

export interface FacePerson {
  name: string;
  avatar?: string;
  rank?: string;
  /** 到了没有；不传就不标 */
  here?: boolean;
}

/** 一方的头像、名字、段位；没有人时是问号 */
export function Face({ p, size = 84 }: { p: FacePerson | null; size?: number }) {
  return (
    <span class={`mt-face${p ? '' : ' none'}${p?.here === false ? ' away' : ''}`}>
      <span class="mt-ring">
        {p ? <AvatarCircle avatar={p.avatar} name={p.name} size={size} color="#c58b3a" /> : <span class="mt-q" style={{ width: `${size}px`, height: `${size}px` }}>?</span>}
        {p?.here ? <em aria-label="到了">✓</em> : null}
      </span>
      <b>{p?.name ?? '找对手'}</b>
      {p?.rank ? <small>{p.rank}</small> : null}
    </span>
  );
}

/** 整屏的对阵：等对手、等人到齐都用它 */
export function Versus({ left, right, children }: { left: (FacePerson | null)[]; right: (FacePerson | null)[]; children: ComponentChildren }) {
  const size = left.length > 1 ? 60 : 84;
  return (
    <div class="mt-vs">
      <div class="mt-sides">
        <div>{left.map((p, i) => <Face key={i} p={p} size={size} />)}</div>
        <strong>VS</strong>
        <div>{right.map((p, i) => <Face key={i} p={p} size={size} />)}</div>
      </div>
      {children}
    </div>
  );
}
