/**
 * 安卓 App（android-shell）里的系统分享。
 * 系统 WebView 没有 navigator.share，App 挂了一个 window.RenjuShare（ShareBridge.java），弹安卓自己的分享面板。
 * 这里把它包成标准的 navigator.share / navigator.canShare，各处分享按钮照常调 navigator.share，不用分 App 和浏览器。
 * 没有 RenjuShare 的旧版 App 什么都不装，分享照旧退回复制链接。
 */
interface ShareBridge {
  share(id: number, title: string, text: string, url: string): boolean;
  /** 存进相册；较旧的 App 没有 */
  saveImage?(id: number, base64: string, mime: string, name: string): void;
  shareImage(id: number, base64: string, mime: string, title: string, text: string): boolean;
}

type Win = { RenjuShare?: ShareBridge; __renjuShare?: (id: number, result: string) => void; __renjuSave?: (id: number, result: SaveResult) => void };

/** saved 存好了；denied 还没有存储权限，已弹出授权；error 出错 */
export type SaveResult = 'saved' | 'denied' | 'error';

const IMAGE = /^image\/(png|jpeg|webp|gif)$/;

function base64Of(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** 这个 App 能把图片直接存进相册（浏览器和较旧的 App 不能） */
export const canSaveToAlbum = (): boolean => typeof (globalThis as unknown as Win).RenjuShare?.saveImage === 'function';

let saving = 0;
/** 把图片原样存进相册。App 的 WebView 下不了 blob: 地址，保存图片都走这里 */
export async function saveToAlbum(image: Blob, name: string): Promise<SaveResult> {
  const win = globalThis as unknown as Win;
  const data = await base64Of(image);
  return new Promise((resolve) => {
    const id = ++saving;
    win.__renjuSave = (done, result) => {
      if (done === id) resolve(result);
    };
    win.RenjuShare!.saveImage!(id, data, image.type, name);
  });
}

export function installAppShare(): void {
  const win = globalThis as unknown as Win;
  const bridge = win.RenjuShare;
  if (!bridge) return;
  const waiting = new Map<number, { resolve: () => void; reject: (e: unknown) => void }>();
  let next = 1;
  // 面板关掉、回到 App 是 done；面板打不开是 error
  win.__renjuShare = (id, result) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (result === 'done') w.resolve();
    else w.reject(new DOMException('share failed', 'DataError'));
  };
  const canShare = (data?: ShareData) => {
    const files = data?.files ?? [];
    return files.length === 0 || (files.length === 1 && IMAGE.test(files[0]!.type));
  };
  const share = async (data: ShareData = {}) => {
    if (!canShare(data)) throw new TypeError('只能分享一张图片');
    const id = next++;
    const done = new Promise<void>((resolve, reject) => waiting.set(id, { resolve, reject }));
    const file = data.files?.[0];
    const started = file
      ? bridge.shareImage(id, await base64Of(file), file.type, data.title ?? '', data.text ?? '')
      : bridge.share(id, data.title ?? '', data.text ?? '', data.url ?? '');
    if (!started) {
      waiting.delete(id);
      throw new DOMException('share unavailable', 'NotAllowedError');
    }
    // 系统分享面板盖住了页面：和浏览器里一样发一个 blur，等面板的页面（邀请弹窗）靠它判断面板打开了
    window.dispatchEvent(new Event('blur'));
    return done;
  };
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
  Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });
}
