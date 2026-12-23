import type { RapfiFactory } from './host.ts';
import { pageEngine, type EngineChannel } from './mainThread.ts';

/**
 * 安卓 App 里的原生 Rapfi（android-shell 的 EngineBridge.java）：引擎是手机上的一个进程，
 * 命令和输出跟网页版一样，这里只负责收发。App 里系统 WebView 开不了多线程网页版，所以用它。
 */

interface NativeBridge {
  /** {"version":"250615","cores":8} */
  info(): string;
  start(id: number, config: string): void;
  send(id: number, text: string): void;
  stop(id: number): void;
}

/** 引擎版本，也是 public/rapfi/ 下的目录名。App 里带的引擎不是这个版本就不用它，走网页版 */
export const ENGINE_VERSION = '250615';

const win = () => globalThis as unknown as { RenjuEngine?: NativeBridge; __renjuEngine?: (id: number, type: 'line' | 'exit', text: string) => void };

/** 原生引擎能用几个核；不在 App 里、App 带的引擎版本对不上时是 0 */
export function nativeCores(): number {
  try {
    const info = JSON.parse(win().RenjuEngine?.info() ?? '{}') as { version?: string; cores?: number };
    return info.version === ENGINE_VERSION ? (info.cores ?? 0) : 0;
  } catch {
    return 0;
  }
}

export function nativeEngine(): EngineChannel {
  const ch: EngineChannel = pageEngine(async ({ config }): Promise<RapfiFactory> => {
    const bridge = win().RenjuEngine!;
    return (args) =>
      new Promise((ok, fail) => {
        // 上一页的引擎可能还有没送完的输出，编号随机就不会混
        const id = Math.floor(Math.random() * 2 ** 31);
        let ready = false;
        win().__renjuEngine = (from, type, text) => {
          if (from !== id) return;
          if (type === 'exit') {
            fail(new Error(text));
            args.onExit(-1);
            if (ready) ch.onerror?.({ message: text } as ErrorEvent);
          } else if (ready) args.onReceiveStdout(text);
          else if (text.trim() === 'OK') {
            // 对 START 回了 OK，引擎真的起来了
            ready = true;
            ok({ sendCommand: (cmd) => bridge.send(id, cmd), terminate: () => bridge.stop(id) });
          }
        };
        bridge.start(id, config);
        bridge.send(id, 'START 15');
      });
  });
  return ch;
}
