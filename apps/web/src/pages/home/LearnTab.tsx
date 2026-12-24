import { useEffect, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { learnStones, type LearnCard, type LearnProgress } from '@renju/core';
import { BoardThumb } from '../../components/BoardThumb.tsx';
import { useLearnIndex } from '../../learn/api.ts';
import { useSite } from '../../site.ts';
import { learnProgress } from '../../store/index.ts';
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

/** 学习 tab：接着学，下面是基础知识、棋谱学习两个模块 */
export function LearnTab() {
  const { index, error } = useLearnIndex();
  const kifu = useSite().web.features.learnKifu;
  const { saved, of } = useLearnSaved();
  const lessons = index?.sections.flatMap((s) => s.lessons) ?? [];
  const last = saved.find((p) => !p.done && p.at > 0 && lessons.some((l) => l.id === p.id));
  const current = lessons.find((l) => l.id === last?.id) ?? lessons.find((l) => !of(l.id)?.done);
  return (
    <div class="tab-pane ln-home">
      <h1>学习</h1>
      {error ? <p class="ln-empty">{error}</p> : null}
      {current ? (
        <Link class="card ln-now" href={`/learn/c/${current.id}`}>
          <span class="ln-thumb"><BoardThumb stones={learnStones(current.cover)} /></span>
          <b class="grow">{current.title}</b>
          <span class="ln-play" aria-hidden="true">▶</span>
        </Link>
      ) : null}
      <div class="ln-mods">
        <Link class="card" href="/learn/basics"><b>基础知识</b><small>{lessons.length ? `${lessons.length} 课` : '敬请期待'}</small></Link>
        <Link class="card" href="/learn/book"><b>棋谱学习</b><small>{index?.openings.length ? `${index.openings.length} 个` : '敬请期待'}</small></Link>
      </div>
      {kifu ? <div class="ln-links"><Link class="card" href="/learn/kifu">📂 我的谱</Link></div> : null}
    </div>
  );
}
