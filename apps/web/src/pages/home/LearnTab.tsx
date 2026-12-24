import { useEffect, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { learnStones, type LearnCard, type LearnProgress } from '@renju/core';
import { BoardThumb } from '../../components/BoardThumb.tsx';
import { useLearnIndex } from '../../learn/api.ts';
import { learnProgress } from '../../store/index.ts';
import '../../learn/learn.css';

/** 学习 tab：接着学、课程、开局、名词、我的谱 */
export function LearnTab() {
  const { index, error } = useLearnIndex();
  const [saved, setSaved] = useState<LearnProgress[]>([]);
  useEffect(() => void learnProgress.list().then(setSaved, () => undefined), []);
  const of = (id: string) => saved.find((p) => p.id === id);
  const lessons = index?.sections.flatMap((s) => s.lessons) ?? [];
  const last = saved.find((p) => !p.done && p.at > 0 && lessons.some((l) => l.id === p.id));
  const current = lessons.find((l) => l.id === last?.id) ?? lessons.find((l) => !of(l.id)?.done);

  const tile = (c: LearnCard, href: string, mark: string) => (
    <Link key={c.id} class="ln-tile" href={href}>
      <span class="ln-thumb"><BoardThumb stones={learnStones(c.cover)} />{mark ? <i>{mark}</i> : null}</span>
      <b>{c.title}</b>
      {c.soon ? <small>敬请期待</small> : null}
    </Link>
  );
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
      {index?.sections.map((s) => (
        <section key={s.id}>
          <h2>{s.name}</h2>
          <div class="ln-grid">{s.lessons.map((l) => tile(l, `/learn/c/${l.id}`, of(l.id)?.done ? '✓' : ''))}</div>
        </section>
      ))}
      {index?.openings.length ? (
        <section>
          <h2>开局</h2>
          <div class="ln-grid">{index.openings.map((o) => tile(o, `/learn/o/${o.id}`, of(o.id)?.won?.length ? '✓' : ''))}</div>
        </section>
      ) : null}
      <div class="ln-links">
        {index?.theory ? <Link class="card" href="/learn/t">📖 名词</Link> : null}
        <Link class="card" href="/learn/kifu">📂 我的谱</Link>
      </div>
    </div>
  );
}
