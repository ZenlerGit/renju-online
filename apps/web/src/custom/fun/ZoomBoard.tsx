import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { BoardSize } from '@renju/core';

const MAX = 4;

/** 大棋盘的外框：一开始整盘都看得到，双指捏合放大（电脑上 Ctrl + 滚轮），放大后单指拖动 */
export function ZoomBoard({ size, children }: { size: BoardSize; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current!;
    let zoom = 1;
    inner.current!.style.width = '100%';
    /** 放大到 next 倍；屏幕上 (x, y) 处的棋盘挪到 (toX, toY) */
    const zoomTo = (next: number, x: number, y: number, toX = x, toY = y) => {
      const r = el.getBoundingClientRect();
      const to = Math.min(MAX, Math.max(1, next));
      const left = ((el.scrollLeft + x - r.left) * to) / zoom - (toX - r.left);
      const top = ((el.scrollTop + y - r.top) * to) / zoom - (toY - r.top);
      zoom = to;
      inner.current!.style.width = `${zoom * 100}%`;
      el.scrollLeft = left;
      el.scrollTop = top;
    };
    const fingers = (e: TouchEvent) => {
      const [a, b] = [e.touches[0]!, e.touches[1]!];
      return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, gap: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
    };
    let last: ReturnType<typeof fingers> | null = null;
    const touch = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        last = null;
        return;
      }
      e.preventDefault();
      const now = fingers(e);
      if (last && e.type === 'touchmove') zoomTo((zoom * now.gap) / Math.max(1, last.gap), last.x, last.y, now.x, now.y);
      last = now;
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomTo(zoom * Math.exp(-e.deltaY / 200), e.clientX, e.clientY);
    };
    const names = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;
    for (const n of names) el.addEventListener(n, touch, { passive: false });
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      for (const n of names) el.removeEventListener(n, touch);
      el.removeEventListener('wheel', wheel);
    };
  }, [size.w, size.h]);

  // 宽高比和 Board 的画布一致：每格 24，四边各留 22
  return (
    <div ref={box} class="pz-zoom" style={{ aspectRatio: `${size.w * 24 + 20} / ${size.h * 24 + 20}` }}>
      <div ref={inner}>{children}</div>
    </div>
  );
}
