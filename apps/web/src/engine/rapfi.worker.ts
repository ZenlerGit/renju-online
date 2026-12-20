import { parseCandidates, parseMoveLine, type Candidate } from '@renju/engine/browser';

/**
 * 后台线程里跑的 Rapfi（单线程 WebAssembly）。一个线程只管一种规则：换规则时主线程关掉它另起一个。
 * 搜索是同步的，一次分析从头算到尾会占住这个线程；中途的每层结果随时发回主线程显示进度。
 */

export type ToWorker =
  | { type: 'init'; script: string; wasm: ArrayBuffer; files: Record<string, ArrayBuffer>; config: string; ruleCode: number; memoryMb: number }
  | { type: 'analyze'; id: number; board: string[]; nbest: number; nodes: number; maxMs: number };

export type FromWorker =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'progress'; id: number; depth: number }
  | { type: 'done'; id: number; candidates: Candidate[] };

interface RapfiModule {
  sendCommand(cmd: string): void;
}
interface RapfiArgs {
  wasmBinary: ArrayBuffer;
  preRun: ((m: { FS: { writeFile(path: string, data: Uint8Array | string): void } }) => void)[];
  onReceiveStdout: (line: string) => void;
  onReceiveStderr: (line: string) => void;
  onExit: (code: number) => void;
}
const scope = self as unknown as {
  postMessage(m: FromWorker): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
};

let engine: RapfiModule | null = null;
let lines: string[] = [];
let current = -1;

function onLine(line: string) {
  lines.push(line);
  // MESSAGE Depth 15-22 | Eval -393 | Time 1708ms | ...
  const m = /^MESSAGE Depth (\d+)/.exec(line);
  if (m && current >= 0) scope.postMessage({ type: 'progress', id: current, depth: Number(m[1]) });
}

scope.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'init') {
    let Rapfi: (args: RapfiArgs) => Promise<RapfiModule>;
    try {
      // 引擎的胶水脚本（Emscripten 生成）定义一个全局函数 Rapfi
      Rapfi = new Function(`${msg.script}\nreturn Rapfi;`)() as typeof Rapfi;
    } catch {
      return scope.postMessage({ type: 'error', message: '引擎加载失败' });
    }
    Rapfi({
      wasmBinary: msg.wasm,
      preRun: [
        (m) => {
          for (const [name, buf] of Object.entries(msg.files)) m.FS.writeFile('/' + name, new Uint8Array(buf));
          m.FS.writeFile('/config.toml', msg.config);
        },
      ],
      onReceiveStdout: onLine,
      onReceiveStderr: () => undefined,
      onExit: () => {
        engine = null;
      },
    }).then(
      (m) => {
        engine = m;
        for (const c of [
          `INFO rule ${msg.ruleCode}`,
          'START 15',
          `INFO max_memory ${msg.memoryMb * 1024 * 1024}`,
          'INFO timeout_match 100000000',
          'INFO time_left 2147483647',
          'INFO show_detail 2',
          'INFO pondering 0',
        ])
          m.sendCommand(c);
        scope.postMessage({ type: 'ready' });
      },
      () => scope.postMessage({ type: 'error', message: '引擎启动失败' }),
    );
    return;
  }
  if (msg.type === 'analyze') {
    if (!engine) return scope.postMessage({ type: 'error', message: '引擎没有启动' });
    lines = [];
    current = msg.id;
    engine.sendCommand(`INFO timeout_turn ${Math.max(100, Math.round(msg.maxMs))}`);
    engine.sendCommand(`INFO max_node ${Math.max(0, Math.round(msg.nodes))}`);
    // 整块局面要一次送进去：引擎读到一半发现没输入会当成结束
    engine.sendCommand(['YXBOARD', ...msg.board, 'DONE'].join('\n'));
    engine.sendCommand(`YXNBEST ${Math.max(1, Math.round(msg.nbest))}`);
    current = -1;
    const candidates = parseCandidates(lines);
    // 一步就能成五时引擎不搜索，只回一个落点
    const final = lines.map(parseMoveLine).filter((p) => p !== null).pop();
    if (candidates.length === 0 && final) candidates.push({ move: final, winrate: 0.5, eval: 0, pv: [final], depth: 0 });
    scope.postMessage({ type: 'done', id: msg.id, candidates });
  }
};
