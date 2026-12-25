import { splashFileUrl, type SplashPlay } from '@renju/core';

/**
 * 网页的开屏（docs/规划-安卓开屏.md 第七节）：打开首页时盖一层，放完淡出。
 * 放哪条由服务器写在首页的 window.splash 里，文件已经开始下（App 里打开的不写，由 App 自己放）。
 * 文件下完后用原网址放（浏览器缓存里已有），视频按微信和 iPhone 的通用做法：静音、行内播放，
 * 微信里直接放被拒就在 WeixinJSBridge 的回调里再放一次。
 */
declare global {
  var splash: { item: SplashPlay; file: Promise<boolean> } | undefined;
  var WeixinJSBridge: { invoke(name: string, args: object, done: () => void): void } | undefined;
}

/** 网慢时最多等这么久，还没放出来就进首页 */
const READY_MS = 2500;

const inWeChat = /MicroMessenger/i.test(navigator.userAgent);

/** 开屏走到哪一步、为什么结束，每步带离打开页面的毫秒数；调试面板打开后由 main.tsx 发出去 */
const trace: string[] = [];
let traceEnded = false;
let traceReader: ((text: string) => void) | null = null;
const step = (s: string) => void trace.push(`${Math.round(performance.now())}ms ${s}`);
function endTrace(reason: string): void {
  if (traceEnded) return;
  step(`结束：${reason}`);
  traceEnded = true;
  traceReader?.(trace.join(' → '));
}
/** 开屏结束后（或已经结束）把整条经过交给 f，只给一次 */
export function readSplashTrace(f: (text: string) => void): void {
  if (traceEnded) f(trace.join(' → '));
  else traceReader = f;
}

export function webSplash(): void {
  const splash = globalThis.splash;
  if (!splash) return endTrace('服务器没写开屏（后台网页开关没开或不在上架时间）');
  // 从站内别的页面过来、按返回键回来的不放
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  step(`打开方式 ${nav?.type ?? '?'}，来源 ${document.referrer || '无'}`);
  if (nav?.type === 'back_forward') return endTrace('返回键回来的不放');
  if (document.referrer.startsWith(`${location.origin}/`)) return endTrace('从站内页面过来的不放');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return endTrace('手机设了减少动态效果');
  play(splash.item, splash.file);
}

/** 后台「看效果」：当场下、带声音放 */
export const preview = (item: SplashPlay): void => play(item, fetch(splashFileUrl(item.file)).then((r) => r.ok && r.blob().then(() => true)), true);

/** 微信给网页的接口准备好以后，在它的回调里做事（微信里视频要这样才让自动放） */
const inWeChatCallback = (): Promise<void> =>
  new Promise((done) => {
    const run = () => globalThis.WeixinJSBridge!.invoke('getNetworkType', {}, () => done());
    if (globalThis.WeixinJSBridge) run();
    else document.addEventListener('WeixinJSBridgeReady', run, { once: true });
  });

/** sound：点了按钮浏览器才让出声；还是不让就静音放 */
function play(item: SplashPlay, file: Promise<boolean>, sound = false): void {
  const url = splashFileUrl(item.file);
  step(`开始 ${item.file}`);
  const root = document.createElement('div');
  root.className = 'web-splash';
  root.style.background = item.color;
  document.body.append(root);
  let closed = false;
  const close = (reason: string) => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    endTrace(reason);
    root.classList.add('out');
    setTimeout(() => root.remove(), 250);
  };
  let timer = setTimeout(() => close(`等了 ${READY_MS / 1000} 秒还没开始放`), READY_MS);
  const started = () => {
    step('出画面');
    root.classList.add('on');
    clearTimeout(timer);
    timer = setTimeout(() => close(`放满 ${item.seconds} 秒`), item.seconds * 1000);
    if (!item.skippable) return;
    const skip = document.createElement('button');
    skip.textContent = '跳过';
    skip.onclick = () => close('点了跳过');
    root.append(skip);
  };
  void file
    .then((ok) => {
      step(ok ? '文件下完' : '文件没下到');
      if (closed) return;
      if (!ok) return close('文件没下到');
      if (!url.endsWith('.mp4')) {
        const img = document.createElement('img');
        img.style.objectFit = item.fit;
        img.onerror = () => close('图片打不开');
        img.onload = started;
        img.src = url;
        root.append(img);
        return;
      }
      const video = document.createElement('video');
      video.style.objectFit = item.fit;
      video.muted = !sound;
      video.playsInline = true;
      if (!sound) video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.setAttribute('x5-playsinline', '');
      video.setAttribute('x5-video-player-type', 'h5-page');
      video.preload = 'auto';
      for (const e of ['loadedmetadata', 'canplay', 'stalled']) video.addEventListener(e, () => step(e), { once: true });
      video.addEventListener('playing', started, { once: true });
      video.onended = () => close('放完');
      video.onerror = () => close(`视频出错 ${video.error?.code ?? '?'} ${video.error?.message ?? ''}`.trim());
      video.src = url;
      root.append(video);
      const attempt = (how: string) =>
        video.play().then(
          () => step(`play() 成功（${how}）`),
          (e: unknown) => {
            step(`play() 被拒（${how}）：${e instanceof Error ? `${e.name} ${e.message}` : String(e)}`);
            throw e;
          },
        );
      let p = attempt('直接');
      if (sound)
        p = p.catch(() => {
          video.muted = true;
          return attempt('静音再试');
        });
      if (inWeChat) p = p.catch(() => inWeChatCallback().then(() => attempt('微信接口回调里')));
      p.catch(() => close('浏览器不让自动放视频'));
    })
    .catch((e: unknown) => close(`出错 ${String(e)}`));
}
