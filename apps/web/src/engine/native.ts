import { ENGINE_VERSION } from '@renju/core';
import type { RapfiFactory } from './host.ts';
import { pageEngine, type EngineChannel } from './mainThread.ts';

/**
 * 安卓 App 里的原生 Rapfi（android-shell 的 EngineBridge.java）：引擎是手机上的一个进程，
 * 命令和输出跟网页版一样，这里只负责收发。App 里系统 WebView 开不了多线程网页版，所以用它。
 * 引擎在 App 里，权重由 App 的资源管理给（安装包里带的，或从网站下的新版，见 docs/规划-资源管理.md）。
 */

interface NativeBridge {
  /** {"version":"250615","cores":8} */
  info(): string;
  download(id: number, name: string): void;
  start(id: number, config: string): void;
  send(id: number, text: string): void;
  stop(id: number): void;
}

export { ENGINE_VERSION };

/** line 引擎输出一行；progress 下了多少字节；done 下完；exit 引擎退出或下载失败 */
type Listener = (type: 'line' | 'progress' | 'done' | 'exit', text: string) => void;

const win = () => globalThis as unknown as { RenjuEngine?: NativeBridge; __renjuEngine?: (id: number, ...args: Parameters<Listener>) => void };

const listeners = new Map<number, Listener>();

/** 登记一个收消息的人，返回他的编号；done 或 exit 是最后一条。上一页可能还有没送完的消息，编号随机就不会混 */
function listen(f: Listener): number {
  win().__renjuEngine = (id, type, text) => {
    const g = listeners.get(id);
    if (type === 'done' || type === 'exit') listeners.delete(id);
    g?.(type, text);
  };
  const id = Math.floor(Math.random() * 2 ** 31);
  listeners.set(id, f);
  return id;
}

/** 原生引擎能用几个核；不在 App 里、App 带的引擎版本对不上时是 0 */
export function nativeCores(): number {
  try {
    const info = JSON.parse(win().RenjuEngine?.info() ?? '{}') as { version?: string; cores?: number };
    return info.version === ENGINE_VERSION ? (info.cores ?? 0) : 0;
  } catch {
    return 0;
  }
}

/** 权重没下下来 */
export class NativeFileError extends Error {}

/** 让 App 备好一个权重文件，手机上有的马上返回；要下载时 App 自己会校验、重试几次 */
export function nativeFile(name: string, onBytes?: (loaded: number) => void): Promise<void> {
  return new Promise((ok, fail) => {
    const id = listen((type, text) => {
      if (type === 'progress') onBytes?.(Number(text));
      else if (type === 'done') ok();
      else fail(new NativeFileError(`AI 引擎没有下载下来（${text}），检查网络后再点一次`));
    });
    win().RenjuEngine!.download(id, name);
  });
}

export function nativeEngine(): EngineChannel {
  const ch: EngineChannel = pageEngine(async ({ config }): Promise<RapfiFactory> => {
    const bridge = win().RenjuEngine!;
    return (args) =>
      new Promise((ok, fail) => {
        let ready = false;
        const id = listen((type, text) => {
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
        });
        bridge.start(id, config);
        bridge.send(id, 'START 15');
      });
  });
  return ch;
}
