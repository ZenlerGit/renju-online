/** 安卓 App 的 WebView 在 UA 末尾带 RenjuApp/版本号（旧版只有 RenjuApp）；不在 App 里返回 null */
export function appVersion(): number | null {
  const m = /RenjuApp(?:\/(\d+))?/.exec(navigator.userAgent);
  if (!m) return null;
  return m[1] ? Number(m[1]) : 0;
}
