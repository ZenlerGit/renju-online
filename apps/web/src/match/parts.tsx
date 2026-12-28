import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { fairText, quickRankLabel, rankLabel, rankOf, ratingMode, type FairNote, type PlayerCard, type QuickRank, type RankMove, type Rating, type RatingConfig, type SiteRule } from '@renju/core';
import { AvatarCircle } from '../components/Profile.tsx';
import { playerCard } from './api.ts';
import './match.css';

/** 段位牌：段位名和离下一段的进度；没定级时进度是定级局数 */
export function RankBadge({ rating, cfg }: { rating: Pick<Rating, 'score' | 'games'>; cfg: RatingConfig }) {
  const placing = rating.games < cfg.placement;
  return (
    <span class="mt-rank">
      <b>{rankLabel(rating, cfg)}</b>
      <i><i style={{ width: `${Math.round((placing ? rating.games / cfg.placement : rankOf(rating.score, cfg).progress) * 100)}%` }} /></i>
    </span>
  );
}

/** 能接受哪些规则，至少留一个 */
export function RulePicks({ all, on, onChange }: { all: SiteRule[]; on: string[]; onChange: (v: string[]) => void }) {
  const flip = (key: string) => all.map((r) => r.key).filter((k) => (k === key ? !on.includes(k) : on.includes(k)));
  return (
    <div class="mt-picks" role="group" aria-label="规则">
      {all.map((r) => {
        const has = on.includes(r.key);
        return <button key={r.key} aria-pressed={has} class={has ? 'on' : ''} onClick={() => (has && on.length === 1 ? undefined : onChange(flip(r.key)))}>{has ? '✓ ' : ''}{r.name}</button>;
      })}
    </div>
  );
}

/** 快速开局的等级和离下一级的进度 */
export function LevelBadge({ rank }: { rank: QuickRank }) {
  return (
    <span class="mt-rank">
      <b>{quickRankLabel(rank)}</b>
      <i><i style={{ width: `${Math.round(rank.progress * 100)}%` }} /></i>
    </span>
  );
}

/** 点头像看到的战绩：等级、段位（下过排位才有）、几胜几负、胜率 */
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
      {c.quick ? <b>{quickRankLabel(c.quick)}</b> : null}
      {rating ? <b>{rankLabel(rating, cfg)}</b> : null}
      <span>{c.total ? `${c.wins} 胜 ${c.losses} 负${c.draws ? ` ${c.draws} 和` : ''} · 胜率 ${Math.round((c.wins / c.total) * 100)}%` : '还没下过'}</span>
    </div>
  );
}

/** 下完一局段位怎么变的 */
export function RankChange({ from, to, delta: d, progress }: RankMove) {
  return (
    <div class="mt-change">
      <span>{from === to ? to : `${from} → ${to}`}</span>
      {d !== undefined ? <b class={d < 0 ? 'down' : ''}>{d < 0 ? `▼ ${-d}` : `▲ ${d}`}</b> : null}
      {progress !== undefined ? <i class="mt-bar"><i style={{ width: `${Math.round(progress * 100)}%` }} /></i> : null}
    </div>
  );
}

/** 防刷生效时，这局打折或不算分 */
export function FairLine({ note }: { note: FairNote }) {
  return <p class="mt-fair"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6.5" /><path d="M8 7.5v3.5M8 5v.01" /></svg>{fairText(note)}</p>;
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
