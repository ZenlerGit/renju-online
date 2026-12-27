import type { ComponentChildren } from 'preact';
import { PLACEMENT_GAMES, rankLabel, rankOf, type Rating } from '@renju/core';
import { AvatarCircle } from '../components/Profile.tsx';
import './match.css';

type Shown = Pick<Rating, 'score' | 'games'>;

/** 段位牌：段位名和离下一段的进度；没定级时进度是定级局数 */
export function RankBadge({ rating }: { rating: Shown }) {
  const placing = rating.games < PLACEMENT_GAMES;
  return (
    <span class="mt-rank">
      <b>{rankLabel(rating)}</b>
      <i><i style={{ width: `${Math.round((placing ? rating.games / PLACEMENT_GAMES : rankOf(rating.score).progress) * 100)}%` }} /></i>
    </span>
  );
}

/** 下完一局段位怎么变的 */
export function RankChange({ before, after }: { before: Shown; after: Shown }) {
  const d = Math.round(after.score) - Math.round(before.score);
  const from = rankLabel(before);
  const to = rankLabel(after);
  return (
    <div class="mt-change">
      <span>{from === to ? to : `${from} → ${to}`}</span>
      {before.games >= PLACEMENT_GAMES ? <b class={d < 0 ? 'down' : ''}>{d < 0 ? `▼ ${-d}` : `▲ ${d}`}</b> : null}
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
