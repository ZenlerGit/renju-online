import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { OpeningLabel } from '@renju/core';
import { DEFAULT_OPENING_LAYOUT, type OpeningLayoutConfig } from './room/roomLayout.ts';

/** 开局名下面那行小字：标准开局写“直指 · D4”，别的写“自定义开局” */
function subtitle(label: OpeningLabel): string {
  const m = /^(direct|indirect)-(\d+)$/.exec(label.id);
  if (label.kind === 'standard' && m) return `${m[1] === 'direct' ? '直指' : '斜指'} · ${m[1] === 'direct' ? 'D' : 'I'}${m[2]}`;
  return label.kind === 'standard' ? '标准开局' : '自定义开局';
}

/**
 * 开局名：正常对局开出某个开局时，在棋盘下半部分中间弹出大图，停一会儿，再一边缩小一边飞到左下角角标
 * （和水印同一行）。复盘等非正常对局不传 animate，只显示角标。位置/大小都可在 /debug/room 调。点角标看介绍。
 */
export function OpeningBadge({
  label,
  animate = false,
  layout,
  debugMode,
  debugShowSplash = false,
}: {
  label: OpeningLabel | null;
  animate?: boolean;
  layout?: OpeningLayoutConfig;
  debugMode?: boolean;
  debugShowSplash?: boolean;
}) {
  const [splash, setSplash] = useState(false);
  const [details, setDetails] = useState(false);
  const badge = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const cfg = layout ?? DEFAULT_OPENING_LAYOUT;

  useEffect(() => {
    if (debugMode) {
      setSplash(debugShowSplash);
      return;
    }
    if (!label || !animate) {
      setSplash(false);
      return;
    }
    setSplash(true);
    const timer = window.setTimeout(() => setSplash(false), 2300);
    return () => window.clearTimeout(timer);
  }, [label?.id, animate, debugMode, debugShowSplash]);

  // 算出大字飞到角标的位移和缩放，交给 CSS 动画
  useLayoutEffect(() => {
    if (debugMode) return;
    const b = badge.current,
      c = card.current;
    if (!splash || !b || !c) return;
    const br = b.getBoundingClientRect(),
      cr = c.getBoundingClientRect();
    c.style.setProperty('--dx', `${br.left + br.width / 2 - (cr.left + cr.width / 2)}px`);
    c.style.setProperty('--dy', `${br.top + br.height / 2 - (cr.top + cr.height / 2)}px`);
    c.style.setProperty('--s', String(Math.max(0.15, br.width / Math.max(1, cr.width))));
    c.classList.add('go');
  }, [splash, label?.id, debugMode]);

  if (!label) return null;

  const badgeStyle = {
    left: `${cfg.badge.x}%`,
    top: `${cfg.badge.y}%`,
    bottom: 'auto',
    // 角标按左边缘定位（和水印同一行靠左），纵向居中
    transform: `translate(0, -50%) scale(${cfg.badge.scale})`,
    transformOrigin: 'left center',
  };
  const splashStyle = {
    left: `${cfg.splash.x}%`,
    top: `${cfg.splash.y}%`,
    transform: `translate(-50%, -50%) scale(${cfg.splash.scale})`,
    ...(debugMode && debugShowSplash ? { opacity: 1, animation: 'none' } : null),
  };

  return (
    <>
      <button
        ref={badge}
        type="button"
        class={`opening-badge${splash && !debugMode ? ' waiting' : ''}`}
        style={badgeStyle}
        onClick={() => setDetails(true)}
        aria-label={`${label.name}开局，查看介绍`}
      >
        {label.name} <span aria-hidden="true">ⓘ</span>
      </button>
      {splash ? (
        <div ref={card} class="opening-splash" style={splashStyle} aria-hidden="true">
          <span class="opening-splash-name">{label.name}</span>
          <span class="opening-splash-sub">{subtitle(label)}</span>
        </div>
      ) : null}
      {details ? (
        <div class="opening-modal-backdrop" onClick={() => setDetails(false)} role="presentation">
          <section class="opening-modal" role="dialog" aria-modal="true" aria-label={`${label.name}开局介绍`} onClick={(e) => e.stopPropagation()}>
            <button class="opening-modal-close" aria-label="关闭" onClick={() => setDetails(false)}>×</button>
            <span class="tiny muted">{subtitle(label)}</span>
            <h2>{label.name}</h2>
            <p>{label.intro || '暂无开局介绍。'}</p>
          </section>
        </div>
      ) : null}
    </>
  );
}
