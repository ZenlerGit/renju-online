import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { fairText, starText, type FairNote, type PlayerCard } from '@renju/core';
import { AvatarCircle } from '../components/Profile.tsx';
import { playerCard } from './api.ts';
import './match.css';


/** 点头像看到的战绩：段位（下过排位才有）、几胜几负、胜率 */
export function PlayerRecord({ id }: { id: string }) {
  const [c, setC] = useState<PlayerCard | null>(null);
  useEffect(() => {
    let alive = true;
    void playerCard(id).then((r) => alive && setC(r), () => {});
    return () => void (alive = false);
  }, [id]);
  if (!c) return null;

  return (
    <div class="pop-card">
      {c.rank ? <b>{starText(c.rank)}</b> : null}
      <span>{c.total ? `${c.wins} 胜 ${c.losses} 负${c.draws ? ` ${c.draws} 和` : ''} · 胜率 ${Math.round((c.wins / c.total) * 100)}%` : '还没下过'}</span>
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
