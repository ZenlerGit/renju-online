import { parseCandidates, parseMoveLine, type Candidate } from '@renju/engine/browser';

/**
 * 后台线程里跑的 Rapfi（单线程 WebAssembly）。一个线程只管一种规则：换规则时主线程关掉它另起一个。
 * 搜索是同步的，一次分析从头算到尾会占住这个线程；中途的每层结果随时发回主线程显示进度。
 */

export type ToWorker =
  | { type: 'init'; script: string; scriptUrl?: string; wasm: ArrayBuffer; files: Record<string, ArrayBuffer>; config: string; ruleCode: number; memoryMb: number; threads?: number }
  | { type: 'analyze'; id: number; board: string[]; nbest: number; nodes: number; maxMs: number; stopOnMate?: boolean };

export type FromWorker =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'progress'; id: number; depth: number; candidates?: Candidate[] }
  | { type: 'done'; id: number; candidates: Candidate[]; earlyMate?: boolean };

interface RapfiModule {
  sendCommand(cmd: string): void;
}
interface RapfiArgs {
  wasmBinary: ArrayBuffer;
  mainScriptUrlOrBlob?: string;
  locateFile?: (path: string) => string;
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
let errLines: string[] = [];
let current = -1;
let stopOnMate = false;
let lastMateSign = 0;
let mateStreak = 0;
let earlyMate = false;

function finishAnalyze() {
  if (current < 0) return;
  const id = current;
  current = -1;
  const candidates = parseCandidates(lines);
  // 一步就能成五时引擎不搜索，只回一个落点
  const final = lines.map(parseMoveLine).filter((p) => p !== null).pop();
  if (candidates.length === 0 && final) candidates.push({ move: final, winrate: 0.5, eval: 0, pv: [final], depth: 0 });
  if (candidates.length === 0) {
    const tail = [...errLines, ...lines].slice(-6).join(' | ');
    return scope.postMessage({ type: 'error', message: tail ? `引擎未返回结果：${tail}` : '引擎未返回结果（stdout/stderr 为空）' });
  }
  scope.postMessage({ type: 'done', id, candidates, earlyMate });
}

function onLine(line: string) {
  lines.push(line);
  if (current < 0) return;
  if (/^ERROR\b/i.test(line.trim())) {
    current = -1;
    return scope.postMessage({ type: 'error', message: `引擎报错：${line.trim()}` });
  }
  // MESSAGE Depth 15-22 | Eval -393 | Time 1708ms | ...
  const m = /^MESSAGE Depth (\d+)/.exec(line);
  if (m) {
    const candidates = parseCandidates(lines);
    scope.postMessage({ type: 'progress', id: current, depth: Number(m[1]), ...(candidates.length > 0 ? { candidates } : {}) });
    if (stopOnMate && !earlyMate) {
      const mm = /\|\s*Eval\s*([+-]?)M\d+/i.exec(line);
      if (mm) {
        const sign = mm[1] === '-' ? -1 : 1;
        if (sign === lastMateSign) mateStreak += 1;
        else {
          lastMateSign = sign;
          mateStreak = 1;
        }
        if (mateStreak >= 2) {
          earlyMate = true;
          // 不可在 onReceiveStdout 回调里重入调用 engine.sendCommand('STOP')（单线程 WASM 会卡死）；
          // 由 config.toml 的 num_iteration_after_mate = 2 让引擎自己停。
        }
      } else {
        lastMateSign = 0;
        mateStreak = 0;
      }
    }
    return;
  }
  // 多线程 Rapfi 里 sendCommand('YXNBEST ...') 会立即返回，等最终落点行（"x,y"）到达才算搜完
  if (parseMoveLine(line) !== null) {
    finishAnalyze();
  }
}

scope.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'init') {
    let Rapfi: (args: RapfiArgs) => Promise<RapfiModule>;
    try {
      // 引擎的胶水脚本（Emscripten 生成）定义一个全局函数 Rapfi
      Rapfi = new Function(`${msg.script}\nreturn Rapfi;`)() as typeof Rapfi;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return scope.postMessage({ type: 'error', message: `引擎加载失败：${detail}` });
    }
    Rapfi({
      wasmBinary: msg.wasm,
      ...(msg.scriptUrl ? { mainScriptUrlOrBlob: msg.scriptUrl, locateFile: (p: string) => new URL(p, msg.scriptUrl).href } : {}),
      preRun: [
        (m) => {
          for (const [name, buf] of Object.entries(msg.files)) m.FS.writeFile('/' + name, new Uint8Array(buf));
          m.FS.writeFile('/config.toml', msg.config);
        },
      ],
      onReceiveStdout: onLine,
      onReceiveStderr: (s) => {
        errLines.push(s);
        // 子线程出错时 Emscripten 先把真正的原因写到这里，再抛一个看不出内容的 ErrorEvent
        if (/worker sent an error/i.test(s)) scope.postMessage({ type: 'error', message: `引擎子线程出错：${s}` });
      },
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
      (err) => {
        const detail = err instanceof Error ? err.message : String(err);
        scope.postMessage({ type: 'error', message: detail ? `引擎启动失败：${detail}` : '引擎启动失败' });
      },
    );
    return;
  }
  if (msg.type === 'analyze') {
    if (!engine) return scope.postMessage({ type: 'error', message: '引擎没有启动' });
    lines = [];
    errLines = [];
    current = msg.id;
    stopOnMate = !!msg.stopOnMate;
    lastMateSign = 0;
    mateStreak = 0;
    earlyMate = false;
    engine.sendCommand(`INFO timeout_turn ${Math.max(100, Math.round(msg.maxMs))}`);
    engine.sendCommand(`INFO max_node ${Math.max(0, Math.round(msg.nodes))}`);
    // 整块局面要一次送进去：引擎读到一半发现没输入会当成结束
    engine.sendCommand(['YXBOARD', ...msg.board, 'DONE'].join('\n'));
    engine.sendCommand(`YXNBEST ${Math.max(1, Math.round(msg.nbest))}`);
    // 同步（单线程）模式下上面已经触发过 onLine -> finishAnalyze；
    // 异步（多线程）模式下等最终落点行到达时再结束（外层有 watchdog 超时保护）。
  }
};
