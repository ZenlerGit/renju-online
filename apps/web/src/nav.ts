/**
 * 全站跳转：路由用开源的 wouter-preact（网址、浏览器历史、<Link>），换页动画用浏览器原生的视图过渡（View Transitions）。
 * 站内所有跳转都走这里：
 * - go()：往里走，历史里记上来处。
 * - up()：返回，按页面层级（backTree.ts）退到上一层，用替换，历史里不多记。安卓返回键和左上角返回都走这里。
 *   已经到顶没有上一层时，去 target（可以是函数，按当时的网址算）或 fallback。
 * 跳转排队一个一个做：每一步都按做的那一刻的位置判断，连点返回也是一层一层退。
 * 进房间（/r/xxxxxx）不走这里，用整页打开：微信转发的是最初打开的网址。
 */
import { navigate, usePathname } from 'wouter-preact/use-browser-location';
import { parentOf } from './backTree.ts';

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

/** 排队做一次跳转，播原生过渡：往里走和回来方向相反；浏览器不支持就直接换。
 *  过渡播完前整页不收点击，机器忙时要一两秒，所以要连着点的残局页直接换 */
function run(dir: 'in' | 'out', change: () => void | Promise<void>): void {
  queue = queue.then(
    () =>
      new Promise<void>((done) => {
        const doc = document as ViewTransitionDoc;
        // 等 Preact 把新页面画上
        const apply = () => Promise.resolve(change()).then(() => new Promise<void>((r) => setTimeout(r, 30)));
        if (!doc.startViewTransition || location.pathname === '/endgame' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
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

/** 安卓壳的返回键：有上一层就告诉壳，壳让网页往上跳；在最外层时壳自己处理退出 */
type AndroidBack = { setCanUp(v: boolean): void };

function syncAndroidBack(): void {
  (window as unknown as { renjuBack?: AndroidBack }).renjuBack?.setCanUp(parentOf(here()) !== null);
}

function push(url: string, replace: boolean): void {
  if (url === here()) return;
  const cur = state();
  if (replace) navigate(url, { replace: true, state: cur ?? { depth: 0, from: '' } });
  else {
    navigate(url, { state: { depth: (cur?.depth ?? 0) + 1, from: here() } satisfies NavState });
    scrollTo(0, 0);
  }
  syncAndroidBack();
}

export function go(url: string, replace = false): void {
  run('in', () => push(url, replace));
}

/** 返回：按页面层级退到上一层，用替换，不往历史里多记；没有上一层（已经到顶）就去 target 或 fallback */
export function up(target: string | (() => string | null) = '/', fallback = '/'): void {
  run('out', () => {
    const url = parentOf(here()) ?? (typeof target === 'string' ? target : target());
    push(url ?? fallback, true);
  });
}

/** 只换当前页网址里的参数（筛选、页签），不播换页动画，历史里不多一层 */
export function setSearch(params: Record<string, string>): void {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  navigate(location.pathname + (q ? `?${q}` : ''), { replace: true, state: history.state });
  syncAndroidBack();
}

// 安卓返回键调这里：和页面左上角返回是同一套层级
(window as unknown as { __renjuUp?: () => void }).__renjuUp = () => up();
syncAndroidBack();
addEventListener('popstate', syncAndroidBack);

/** 给 wouter 的 <Router hook>：<Link> 和 useLocation 的跳转也走 go() */
export function useNavLocation(): [string, (to: string, opts?: { replace?: boolean }) => void] {
  return [usePathname(), (to, opts) => go(to, opts?.replace)];
}
