import { homeImageUrl, type NewsCategory, type NewsSummary } from '@renju/core';
import { HomeBoard } from '../../components/HomeBoard.tsx';
import { homeSeen } from '../../homeSeen.ts';
import { openHomeLink } from '../../homeLinks.ts';

function shortDay(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function NewsCat({ cats, keyName }: { cats: NewsCategory[]; keyName: string }) {
  const c = cats.find((x) => x.key === keyName);
  return c ? <span class={`news-cat news-cat-${c.color}`}>{c.name}</span> : null;
}

/** 资讯的一行（首页和「全部」列表共用）：点了看正文，或按后台设的直接跳 */
export function NewsRow({ item, cats, withSummary = false }: { item: NewsSummary; cats: NewsCategory[]; withSummary?: boolean }) {
  const isNew = item.badge === 'new' && !homeSeen(item.id);
  const link = item.open === 'link' && item.link ? item.link : { kind: 'news' as const, id: item.id };
  return (
    <button type="button" class="news-row" onClick={() => openHomeLink(link, { slot: 'news', id: item.id })}>
      <span class="news-text">
        <b class="news-title">{item.title}</b>
        {withSummary && item.summary ? <span class="news-summary">{item.summary}</span> : null}
        <span class="news-meta">
          <NewsCat cats={cats} keyName={item.category} />
          <span>{shortDay(item.publishAt)}</span>
          {isNew ? <span class="badge-new">新</span> : null}
        </span>
      </span>
      {item.cover ? (
        <span class="news-cover" aria-hidden="true">
          {item.cover.kind === 'board' ? <HomeBoard code={item.cover.code} size={64} /> : <img src={homeImageUrl(item.cover.file)} alt="" />}
        </span>
      ) : null}
    </button>
  );
}
