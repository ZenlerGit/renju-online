/**
 * 安卓 App 里从别的 App 拖图片进来：系统 WebView 太旧、自己不会收时，App 读出图片交给 window.__renjuDrop（DropBridge.java）。
 * 新的 WebView 和手机浏览器走网页标准的 drop 事件，不经过这里。
 */
type Win = { __renjuDrop?: (type: string, base64: string) => void };

/** 识谱弹框开着时收图；返回关掉的函数 */
export function onAppDrop(take: (f: File | undefined) => void): () => void {
  const win = window as unknown as Win;
  win.__renjuDrop = (type, base64) => take(base64 ? new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'drop', { type }) : undefined);
  return () => {
    delete win.__renjuDrop;
  };
}
