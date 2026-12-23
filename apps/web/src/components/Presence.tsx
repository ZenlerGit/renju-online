import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { VNode } from 'preact';
import { animate } from 'motion/mini';
import { spring } from 'motion';

/**
 * 弹窗的进出动画（Motion 弹簧）。
 * - 打开：如果是刚点了某个按钮打开的，弹层从那个按钮的位置放大、移到最终位置；否则底部弹层从下面滑上来，对话框轻轻放大。
 * - 关闭：先播退出动画（缩回原来的按钮，或滑下去），播完再卸载。
 * children 是函数：show 为 false 时不再求值（里面可以放心用 memberTarget 之类的变量）。
 */

/** 最近一次点到的按钮位置：弹窗打开时拿来当起点 */
let lastTap: { rect: DOMRect; at: number } | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (e) => {
      const el = (e.target as Element | null)?.closest?.('button, a, [role="button"]');
      if (el) lastTap = { rect: el.getBoundingClientRect(), at: Date.now() };
    },
    true,
  );
}

/** 刚点到的按钮位置（0.8 秒内），给弹框定位用 */
export function lastTapRect(): DOMRect | null {
  return lastTap && Date.now() - lastTap.at < 800 ? lastTap.rect : null;
}

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPRING = { type: spring, visualDuration: 0.38, bounce: 0.18 };
const OUT = { duration: 0.2, ease: 'easeIn' } as const;

/** 从 from（按钮）到 to（弹层）的变换：平移到按钮中心，等比缩到按钮大小 */
function fromRect(from: DOMRect, to: DOMRect): string {
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const s = Math.max(0.12, Math.min(from.width / to.width, from.height / to.height, 1));
  return `translate(${dx}px, ${dy}px) scale(${s})`;
}

export function Presence({ show, children }: { show: boolean; children: () => VNode | null | false }) {
  const last = useRef<VNode | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** 打开时的按钮位置（关闭时缩回去） */
  const origin = useRef<DOMRect | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [, rerender] = useState(0);
  const prev = useRef(false);
  if (show) last.current = children() || null;
  // show 刚变 false：同一次渲染里就进入“离开”状态，免得先卸载一帧
  const closing = !show && (leaving || prev.current) && !!last.current;

  useLayoutEffect(() => {
    const was = prev.current;
    prev.current = show;
    const root = box.current;
    const overlay = root?.querySelector<HTMLElement>('.overlay');
    const panel = overlay?.querySelector<HTMLElement>(':scope > .sheet, :scope > .dialog, :scope > .pop, :scope > [role="dialog"]') ?? null;
    if (show && !was) {
      setLeaving(false);
      origin.current = lastTap && Date.now() - lastTap.at < 800 ? lastTap.rect : null;
      if (!overlay || !panel || reduced()) return;
      animate(overlay, { opacity: [0, 1] }, { duration: 0.2, ease: 'easeOut' });
      const to = panel.getBoundingClientRect();
      const start = origin.current ? fromRect(origin.current, to) : panel.classList.contains('sheet') ? `translateY(${to.height}px)` : 'scale(0.9)';
      animate(panel, { transform: [start, 'translate(0px, 0px) scale(1)'], opacity: [origin.current ? 0.2 : panel.classList.contains('sheet') ? 1 : 0, 1] }, SPRING);
      return;
    }
    if (!show && was) {
      if (!last.current) return;
      setLeaving(true);
      // 没有动画时同一轮里 true 又改回 false，Preact 会当成没变不重画，所以另外强制重画一次
      const done = () => {
        last.current = null;
        setLeaving(false);
        rerender((n) => n + 1);
      };
      if (!overlay || !panel || reduced()) return done();
      const to = panel.getBoundingClientRect();
      const end = origin.current ? fromRect(origin.current, to) : panel.classList.contains('sheet') ? `translateY(${to.height}px)` : 'scale(0.94)';
      animate(overlay, { opacity: 0 }, { duration: 0.2, ease: 'easeIn' });
      void Promise.resolve(animate(panel, { transform: end, opacity: origin.current || !panel.classList.contains('sheet') ? 0 : 1 }, OUT)).then(done, done);
    }
  }, [show]);

  if (!show && !closing) return null;
  return (
    <div ref={box} class={`presence${closing ? ' leaving' : ''}`} aria-hidden={closing ? 'true' : undefined}>
      {last.current}
    </div>
  );
}
