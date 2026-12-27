import { Link } from 'wouter-preact';
import { learnStones } from '@renju/core';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { up } from '../nav.ts';
import { useLearnSaved } from '../pages/home/LearnTab.tsx';
import { useLearnIndex } from './api.ts';
import { SMALL, thumb } from './ShelfPages.tsx';

/** 新手必学：一个开局一份最短的必胜路线，不分四，点进去直接走 */
export function StarterPage() {
  const { index, error } = useLearnIndex();
  const { of } = useLearnSaved();
  return (
    <div class="page ln">
      <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn')}>‹</button><b class="grow">新手必学</b></header>
      <div class="ln-home">
        {error ? <p class="ln-empty">{error}</p> : !index ? <p class="ln-empty">加载中…</p> : !index.starters?.length ? <p class="ln-empty">还没有内容，敬请期待</p> : null}
        <div class="ln-grid">
          {index?.starters?.map((c) => (
            <Link key={c.id} class="ln-tile" href={`/learn/o/${c.id}`}>
              <span class="ln-thumb"><BoardThumb stones={thumb(learnStones(c.cover))} size={SMALL} />{of(c.id)?.won?.length ? <i>✓</i> : null}</span>
              <b>{c.title}</b>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
