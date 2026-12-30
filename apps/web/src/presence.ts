import { useEffect } from 'preact/hooks';
import { authHeaders, getUserId } from './identity.ts';

/**
 * 报自己在哪一页，给后台「在线玩家」看：打开、换页、回到前台时报一次，页面开着每 30 秒报一次，切到后台说一声。
 * 服务端见 apps/server/src/online.ts。
 */
const EVERY_MS = 30_000;

let doing = '';
let lastOp = Date.now();
let timer: number | undefined;

function report(): void {
  clearTimeout(timer);
  const away = document.visibilityState === 'hidden';
  if (!away) timer = window.setTimeout(report, EVERY_MS);
  void fetch('/api/rooms/here', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ userId: getUserId(), away, path: (location.pathname + location.search).slice(0, 300), doing: doing.slice(0, 60), idleSec: Math.min(86_400, Math.round((Date.now() - lastOp) / 1000)) }),
    keepalive: true,
  }).catch(() => {});
}

/** 换页时几处一起变，等一秒合成一次报 */
function soon(): void {
  if (document.visibilityState === 'hidden') return;
  clearTimeout(timer);
  timer = window.setTimeout(report, 1000);
}

export function startPresence(): void {
  for (const e of ['pointerdown', 'keydown', 'wheel']) addEventListener(e, () => (lastOp = Date.now()), { capture: true, passive: true });
  // pushState、replaceState 事件是 wouter 发的
  for (const e of ['pushState', 'replaceState', 'popstate']) addEventListener(e, soon);
  document.addEventListener('visibilitychange', report);
  soon();
}

/** 网址里看不出来的细节由页面自己报，比如做到第几级；离开这一页就清掉 */
export function useDoing(text: string | null | undefined): void {
  useEffect(() => {
    if (!text) return;
    doing = text;
    soon();
    return () => {
      doing = '';
      soon();
    };
  }, [text]);
}
