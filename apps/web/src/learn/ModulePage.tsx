import { Link } from 'wouter-preact';
import { up } from '../nav.ts';
import { LearnTile, useLearnSaved } from '../pages/home/LearnTab.tsx';
import { useLearnIndex } from './api.ts';

/** 基础知识：课和名词。后台没传内容时是空的 */
export function ModulePage() {
  const { index, error } = useLearnIndex();
  const { of } = useLearnSaved();
  const sections = index?.sections.filter((s) => s.lessons.length) ?? [];
  const theory = !!index?.theory;
  const empty = index && !sections.length && !theory;
  return (
    <div class="page ln">
      <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn')}>‹</button><b class="grow">基础知识</b></header>
      <div class="ln-home">
        {error ? <p class="ln-empty">{error}</p> : !index ? <p class="ln-empty">加载中…</p> : empty ? <p class="ln-empty">还没有内容，敬请期待</p> : null}
        {sections.map((s) => (
          <section key={s.id}>
            <h2>{s.name}</h2>
            <div class="ln-grid">{s.lessons.map((l) => <LearnTile key={l.id} c={l} href={`/learn/c/${l.id}`} mark={of(l.id)?.done ? '✓' : ''} />)}</div>
          </section>
        ))}
        {theory ? <div class="ln-links"><Link class="card" href="/learn/t">📖 名词</Link></div> : null}
      </div>
    </div>
  );
}
