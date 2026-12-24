import { useEffect, useRef, useState } from 'preact/hooks';
import EmblaCarousel, { type EmblaCarouselType } from 'embla-carousel';
import Autoplay from 'embla-carousel-autoplay';
import { homeImageUrl, type CarouselItem } from '@renju/core';
import { HomeBoard } from '../../components/HomeBoard.tsx';
import { homeSeen } from '../../homeSeen.ts';
import { openHomeLink } from '../../homeLinks.ts';

/** 手机开了「减少动态」：不自动切、切换不做滑动 */
function useReducedMotion(): boolean {
  const [on, set] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const upd = () => set(mq.matches);
    mq.addEventListener('change', upd);
    return () => mq.removeEventListener('change', upd);
  }, []);
  return on;
}

/** 首页轮播大图：Embla 负责滑动、循环和自动切换；圆点和左右箭头自己画 */
export function HomeCarousel({ items, intervalSeconds }: { items: CarouselItem[]; intervalSeconds: number }) {
  const viewport = useRef<HTMLDivElement>(null);
  const api = useRef<EmblaCarouselType | null>(null);
  const [index, setIndex] = useState(0);
  const reduced = useReducedMotion();
  const many = items.length > 1;
  const key = items.map((x) => x.id).join(',');

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const auto = many && intervalSeconds > 0 && !reduced;
    const embla = EmblaCarousel(el, { loop: many, watchDrag: many, duration: reduced ? 10 : 25 }, auto ? [Autoplay({ delay: intervalSeconds * 1000, stopOnInteraction: false, stopOnMouseEnter: true })] : []);
    api.current = embla;
    const onSelect = () => setIndex(embla.selectedScrollSnap());
    embla.on('select', onSelect);
    onSelect();
    // 页面切到后台时停，回来再接着切
    const onVis = () => {
      const a = embla.plugins().autoplay;
      if (!a) return;
      if (document.visibilityState === 'visible') a.play();
      else a.stop();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      embla.destroy();
      api.current = null;
    };
  }, [key, intervalSeconds, reduced]);

  if (!items.length) return null;
  return (
    <section class="hc" aria-roledescription="轮播" aria-label="新玩法和新功能">
      <div class="hc-viewport" ref={viewport}>
        <div class="hc-track">
          {items.map((it, i) => {
            const isNew = it.badge === 'new' && !homeSeen(it.id);
            const open = () => openHomeLink(it.link, { slot: 'carousel', id: it.id });
            const body = (
              <>
                <span class="hc-text">
                  <span class="hc-tags">
                    {it.tag ? <span class="hc-tag">{it.tag}</span> : null}
                    {isNew ? <span class="badge-new">新</span> : it.badge === 'hot' ? <span class="badge-new">热门</span> : it.badge === 'limited' ? <span class="badge-new">限时</span> : null}
                  </span>
                  <b class="hc-title">{it.title}</b>
                  {it.sub ? <span class="hc-sub">{it.sub}</span> : null}
                  <span class="grow" />
                  {it.button ? (
                    <button type="button" class="hc-btn" onClick={open}>
                      {it.button} ›
                    </button>
                  ) : null}
                </span>
                {it.picture ? (
                  <span class="hc-pic" aria-hidden="true">
                    {it.picture.kind === 'board' ? <HomeBoard code={it.picture.code} size={124} /> : <img src={homeImageUrl(it.picture.file)} alt="" />}
                  </span>
                ) : null}
              </>
            );
            const label = `第 ${i + 1} 张，共 ${items.length} 张：${it.title}`;
            // 有按钮就点按钮；没按钮整张是一个按钮
            return it.button ? (
              <div key={it.id} class={`hc-slide hc-${it.theme}`} role="group" aria-roledescription="一张" aria-label={label}>
                {body}
              </div>
            ) : (
              <button key={it.id} type="button" class={`hc-slide hc-${it.theme}`} aria-label={label} onClick={open}>
                {body}
              </button>
            );
          })}
        </div>
      </div>
      {many ? (
        <div class="hc-dots">
          <button type="button" class="hc-arrow" aria-label="上一张" onClick={() => api.current?.scrollPrev()}>‹</button>
          {items.map((it, i) => (
            <button key={it.id} type="button" class="hc-dot" aria-label={`第 ${i + 1} 张：${it.title}`} aria-current={i === index ? 'true' : undefined} onClick={() => api.current?.scrollTo(i)}>
              <i class={i === index ? 'on' : ''} />
            </button>
          ))}
          <button type="button" class="hc-arrow" aria-label="下一张" onClick={() => api.current?.scrollNext()}>›</button>
        </div>
      ) : null}
    </section>
  );
}
