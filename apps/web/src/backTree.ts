/**
 * 页面层级：每个网址的上一层。安卓返回键和页面左上角返回都按这里往外退，不看浏览历史。
 * 有查询参数的，去掉最后一个参数；没有的，先看下面 OVERRIDES，再去掉最后一段路径；到 / 为止。
 * 新页面一般不用写；要特别指定的（比如房间的上一层是首页）写进 OVERRIDES。
 */
const OVERRIDES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^\/p\/(new|\d{8})\/?$/, () => '/plaza'],
  [/^\/p\/(\d{8})\/.+$/, (m) => `/p/${m[1]}`],
  [/^\/news\/n-[0-9a-f]{12}\/?$/, () => '/news'],
  [/^\/learn\/c\/.+$/, () => '/learn/basics'],
  [/^\/learn\/starter\/.+$/, () => '/learn/book'],
  [/^\/learn\/book\/(?!all$)[^/]+$/, () => '/learn/book/all'],
  [/^\/learn\/[^/]+$/, () => '/learn'],
  [/^\/vcf\/?$/, () => '/endgame'],
];

/** 这一页的上一层（站内网址，不含域名）；已经在最外层返回 null */
export function parentOf(url: string): string | null {
  const u = new URL(url, 'http://local');
  const path = u.pathname.replace(/\/+$/, '') || '/';
  if (/^\/r\/\d{6}$/.test(path)) return '/';
  if (path === '/study') return '/practice';
  const keys = [...new Set([...u.searchParams.keys()])];
  if (keys.length) {
    const left = new URLSearchParams(u.searchParams);
    left.delete(keys[keys.length - 1]!);
    const q = left.toString();
    return path + (q ? `?${q}` : '');
  }
  for (const [re, to] of OVERRIDES) {
    const m = path.match(re);
    if (m) return to(m);
  }
  if (path === '/') return null;
  const cut = path.slice(0, path.lastIndexOf('/'));
  return cut || '/';
}
