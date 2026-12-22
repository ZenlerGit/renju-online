/**
 * 站内前进和返回，统一走浏览器历史（wouter-preact 的 navigate / useSearch 管历史和重新渲染）。
 * - go()：前进一层，历史里记上来处，手机的返回手势和页面左上角返回都退回这里。
 * - backTo()：上一条历史就是它时退一步。
 * - up()：回上一层。上一条历史就是它时退一步，不是（比如直接打开的链接）就原地换成它。
 * - goBack()：离开这个页面。从站内来的退回来处，直接打开的去 fallback。
 */
import { navigate } from 'wouter-preact/use-browser-location';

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

export function go(url: string, replace = false): void {
  if (url === here()) return;
  const cur = state();
  if (replace) navigate(url, { replace: true, state: cur ?? { depth: 0, from: '' } });
  else navigate(url, { state: { depth: (cur?.depth ?? 0) + 1, from: here() } satisfies NavState });
}

/** 上一条历史正好是 url 就退一步，返回有没有退 */
export function backTo(url: string): boolean {
  const cur = state();
  if (!cur || cur.depth <= 0 || cur.from !== url) return false;
  history.back();
  return true;
}

export function up(url: string): void {
  if (!backTo(url)) go(url, true);
}

export function goBack(fallback: string): void {
  if ((state()?.depth ?? 0) > 0) {
    history.back();
    return;
  }
  let fromSite = false;
  try {
    fromSite = !!document.referrer && new URL(document.referrer).origin === location.origin;
  } catch {
    /* 没有来处 */
  }
  if (fromSite && history.length > 1) history.back();
  else location.replace(fallback);
}
