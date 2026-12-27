import { useEffect, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { learnStones, type LearnCard, type LearnProgress } from '@renju/core';
import { BoardThumb } from '../../components/BoardThumb.tsx';
import { useLearnIndex } from '../../learn/api.ts';
import { useSite } from '../../site.ts';
import { learnProgress } from '../../store/index.ts';
import { Logo } from '../../components/Logo.tsx';
import { ModePlate } from '../../components/ModePlate.tsx';
import { HomeSettings } from '../../components/Settings.tsx';
import '../../learn/learn.css';

/** 学了多少：课、开局一条一条记 */
export function useLearnSaved(): { saved: LearnProgress[]; of: (id: string) => LearnProgress | undefined } {
  const [saved, setSaved] = useState<LearnProgress[]>([]);
  useEffect(() => void learnProgress.list().then(setSaved, () => undefined), []);
  return { saved, of: (id) => saved.find((p) => p.id === id) };
}

export function LearnTile({ c, href, mark }: { c: LearnCard; href: string; mark: string }) {
  return (
    <Link class="ln-tile" href={href}>
      <span class="ln-thumb"><BoardThumb stones={learnStones(c.cover)} />{mark ? <i>{mark}</i> : null}</span>
      <b>{c.title}</b>
      {c.soon ? <small>敬请期待</small> : null}
    </Link>
  );
}

/** 基础知识的皮：歪着的一角棋盘，三颗黑子，红圈是赢的那一点 */
function BasicsArt() {
  const g = [0, 1, 2, 3, 4, 5, 6].map((i) => 14 + i * 22);
  return (
    <svg class="ln-mod-art" viewBox="0 0 160 160" aria-hidden="true">
      <g transform="rotate(-14 80 80)">
        <rect x="4" y="4" width="152" height="152" rx="14" fill="#e6c08a" />
        <path d={g.map((v) => `M14 ${v}H146M${v} 14V146`).join('')} stroke="#7a5428" stroke-width="1.2" fill="none" />
        {[36, 58, 80].map((x) => <circle key={x} cx={x} cy={80} r="9" fill="#1c1b19" />)}
        <circle cx="58" cy="102" r="9" fill="#fbf8f1" stroke="#7a5428" stroke-width="1" />
        <circle cx="102" cy="80" r="11" fill="none" stroke="#ff6b4f" stroke-width="3" stroke-dasharray="5 4" />
      </g>
    </svg>
  );
}

/** 棋谱学习的皮：一团墨，墨上摆一个开局 */
function BookArt() {
  const stones: [number, number, boolean][] = [[80, 80, true], [102, 80, false], [102, 102, true], [58, 102, false], [124, 58, true], [80, 124, false], [58, 58, true]];
  return (
    <svg class="ln-mod-art" viewBox="0 0 160 160" aria-hidden="true">
      <path d="M30 52C38 18 92 6 122 26c26 17 34 52 22 82-13 33-52 48-86 36C22 131 22 86 30 52z" fill="#0f0e0d" />
      <path d="M140 30c8 4 10 12 4 16M20 128c-6 6-4 14 4 14" stroke="#0f0e0d" stroke-width="6" stroke-linecap="round" fill="none" />
      {stones.map(([x, y, b], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r="10" fill={b ? '#f2b84b' : '#fbf8f1'} />
          <text x={x} y={y + 4} class={b ? 'b' : 'w'}>{i + 1}</text>
        </g>
      ))}
    </svg>
  );
}

/** 学习 tab：接着学，下面是基础知识、棋谱学习两大块 */
export function LearnTab() {
  const { index, error } = useLearnIndex();
  const kifu = useSite().web.features.learnKifu;
  const { saved, of } = useLearnSaved();
  const lessons = index?.sections.flatMap((s) => s.lessons) ?? [];
  const books = index?.shelf?.count ?? 0;
  const last = saved.find((p) => !p.done && p.at > 0 && lessons.some((l) => l.id === p.id));
  const current = lessons.find((l) => l.id === last?.id) ?? lessons.find((l) => !of(l.id)?.done);
  return (
    <div class="tab-pane stack ln-home" style={{ gap: '12px' }}>
      <header class="home-head">
        <span class="home-brand">
          <Logo size={30} />
          <span class="home-name">群弈五子棋</span>
        </span>
        <span class="grow" />
        <ModePlate mode="full" />
        <HomeSettings />
      </header>
      {error ? <p class="ln-empty">{error}</p> : null}
      {current ? (
        <Link class="ln-now" href={`/learn/c/${current.id}`}>
          <span class="ln-thumb"><BoardThumb stones={learnStones(current.cover)} /></span>
          <span class="grow"><small>接着学</small><b>{current.title}</b></span>
          <span class="ln-play" aria-hidden="true">▶</span>
        </Link>
      ) : null}
      <Link class="ln-mod ln-mod-basics" href="/learn/basics">
        <span class="ln-mod-text"><b>基础知识</b><small>{lessons.length ? `${lessons.length} 课` : '敬请期待'}</small></span>
        <BasicsArt />
      </Link>
      {index?.starters?.length ? (
        <Link class="ln-now" href="/learn/starter">
          <span class="ln-thumb"><BoardThumb stones={learnStones(index.starters[0]!.cover)} /></span>
          <span class="grow"><small>{index.starters.length} 个开局，黑棋最短的必胜路线</small><b>新手必学</b></span>
          <span class="ln-play" aria-hidden="true">▶</span>
        </Link>
      ) : null}
      <Link class="ln-mod ln-mod-book" href="/learn/book">
        <span class="ln-mod-text"><b>棋谱学习</b><small>{books ? `${books} 个开局` : '敬请期待'}</small></span>
        <BookArt />
      </Link>
      {kifu ? <div class="ln-links"><Link class="card" href="/learn/kifu">📂 我的谱</Link></div> : null}
    </div>
  );
}
