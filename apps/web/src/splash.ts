import { SPLASH_FILE, SPLASH_URL, splashFileUrl, splashNow, type SplashPlay } from '@renju/core';
import { inAndroidApp } from './components/Invite.tsx';

/**
 * 网页的开屏（docs/规划-安卓开屏.md 第七节）：打开首页时盖一层，放上次已经下好的那条，放完淡出。
 * App 里由 App 自己放，这里不放；一次打开只放一次，点链接直接进房间、做题的不放。
 */
const KEY = 'renju.splash';
const SEEN = 'renju.splash.seen';
/** 这么久还没放出来就直接进首页 */
const READY_MS = 1500;

export function webSplash(): void {
  if (inAndroidApp() || location.pathname === '/manage') return;
  try {
    if (sessionStorage.getItem(SEEN)) return;
    sessionStorage.setItem(SEEN, '1');
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]') as SplashPlay[];
    const item = splashNow(saved, Date.now());
    if (item && location.pathname === '/' && !matchMedia('(prefers-reduced-motion: reduce)').matches) play(item);
  } catch {
    return; // 存不了东西（隐私模式）就不放
  }
  // 等页面自己的东西下完，再下新的给下次用
  const later = () => setTimeout(() => void refresh().catch(() => {}), 3000);
  if (document.readyState === 'complete') later();
  else addEventListener('load', later, { once: true });
}

/** 后台存了新的开屏：马上下好，这个标签页接着去首页就放新的 */
export async function splashSaved(): Promise<void> {
  await refresh();
  sessionStorage.removeItem(SEEN);
}

/** 文件都下好了才记下来，所以记着的一定能马上放 */
async function refresh(): Promise<void> {
  const r = await fetch(`${SPLASH_URL}?for=web`);
  if (!r.ok) return;
  const { items } = (await r.json()) as { items: SplashPlay[] };
  for (const x of items) if (!(SPLASH_FILE.test(x.file) && (await load(x.file)))) return;
  localStorage.setItem(KEY, JSON.stringify(items));
}

const load = (file: string): Promise<Blob | null> => fetch(splashFileUrl(file), { cache: 'force-cache' }).then((r) => (r.ok ? r.blob() : null));

/** sound：后台「看效果」用，点了按钮浏览器才让出声；还是不让就静音放 */
export function play(item: SplashPlay, sound = false): void {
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
    clearTimeout(timer);
    timer = setTimeout(close, item.seconds * 1000);
    if (!item.skippable) return;
    const skip = document.createElement('button');
    skip.textContent = '跳过';
    skip.onclick = close;
    root.append(skip);
  };
  void load(item.file)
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
