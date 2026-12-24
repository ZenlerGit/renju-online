import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { usePathname } from 'wouter-preact/use-browser-location';
import { homeImageUrl, parseNewsBody, type NewsItem, type NewsSummary } from '@renju/core';
import { useSite } from '../site.ts';
import { up } from '../nav.ts';
import { openHomeLink } from '../homeLinks.ts';
import { markHomeSeen } from '../homeSeen.ts';
import { HomeBoard } from '../components/HomeBoard.tsx';
import { NewsCat, NewsRow } from './home/NewsList.tsx';
import './home/home.css';

const PAGE = 20;

/** 资讯：/news 是全部（可按分类筛），/news/<id> 是一条的正文 */
export function NewsPage() {
  const m = /^\/news\/(n-[0-9a-f]{12})\/?$/.exec(usePathname());
  return m ? <NewsArticle id={m[1]!} /> : <NewsListPage />;
}

function Top({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <header class="topbar">
      <button type="button" class="btn btn-sm" style={{ border: 'none', background: 'transparent', padding: '0 8px 0 0' }} onClick={onBack}>
        ‹ {title}
      </button>
    </header>
  );
}

function NewsListPage() {
  const site = useSite();
  const cats = site.home.news.categories;
  const [cat, setCat] = useState('');
  const [items, setItems] = useState<NewsSummary[] | null>(null);
  const [more, setMore] = useState(false);
  const load = (offset: number) => {
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(offset), ...(cat ? { category: cat } : {}) });
    fetch(`/api/news?${q}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d: { items?: NewsSummary[] }) => {
        const got = (d.items ?? []).filter((x) => x.audience.full);
        setItems((old) => (offset ? [...(old ?? []), ...got] : got));
        setMore((d.items ?? []).length === PAGE);
      })
      .catch(() => setItems((old) => old ?? []));
  };
  useEffect(() => {
    document.title = '资讯 · 群弈五子棋';
    setItems(null);
    load(0);
  }, [cat]);
  return (
    <div class="page">
      <Top title="首页" onBack={() => up('/')} />
      <div class="news-page">
        <h1 style={{ margin: '12px 0 0', fontSize: '22px' }}>资讯</h1>
        {cats.length > 1 ? (
          <div class="news-filter" role="group" aria-label="按分类看">
            {[{ key: '', name: '全部' }, ...cats].map((c) => (
              <button key={c.key} type="button" class={`chip${cat === c.key ? ' on' : ''}`} aria-pressed={cat === c.key} onClick={() => setCat(c.key)}>
                {c.name}
              </button>
            ))}
          </div>
        ) : null}
        <div class="home-news-list" style={{ marginTop: '10px' }}>
          {items === null ? <span class="small muted">加载中…</span> : null}
          {items && !items.length ? <span class="small muted">还没有资讯</span> : null}
          {(items ?? []).map((n) => (
            <NewsRow key={n.id} item={n} cats={cats} withSummary />
          ))}
        </div>
        {more ? (
          <button type="button" class="btn btn-block" style={{ marginTop: '12px' }} onClick={() => load(items?.length ?? 0)}>
            再看 {PAGE} 条
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** 正文里的 **加粗** */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
        /^\*\*[^*]+\*\*$/.test(part) ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>,
      )}
    </>
  );
}

function NewsArticle({ id }: { id: string }) {
  const site = useSite();
  const [item, setItem] = useState<NewsItem | null | 'missing'>(null);
  useEffect(() => {
    markHomeSeen(id);
    fetch(`/api/news/${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { item?: NewsItem } | null) => {
        setItem(d?.item ?? 'missing');
        if (d?.item) document.title = `${d.item.title} · 群弈五子棋`;
      })
      .catch(() => setItem('missing'));
  }, [id]);
  const back = () => up('/news');
  if (item === null) return <div class="page"><Top title="资讯" onBack={back} /></div>;
  if (item === 'missing')
    return (
      <div class="page">
        <Top title="资讯" onBack={back} />
        <p class="news-page small muted">这条资讯已经下架了</p>
      </div>
    );
  const d = new Date(item.publishAt);
  return (
    <div class="page">
      <Top title="资讯" onBack={back} />
      <article class="news-page news-article">
        <div class="news-meta">
          <NewsCat cats={site.home.news.categories} keyName={item.category} />
          <span>{`${d.getMonth() + 1} 月 ${d.getDate()} 日`}</span>
        </div>
        <h1>{item.title}</h1>
        {item.cover ? (
          <div class="news-cover-big" aria-hidden="true">
            {item.cover.kind === 'board' ? <HomeBoard code={item.cover.code} size={150} /> : <img src={homeImageUrl(item.cover.file)} alt="" />}
          </div>
        ) : null}
        <div class="news-body">
          {parseNewsBody(item.body).map((b, i) =>
            b.kind === 'p' ? (
              <p key={i}>
                <Rich text={b.text} />
              </p>
            ) : b.kind === 'board' ? (
              <HomeBoard key={i} code={b.code} size={220} />
            ) : (
              <img key={i} src={homeImageUrl(b.file)} alt="" />
            ),
          )}
        </div>
      </article>
      {item.button ? (
        <div class="news-foot">
          <button type="button" class="btn btn-primary btn-block" onClick={() => openHomeLink(item.button!.link, { slot: 'news', id: item.id })}>
            {item.button.text} ›
          </button>
        </div>
      ) : null}
    </div>
  );
}
