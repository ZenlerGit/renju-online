import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { up } from '../../nav.ts';
import { ART_W } from './art.ts';
import './map.css';

interface Layout {
  height: number;
  svg: string;
  /** 打开时把这个高度放到屏幕中间偏下 */
  focusY: number;
}

/**
 * 整屏一张能上下滑的画，标题直接写在画上。
 * layout(一屏多高) 给出画多高、画什么；children 里带 data-fade 的（字、题号）滑到标题后面时淡掉，只留画。
 */
export function Scene({ kind, head, layout, deps, children }: { kind: string; head: ComponentChildren; layout: (screenH: number) => Layout; deps: unknown[]; children: (height: number) => ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const fit = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = size ? size.w / ART_W : 1;
  const screenH = size ? Math.ceil(size.h / scale) : 0;
  const art = useMemo(() => (size ? layout(screenH) : null), [screenH, ...deps]);

  const fade = () => {
    const el = box.current;
    if (!el || !bar.current) return;
    const edge = bar.current.offsetHeight;
    const top = el.getBoundingClientRect().top;
    for (const x of el.querySelectorAll<HTMLElement>('[data-fade]')) {
      x.style.opacity = String(Math.max(0, Math.min(1, (x.getBoundingClientRect().top - top - edge + 26) / 26)));
    }
  };
  useLayoutEffect(() => {
    if (!art) return;
    box.current!.scrollTop = (art.focusY - screenH * 0.58) * scale;
  }, [art]);
  useLayoutEffect(() => {
    if (art) fade();
  });

  return (
    <div class={`em-scene ${kind}`}>
      <div class="em-head" ref={bar}>
        <button type="button" class="em-back" onClick={() => up()} aria-label="返回">‹</button>
        {head}
      </div>
      <div class="em-scroll" ref={box} onScroll={fade}>
        {art ? (
          <div style={{ height: `${art.height * scale}px`, overflow: 'hidden' }}>
            <div class="em-canvas" style={{ height: `${art.height}px`, transform: `scale(${scale})` }}>
              <svg width={ART_W} height={art.height} aria-hidden="true" dangerouslySetInnerHTML={{ __html: art.svg }} />
              {children(art.height)}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 红底白字的层号印章 */
export function Seal({ text }: { text: string }) {
  return <span class={`em-seal${text.length > 1 ? ' two' : ''}`}>{text}</span>;
}
