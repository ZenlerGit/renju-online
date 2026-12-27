import { animate } from 'motion/mini';
import { spring } from 'motion';

/** 通用 FLIP 回弹动效：位移、展开、出现都走 Motion 的弹簧，改 Z 就能一起调手感。 */

/** 阻尼比：1 不回弹，0.8 很轻（冲过约 1.5%），0.62 明显，0.42 强 */
export const Z = 0.8;
export const MS = 620;

/** 把「阻尼比 z、约 ms 毫秒落定」换成 Motion 的 stiffness/damping（质量 1）。
 *  旧实现的固有角频率：z<1 时 7/z 每个单位时长，z>=1 时 10 每个单位时长。 */
function springOf(ms: number, z: number) {
  const w = (z >= 1 ? 10 : 7 / z) / (ms / 1000);
  return { type: spring, stiffness: w * w, damping: 2 * Math.min(z, 1) * w };
}

export function motionOk(): boolean {
  return typeof matchMedia === 'undefined' || !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type Box = { left: number; top: number; width: number; height: number };

/** 平移 + 展开/收窄：el 已经在新布局里，从 first（旧位置）弹到现在的位置 */
export function flipFrom(el: HTMLElement | null, first: Box, ms = MS, z = Z): void {
  if (!el || !motionOk()) return;
  const last = el.getBoundingClientRect();
  el.style.transformOrigin = '0 0';
  const clear = () => {
    el.style.transformOrigin = '';
  };
  const a = animate(
    el,
    {
      transform: [`translate(${first.left - last.left}px, ${first.top - last.top}px)`, 'translate(0px, 0px)'],
      width: [`${first.width}px`, `${last.width}px`],
      height: [`${first.height}px`, `${last.height}px`],
    },
    springOf(ms, z),
  );
  void Promise.resolve(a).then(clear, clear);
}

/** 出现：从 (dx, dy, scale) 弹到原位并淡入 */
export function popIn(el: Element | null, { dx = 0, dy = 16, scale = 0.96, delay = 0, ms = MS } = {}): void {
  if (!el || !motionOk()) return;
  animate(
    el,
    {
      opacity: [0, 1],
      transform: [`translate(${dx}px, ${dy}px) scale(${scale})`, 'translate(0px, 0px) scale(1)'],
    },
    { ...springOf(ms, Z), delay: delay / 1000 },
  );
}
