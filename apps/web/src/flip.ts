/** 通用 FLIP 回弹动效：所有位移、展开、出现都走同一条弹簧，改 Z 就能一起调手感。 */

/** 阻尼比：1 不回弹，0.8 很轻（冲过约 1.5%），0.62 明显，0.42 强 */
export const Z = 0.8;
export const MS = 620;

/** t 是 0→1 的时间，返回 0→1 的进度，z < 1 时会冲过 1 再落回来 */
export function spring(t: number, z = Z): number {
  if (t >= 1) return 1;
  if (z >= 1) return 1 - Math.exp(-10 * t) * (1 + 10 * t);
  const w = 7 / z;
  const wd = w * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
}

function frames(ms: number, z: number, at: (p: number) => Keyframe): Keyframe[] {
  const n = Math.max(20, Math.round(ms / 16));
  return Array.from({ length: n + 1 }, (_, i) => ({ offset: i / n, ...at(spring(i / n, z)) }));
}

export function motionOk(): boolean {
  return typeof matchMedia === 'undefined' || !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function done(anims: (Animation | null)[]): Promise<void> {
  return Promise.allSettled(anims.map((a) => a?.finished)).then(() => undefined);
}

type Box = { left: number; top: number; width: number; height: number };

/** 平移 + 展开/收窄：el 已经在新布局里，从 first（旧位置）弹到现在的位置 */
export function flipFrom(el: HTMLElement | null, first: Box, ms = MS, z = Z): Animation | null {
  if (!el || !motionOk()) return null;
  const last = el.getBoundingClientRect();
  return el.animate(
    frames(ms, z, (p) => ({
      transformOrigin: '0 0',
      transform: `translate(${(first.left - last.left) * (1 - p)}px, ${(first.top - last.top) * (1 - p)}px)`,
      width: `${first.width + (last.width - first.width) * p}px`,
      height: `${first.height + (last.height - first.height) * p}px`,
    })),
    { duration: ms },
  );
}

/** 出现：从 (dx, dy, scale) 弹到原位并淡入 */
export function popIn(el: Element | null, { dx = 0, dy = 16, scale = 0.96, delay = 0, ms = MS } = {}): Animation | null {
  if (!el || !motionOk()) return null;
  return el.animate(
    frames(ms, Z, (p) => ({
      opacity: Math.min(1, Math.max(0, p * 1.6)),
      transform: `translate(${dx * (1 - p)}px, ${dy * (1 - p)}px) scale(${scale + (1 - scale) * p})`,
    })),
    { duration: ms, delay, fill: 'backwards' },
  );
}

/** 消失：往 (dx, dy) 散开并淡出。调用方在换完布局后 cancel() 或直接卸载元素 */
export function popOut(el: Element | null, { dx = 0, dy = 16, scale = 0.92, ms = 240 } = {}): Animation | null {
  if (!el || !motionOk()) return null;
  return el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(${scale})` }], {
    duration: ms,
    easing: 'cubic-bezier(.4,0,1,1)',
    fill: 'forwards',
  });
}

/** 从现在的位置弹到 target 的位置和大小（元素不动布局，只用 transform；结束后保持在那里） */
export function morphTo(el: HTMLElement | null, target: Box, ms = MS, z = Z): Animation | null {
  if (!el || !motionOk()) return null;
  const r = el.getBoundingClientRect();
  const sx = target.width / r.width;
  const sy = target.height / r.height;
  return el.animate(
    frames(ms, z, (p) => ({
      transformOrigin: '0 0',
      transform: `translate(${(target.left - r.left) * p}px, ${(target.top - r.top) * p}px) scale(${1 + (sx - 1) * p}, ${1 + (sy - 1) * p})`,
    })),
    { duration: ms, fill: 'forwards' },
  );
}
