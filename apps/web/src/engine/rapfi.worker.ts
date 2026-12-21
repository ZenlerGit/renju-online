import { createHost, type FromWorker, type RapfiFactory, type ToWorker } from './host.ts';

/** 后台线程里跑单线程版 Rapfi：它一次分析从头算到尾会占住线程，所以不能放页面里。 */

export type { FromWorker, ToWorker };

const scope = self as unknown as {
  postMessage(m: FromWorker): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
};

const host = createHost(
  (m) => scope.postMessage(m),
  async (msg) => {
    if (!msg.script) throw new Error('没有引擎脚本');
    // 引擎的胶水脚本（Emscripten 生成）定义一个全局函数 Rapfi
    return new Function(`${msg.script}\nreturn Rapfi;`)() as RapfiFactory;
  },
);

scope.onmessage = (e) => host.handle(e.data);
