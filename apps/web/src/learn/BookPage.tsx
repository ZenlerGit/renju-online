import { Link } from 'wouter-preact';
import { SHELF_NAME, STARTER_NAME, starterSub } from '@renju/core';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { useLearnSaved } from '../pages/home/LearnTab.tsx';
import { useLearnIndex } from './api.ts';
import { covered, Shell, SMALL, thumb, useShelf } from './ShelfPages.tsx';

/** 棋谱学习：上面一张卡片进完整棋谱，下面摊开新手必学的开局，点进去直接走 */
export function BookPage() {
  const { shelf, error, refresh } = useShelf();
  const { index } = useLearnIndex();
  const { of } = useLearnSaved();
  const starter = index?.starterSteps;
  const positions = index?.steps?.reduce((n, s) => n + (s.count?.positions ?? 0), 0) ?? 0;
  return (
    <Shell title="棋谱学习" back="/learn" onRefresh={refresh}>
      {error ? <p class="ln-empty">{error}</p> : !shelf ? <p class="ln-empty">加载中…</p> : !shelf.length && !starter ? <p class="ln-empty">还没有内容，敬请期待</p> : null}
      {shelf?.length ? (
        <Link class="ln-now" href="/learn/book/all">
          <span class="ln-thumb"><BoardThumb stones={thumb(shelf[0]!.stones)} size={SMALL} /></span>
          <span class="grow">
            <b>{index?.shelfText?.name || SHELF_NAME}</b>
            {index?.shelfText?.sub ? <small>{index.shelfText.sub}</small> : null}
            <small>收录 {shelf.length} 个开局、{shelf.reduce((n, o) => n + o.fours.length, 0)} 个白 4{positions ? `，覆盖 ${covered(positions)} 个局面` : ''}</small>
          </span>
          <span class="ln-play" aria-hidden="true">▶</span>
        </Link>
      ) : null}
      {starter ? (
        <>
          <h2>{index?.starterText?.name || STARTER_NAME}</h2>
          <p class="ln-total">{index?.starterText?.sub || starterSub(starter.length)}</p>
          <div class="ln-grid">
            {starter.map((s) => (
              <Link key={s.title} class="ln-tile" href={`/learn/starter/${encodeURIComponent(s.title)}`}>
                <span class="ln-thumb"><BoardThumb stones={thumb(s.stones)} size={SMALL} />{of(`step-${s.title}`)?.won?.length ? <i>✓</i> : null}</span>
                <b>{s.title}</b>
              </Link>
            ))}
          </div>
        </>
      ) : null}
    </Shell>
  );
}
