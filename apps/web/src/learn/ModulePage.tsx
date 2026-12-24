import { Link } from 'wouter-preact';
import { up } from '../nav.ts';
import { LearnTile, useLearnSaved } from '../pages/home/LearnTab.tsx';
import { useLearnIndex } from './api.ts';

/** 学习里的两个模块：基础知识（课和名词）、棋谱学习（开局谱）。后台没传内容时是空的 */
export function ModulePage({ which }: { which: 'basics' | 'book' }) {
  const { index, error } = useLearnIndex();
  const { of } = useLearnSaved();
  const sections = which === 'basics' ? (index?.sections.filter((s) => s.lessons.length) ?? []) : [];
  const openings = which === 'book' ? (index?.openings ?? []) : [];
  const theory = which === 'basics' && !!index?.theory;
  const empty = index && !sections.length && !openings.length && !theory;
  return (
    <div class="page ln">
      <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn')}>‹</button><b class="grow">{which === 'basics' ? '基础知识' : '棋谱学习'}</b></header>
      <div class="ln-home">
        {error ? <p class="ln-empty">{error}</p> : !index ? <p class="ln-empty">加载中…</p> : empty ? <p class="ln-empty">还没有内容，敬请期待</p> : null}
        {sections.map((s) => (
          <section key={s.id}>
            <h2>{s.name}</h2>
            <div class="ln-grid">{s.lessons.map((l) => <LearnTile key={l.id} c={l} href={`/learn/c/${l.id}`} mark={of(l.id)?.done ? '✓' : ''} />)}</div>
          </section>
        ))}
        {openings.length ? <div class="ln-grid">{openings.map((o) => <LearnTile key={o.id} c={o} href={`/learn/o/${o.id}`} mark={of(o.id)?.won?.length ? '✓' : ''} />)}</div> : null}
        {theory ? <div class="ln-links"><Link class="card" href="/learn/t">📖 名词</Link></div> : null}
      </div>
    </div>
  );
}
