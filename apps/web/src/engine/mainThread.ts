import { createHost, type FromWorker, type RapfiFactory, type ToWorker } from './host.ts';

/**
 * 引擎在自己的线程（多线程网页版）或进程（安卓 App 的原生版，native.ts）里算，页面里只收发消息：
 * 对外长得像一个 Worker，analyze.ts 各种版本一样用。
 */

/** 多线程网页版（和「五子棋计算器」一样）用 <script> 加载胶水脚本，Emscripten 才能拿到脚本地址给子线程用 */
const loading = new Map<string, Promise<RapfiFactory>>();
function loadScript(url: string): Promise<RapfiFactory> {
  const old = loading.get(url);
  if (old) return old;
  const p = new Promise<RapfiFactory>((ok, fail) => {
    const el = document.createElement('script');
    el.src = url;
    el.async = true;
    el.onload = () => {
      const f = (window as unknown as { Rapfi?: RapfiFactory }).Rapfi;
      if (f) ok(f);
      else fail(new Error('脚本里没有 Rapfi'));
    };
    el.onerror = () => fail(new Error(`下载 ${url} 失败`));
    document.head.appendChild(el);
  }).catch((err: unknown) => {
    loading.delete(url);
    throw err;
  });
  loading.set(url, p);
  return p;
}

export interface EngineChannel {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(msg: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
}

export const mainThreadEngine = (scriptUrl: string): EngineChannel => pageEngine(() => loadScript(scriptUrl));

export function pageEngine(load: Parameters<typeof createHost>[1]): EngineChannel {
  let dead = false;
  const ch: EngineChannel = {
    onmessage: null,
    onerror: null,
    postMessage(msg) {
      if (dead) return;
      // 跟 Worker 一样异步投递，调用方先挂好 onmessage
      queueMicrotask(() => {
        if (dead) return;
        try {
          host.handle(msg);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          ch.onerror?.(new ErrorEvent('error', { message }));
        }
      });
    },
    terminate() {
      dead = true;
      host.terminate();
    },
  };
  const host = createHost((m) => {
    if (!dead) ch.onmessage?.(new MessageEvent('message', { data: m }));
  }, load);
  return ch;
}
