import { splashFileUrl, type SplashPlay } from '@renju/core';

/**
 * 网页的开屏（docs/规划-安卓开屏.md 第七节）：打开首页时盖一层，放完淡出。
 * 放哪条由服务器写在首页的 window.splash 里，文件已经在下（App 里打开的不写，由 App 自己放）。
 */
declare global {
  var splash: { item: SplashPlay; file: Promise<Blob | null> } | undefined;
}

/** 网慢时最多等这么久，还没放出来就进首页 */
const READY_MS = 2500;

export function webSplash(): void {
  const splash = globalThis.splash;
  if (!splash) return;
  // 从站内别的页面过来、按返回键回来的不放
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav?.type === 'back_forward' || document.referrer.startsWith(`${location.origin}/`)) return;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play(splash.item, splash.file);
}

/** 后台「看效果」：当场下、带声音放 */
export const preview = (item: SplashPlay): void => play(item, fetch(splashFileUrl(item.file)).then((r) => (r.ok ? r.blob() : null)), true);

/** sound：点了按钮浏览器才让出声；还是不让就静音放 */
function play(item: SplashPlay, file: Promise<Blob | null>, sound = false): void {
  const root = document.createElement('div');
  root.className = 'web-splash';
  root.style.background = item.color;
  document.body.append(root);
  let src = '';
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    root.classList.add('out');
    setTimeout(() => {
      root.remove();
      URL.revokeObjectURL(src);
    }, 250);
  };
  let timer = setTimeout(close, READY_MS);
  const started = () => {
    root.classList.add('on');
    clearTimeout(timer);
    timer = setTimeout(close, item.seconds * 1000);
    if (!item.skippable) return;
    const skip = document.createElement('button');
    skip.textContent = '跳过';
    skip.onclick = close;
    root.append(skip);
  };
  void file
    .then((blob) => {
      if (closed) return;
      if (!blob) return close();
      src = URL.createObjectURL(blob);
      const el = document.createElement(item.file.endsWith('.mp4') ? 'video' : 'img');
      el.style.objectFit = item.fit;
      el.onerror = close;
      if (el instanceof HTMLVideoElement) {
        el.muted = !sound;
        el.playsInline = true;
        el.addEventListener('playing', started, { once: true });
        el.onended = close;
        el.src = src;
        root.append(el);
        return el.play().catch((e) => {
          if (!sound) throw e;
          el.muted = true;
          return el.play();
        });
      }
      el.onload = started;
      el.src = src;
      root.append(el);
    })
    .catch(close);
}
