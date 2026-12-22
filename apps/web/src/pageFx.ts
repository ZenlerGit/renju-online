/**
 * 页面之间的转场（参照那段小游戏视频的手法）：
 * - 离开：页面上的各块往外散开（上面的往上、下面的往下、左右的往两边），同时变模糊、变淡，
 *   被点的那一块往前放大淡出；整屏化成一片暖色光晕，然后跳转。
 * - 进入：先被光晕盖着，等内容渲染出来，各块从略微偏移、模糊的状态依次归位、变清晰。
 * 站内的普通链接自动接管（target、下载、仅锚点、data-nofx 的除外）；代码里跳转用 leaveTo()。
 * 复盘页顶部有开关可以关掉，方便对比；系统开了“减少动态效果”时也不播。
 *
 * 动画是按块做的，不对整页做 transform / filter：那样会让页面里 position: fixed 的底栏在动画期间错位。
 */

const KEY = 'renju.pageFx';
const ARRIVE = 'renju.fxArrive';
const LEAVE_MS = 380;

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function pageFxOn(): boolean {
  if (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  return safe(() => localStorage.getItem(KEY) !== 'off', true);
}

export function setPageFx(on: boolean): void {
  safe(() => localStorage.setItem(KEY, on ? 'on' : 'off'), undefined);
}

function veil(): HTMLElement {
  let v = document.querySelector<HTMLElement>('.fx-veil');
  if (!v) {
    v = document.createElement('div');
    v.className = 'fx-veil';
    v.setAttribute('aria-hidden', 'true');
    document.body.appendChild(v);
  }
  return v;
}

/** 页面容器：有 .page 用它，没有就用 #app 下第一个元素（残局页等） */
function pageEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>('#app .page') ?? (document.getElementById('app')?.firstElementChild as HTMLElement | null);
}

/** 参与动画的各块：页面容器的直接子元素（不可见的跳过） */
function blocks(): HTMLElement[] {
  const page = pageEl();
  if (!page) return [];
  return Array.from(page.children).filter((el): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  });
}

/** 播离开动画，然后跳转。from：被点的元素（它往前放大淡出，其余散开） */
export function leaveTo(href: string, from?: Element | null): void {
  if (!pageFxOn()) {
    location.href = href;
    return;
  }
  safe(() => sessionStorage.setItem(ARRIVE, String(Date.now())), undefined);
  veil();
  const cx = innerWidth / 2;
  const cy = innerHeight / 2;
  const hit = from ? blocks().find((b) => b.contains(from)) : undefined;
  for (const b of blocks()) {
    const r = b.getBoundingClientRect();
    const mx = r.left + r.width / 2 - cx;
    const my = r.top + r.height / 2 - cy;
    // 离中心越远散得越开；很宽的块（几乎占满一行）只上下走
    const wide = r.width > innerWidth * 0.7;
    const dx = wide ? 0 : Math.sign(mx) * Math.min(90, 30 + Math.abs(mx) * 0.4);
    const dy = Math.sign(my || -1) * Math.min(140, 40 + Math.abs(my) * 0.35);
    const fixed = getComputedStyle(b).position === 'fixed';
    b.style.setProperty('--fx-x', `${b === hit ? 0 : dx}px`);
    b.style.setProperty('--fx-y', `${b === hit ? 0 : fixed ? 80 : dy}px`);
    b.style.setProperty('--fx-s', b === hit ? '1.06' : '0.94');
    b.style.setProperty('--fx-d', `${b === hit ? 0 : Math.round(Math.min(80, Math.abs(my) * 0.12))}ms`);
    b.classList.add('fx-out');
  }
  // 弹窗也一起淡掉
  document.querySelectorAll<HTMLElement>('.presence, .overlay').forEach((o) => o.classList.add('fx-out-plain'));
  document.documentElement.classList.remove('fx-arriving');
  document.documentElement.classList.add('fx-leaving');
  window.setTimeout(() => (location.href = href), LEAVE_MS);
}

function arrive(): void {
  const root = document.documentElement;
  root.classList.remove('fx-holding');
  root.classList.add('fx-arriving');
  blocks().forEach((b, i) => {
    const fixed = getComputedStyle(b).position === 'fixed';
    b.style.setProperty('--fx-d', `${Math.min(i, 6) * 35}ms`);
    b.classList.add(fixed ? 'fx-in-up' : 'fx-in');
  });
  window.setTimeout(() => {
    root.classList.remove('fx-arriving');
    document.querySelectorAll('.fx-in, .fx-in-up').forEach((b) => b.classList.remove('fx-in', 'fx-in-up'));
  }, 900);
}

/** 内容渲染好了没有：页面容器出现并且有几块内容（房间页要等连上服务器） */
function ready(): boolean {
  const page = pageEl();
  if (!page) return false;
  if (/^\/r\//.test(location.pathname)) return !!document.querySelector('.room-page') || !!page.querySelector('h1');
  return page.childElementCount >= 2;
}

/** 页面加载时调用一次：如果是从带转场的链接过来的，就播进入动画；并接管站内链接 */
export function initPageFx(): void {
  const t = Number(safe(() => sessionStorage.getItem(ARRIVE), null) ?? 0);
  safe(() => sessionStorage.removeItem(ARRIVE), undefined);
  if (t && Date.now() - t < 4000 && pageFxOn()) {
    const root = document.documentElement;
    veil();
    root.classList.add('fx-holding'); // 先用光晕盖住
    const app = document.getElementById('app')!;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      mo.disconnect();
      requestAnimationFrame(arrive);
    };
    const mo = new MutationObserver(() => ready() && go());
    mo.observe(app, { childList: true, subtree: true });
    if (ready()) go();
    window.setTimeout(go, 2500);
  }

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.target || a.hasAttribute('download') || a.hasAttribute('data-nofx') || a.origin !== location.origin) return;
    if (a.pathname === location.pathname && a.search === location.search) return; // 同一页（锚点）
    if (/^\/admin/.test(a.pathname)) return;
    e.preventDefault();
    leaveTo(a.href, a);
  });

  // 浏览器“返回”从缓存里恢复页面时，去掉离开时的状态
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    document.documentElement.classList.remove('fx-leaving', 'fx-arriving', 'fx-holding');
    document.querySelectorAll('.fx-out, .fx-out-plain').forEach((b) => b.classList.remove('fx-out', 'fx-out-plain'));
  });
}
