import { useEffect, useState } from 'preact/hooks';
import { homeVisible, type NewsSummary, type SiteConfig } from '@renju/core';
import { Logo } from '../../components/Logo.tsx';
import { ModePlate } from '../../components/ModePlate.tsx';
import { AvatarCircle, ProfileDialog, useProfile } from '../../components/Profile.tsx';
import { Presence } from '../../components/Presence.tsx';
import { HomeSettings } from '../../components/Settings.tsx';
import { Link } from 'wouter-preact';
import { HomeCarousel } from './HomeCarousel.tsx';
import { QuickEntries } from './QuickEntries.tsx';
import { NewsRow } from './NewsList.tsx';
import { MyFrame, Purse } from '../../economy/parts.tsx';
import './home.css';

/** 首页最新几条资讯（不带正文） */
function useHomeNews(count: number): NewsSummary[] | null {
  const [items, setItems] = useState<NewsSummary[] | null>(null);
  useEffect(() => {
    if (count <= 0) return setItems([]);
    let alive = true;
    fetch(`/api/news?limit=${count}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d: { items?: NewsSummary[] }) => alive && setItems((d.items ?? []).filter((x) => x.audience.full)))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [count]);
  return items;
}

/** 完整模式首页：轮播大图、快捷入口、资讯，三块都在后台「内容 → 首页与开屏」里配（docs/规划-首页推广位.md） */
export function HomeFront({ site }: { site: SiteConfig }) {
  const h = site.home;
  const now = Date.now();
  // 双人成棋全关了，介绍它的那张也不显示
  const slides = h.carousel.items.filter((x) => homeVisible(x, 'full', now) && (x.id !== 'c-duo' || site.duo.modes.length > 0));
  const quick = h.quick.filter((x) => homeVisible(x, 'full', now));
  const news = useHomeNews(h.news.homeCount);
  const me = useProfile();
  const [profile, setProfile] = useState(false);
  return (
    <div class="tab-pane home-tab">
      <header class="home-head">
        <span class="home-brand">
          <Logo size={30} />
          <span class="home-name">群弈五子棋</span>
        </span>
        <span class="grow" />
        <ModePlate mode="full" />
        <HomeSettings />
      </header>
      <div class="home-me-row">
      <button type="button" class="home-me" aria-label={`我的名字：${me.name}，点击修改`} onClick={() => setProfile(true)}>
        <MyFrame><AvatarCircle avatar={me.avatar} name={me.name} size={28} /></MyFrame>
        <span>{me.name}</span>
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
        </svg>
      </button>
      <Purse />
      </div>
      <HomeCarousel items={slides} intervalSeconds={h.carousel.intervalSeconds} />
      <QuickEntries items={quick} />
      {news && news.length ? (
        <section class="home-news">
          <div class="sec-head">
            <h2>资讯</h2>
            <Link href="/news" class="sec-more">全部 ›</Link>
          </div>
          <div class="home-news-list">
            {news.map((n) => (
              <NewsRow key={n.id} item={n} cats={h.news.categories} />
            ))}
          </div>
        </section>
      ) : null}
      <div class="watermark home-mark">{site.texts.watermark}</div>
      <Presence show={profile}>{() => <ProfileDialog onClose={() => setProfile(false)} />}</Presence>
    </div>
  );
}
