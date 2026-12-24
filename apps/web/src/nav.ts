/**
 * 全站跳转：路由用开源的 wouter-preact（网址、浏览器历史、<Link>），换页动画用浏览器原生的视图过渡（View Transitions）。
 * 站内所有跳转都走这里：
 * - go()：往里走，历史里记上来处；手机返回手势和左上角返回都退回这里。
 * - up()：回上一层。上一条历史就是它时退一步，不是（比如直接打开的链接）就原地换成它。
 *   上一层可以传函数，轮到这一步时按当时的网址算；算出 null 表示已经到顶，按 goBack() 离开。
 * - goBack()：离开当前页。从站内来的退回来处，直接打开的去 fallback。
 * 跳转排队一个一个做：每一步都按做的那一刻的位置判断，连点返回也是一层一层退。
 * 进房间（/r/xxxxxx）不走这里，用整页打开：微信转发的是最初打开的网址。
 */
import { navigate, usePathname } from 'wouter-preact/use-browser-location';

export { useSearch } from 'wouter-preact/use-browser-location';

interface NavState {
  depth: number;
  from: string;
}

function here(): string {
  return location.pathname + location.search;
}

function state(): NavState | null {
  const s = history.state as Partial<NavState> | null;
  return s && typeof s.depth === 'number' ? (s as NavState) : null;
}

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => Promise<void>) => { updateCallbackDone: Promise<void> } };

let queue: Promise<void> = Promise.resolve();

/** 排队做一次跳转，播原生过渡：往里走和回来方向相反；浏览器不支持就直接换 */
function run(dir: 'in' | 'out', change: () => void | Promise<void>): void {
  queue = queue.then(
    () =>
      new Promise<void>((done) => {
        const doc = document as ViewTransitionDoc;
        // 等 Preact 把新页面画上
        const apply = () => Promise.resolve(change()).then(() => new Promise<void>((r) => setTimeout(r, 30)));
        if (!doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
          void apply().then(done, done);
          return;
        }
        document.documentElement.dataset.nav = dir;
        doc.startViewTransition(apply).updateCallbackDone.then(done, done);
        // 页面在后台不出帧时过渡会一直挂着，别让后面的跳转一直等
        setTimeout(done, 1500);
      }),
  );
}

/** 退一步，等浏览器真的退完 */
function back(): Promise<void> {
  return new Promise((resolve) => {
    addEventListener('popstate', () => resolve(), { once: true });
    history.back();
    setTimeout(resolve, 800);
  });
}

function push(url: string, replace: boolean): void {
  if (url === here()) return;
  const cur = state();
  if (replace) navigate(url, { replace: true, state: cur ?? { depth: 0, from: '' } });
  else {
    navigate(url, { state: { depth: (cur?.depth ?? 0) + 1, from: here() } satisfies NavState });
    scrollTo(0, 0);
  }
}

export function go(url: string, replace = false): void {
  run('in', () => push(url, replace));
}

function leave(fallback: string): void | Promise<void> {
  if ((state()?.depth ?? 0) > 0) return back();
  let fromSite = false;
  try {
    fromSite = !!document.referrer && new URL(document.referrer).origin === location.origin;
  } catch {
    /* 没有来处 */
  }
  if (fromSite && history.length > 1) return back();
  push(fallback, true);
}

export function up(target: string | (() => string | null), fallback = '/'): void {
  run('out', () => {
    const url = typeof target === 'string' ? target : target();
    if (url === null) return leave(fallback);
    const cur = state();
    if (cur && cur.depth > 0 && cur.from === url) return back();
    push(url, true);
  });
}

/** 只换当前页网址里的参数（筛选、页签），不播换页动画，历史里不多一层 */
export function setSearch(params: Record<string, string>): void {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  navigate(location.pathname + (q ? `?${q}` : ''), { replace: true, state: history.state });
}

export function goBack(fallback: string): void {
  run('out', () => leave(fallback));
}

/** 给 wouter 的 <Router hook>：<Link> 和 useLocation 的跳转也走 go() */
export function useNavLocation(): [string, (to: string, opts?: { replace?: boolean }) => void] {
  return [usePathname(), (to, opts) => go(to, opts?.replace)];
}
