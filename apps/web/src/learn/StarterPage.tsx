import { Link } from 'wouter-preact';
import { STARTER_NAME } from '@renju/core';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { up } from '../nav.ts';
import { useLearnSaved } from '../pages/home/LearnTab.tsx';
import { useLearnIndex } from './api.ts';
import { SMALL, thumb } from './ShelfPages.tsx';

/** 新手必学：后台从各个开局里挑出来的分支，点进去直接走 */
export function StarterPage() {
  const { index, error } = useLearnIndex();
  const { of } = useLearnSaved();
  const list = index?.starterSteps ?? [];
  return (
    <div class="page ln">
      <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn/book')}>‹</button><b class="grow">{index?.starterText?.name || STARTER_NAME}</b></header>
      <div class="ln-home">
        {error ? <p class="ln-empty">{error}</p> : !index ? <p class="ln-empty">加载中…</p> : !list.length ? <p class="ln-empty">还没有内容，敬请期待</p> : null}
        <div class="ln-grid">
          {list.map((s) => (
            <Link key={s.title} class="ln-tile" href={`/learn/starter/${encodeURIComponent(s.title)}`}>
              <span class="ln-thumb"><BoardThumb stones={thumb(s.stones)} size={SMALL} />{of(`step-${s.title}`)?.won?.length ? <i>✓</i> : null}</span>
              <b>{s.title}</b>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
