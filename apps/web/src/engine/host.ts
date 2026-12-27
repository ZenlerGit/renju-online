import { BOARD_SIZE } from '@renju/core';
import { parseCandidates, parseMoveLine, type Candidate } from '@renju/engine/browser';

/**
 * 跟 Rapfi 打交道的那一层：送命令、读输出、拼出候选点。
 * 单线程版放在后台线程（rapfi.worker.ts）里跑，因为它一算就占住线程；
 * 多线程版照「五子棋计算器」的做法放在页面里跑（engine/mainThread.ts）：它的 main() 本来就在自己的子线程里，
 * 命令送进去立刻返回，搜索在子线程里算，不会卡界面；子线程也只有在页面里才能找到胶水脚本的地址。
 * 安卓 App 里的原生版（engine/native.ts）同样在页面里收发，命令和输出一样。
 */

export type ToWorker =
  | { type: 'init'; script?: string; scriptUrl?: string; wasm?: ArrayBuffer; files: Record<string, ArrayBuffer>; config: string; ruleCode: number; memoryMb: number; threads?: number }
  | { type: 'analyze'; id: number; /** 几路棋盘 */ size: number; board: string[]; nbest: number; nodes: number; maxMs: number; match?: { totalMs: number; leftMs: number }; skill?: number; banned?: string[] }
  | { type: 'stop' };

export type FromWorker =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  /** 算完一层发一次。candidates 好的在前；sure：连着几层都是必胜（1）或必败（-1），可以认定了 */
  | { type: 'progress'; id: number; depth: number; info?: string; candidates?: Candidate[]; sure?: 1 | -1 }
  | { type: 'done'; id: number; candidates: Candidate[]; speed?: number };

/** 第一次看到必胜或必败后，再算几层还是一样才认定 */
const SURE_LAYERS = 2;

export interface RapfiModule {
  sendCommand(cmd: string): void;
  terminate?(): void;
}
export interface RapfiArgs {
  wasmBinary?: ArrayBuffer;
  /** 引擎找 wasm 文件的地址；这版胶水脚本不读 wasmBinary，要从这里拿 */
  locateFile?: (path: string) => string;
  preRun: ((m: { FS: { writeFile(path: string, data: Uint8Array | string): void } }) => void)[];
  onReceiveStdout: (line: string) => void;
  onReceiveStderr: (line: string) => void;
  onExit: (code: number) => void;
}
export type RapfiFactory = (args: RapfiArgs) => Promise<RapfiModule>;

export interface EngineHost {
  handle(msg: ToWorker): void;
  terminate(): void;
}

/** 一个引擎实例；post 把结果发给调用方，load 负责拿到胶水脚本定义的 Rapfi 函数 */
export function createHost(post: (m: FromWorker) => void, load: (msg: Extract<ToWorker, { type: 'init' }>) => Promise<RapfiFactory>): EngineHost {
  let engine: RapfiModule | null = null;
  let lines: string[] = [];
  let errLines: string[] = [];
  let current = -1;
  /** 最近一层是必胜 1、必败 -1 还是没分出来 0，以及从第几层开始的 */
  let mateSign: 1 | -1 | 0 = 0;
  let mateSince = 0;
  /** 上一次给过不能下的点，下次要先清掉 */
  let blocked = false;
  /** 引擎现在开的是几路棋盘 */
  let size = BOARD_SIZE;

  function finishAnalyze() {
    if (current < 0) return;
    const id = current;
    current = -1;
    const candidates = parseCandidates(lines);
    // 引擎最后给的落点排第一：棋力限制时它从前几个好点里随机挑，不一定是分最高的；一步就能成五时引擎不搜索，只回这个点
    const final = lines.map(parseMoveLine).filter((p) => p !== null).pop();
    if (final) {
      const i = candidates.findIndex((c) => c.move.x === final.x && c.move.y === final.y);
      if (i > 0) candidates.unshift(...candidates.splice(i, 1));
      else if (i < 0) candidates.unshift({ move: final, winrate: candidates[0]?.winrate ?? 0.5, eval: candidates[0]?.eval ?? 0, pv: [final], depth: 0 });
    }
    const speedLine = lines.filter((l) => l.startsWith('INFO SPEED ')).pop();
    const speed = speedLine ? Number(speedLine.slice(11)) || undefined : undefined;
    if (candidates.length === 0) {
      const tail = [...errLines, ...lines].slice(-6).join(' | ');
      return post({ type: 'error', message: tail ? `引擎未返回结果：${tail}` : '引擎未返回结果（stdout/stderr 为空）' });
    }
    post({ type: 'done', id, candidates, speed });
  }

  function onLine(line: string) {
    lines.push(line);
    if (current < 0) return;
    if (/^ERROR\b/i.test(line.trim())) {
      current = -1;
      return post({ type: 'error', message: `引擎报错：${line.trim()}` });
    }
    // MESSAGE Depth 15-22 | Eval -393 | Time 1708ms | ...
    const m = /^MESSAGE Depth (\d+)-\d+ \| Eval (\S+)/.exec(line);
    if (m) {
      const depth = Number(m[1]);
      const sign = m[2]!.startsWith('+M') ? 1 : m[2]!.startsWith('-M') ? -1 : 0;
      if (sign !== mateSign) {
        mateSign = sign;
        mateSince = depth;
      }
      const candidates = parseCandidates(lines).sort((x, y) => y.eval - x.eval);
      post({
        type: 'progress',
        id: current,
        depth,
        info: line.replace(/^MESSAGE\s*/, ''),
        ...(candidates.length > 0 ? { candidates } : {}),
        ...(mateSign && depth - mateSince >= SURE_LAYERS ? { sure: mateSign } : {}),
      });
      return;
    }
    // 最终落点行（"x,y"）到了才算搜完：单线程在 sendCommand 里同步到达，多线程过一会儿才到
    if (parseMoveLine(line) !== null) finishAnalyze();
  }

  function start(Rapfi: RapfiFactory, msg: Extract<ToWorker, { type: 'init' }>) {
    const wasmUrl = msg.wasm && URL.createObjectURL(new Blob([msg.wasm], { type: 'application/wasm' }));
    Rapfi({
      wasmBinary: msg.wasm,
      // 只有单线程版（脚本是整段传进来的，胶水脚本不知道自己的地址）要这样；多线程版按自己的地址找，不动
      ...(msg.script && wasmUrl ? { locateFile: (p: string) => (p.endsWith('.wasm') ? wasmUrl : p) } : {}),
      preRun: [
        (m) => {
          for (const [name, buf] of Object.entries(msg.files)) m.FS.writeFile('/' + name, new Uint8Array(buf));
          m.FS.writeFile('/config.toml', msg.config);
        },
      ],
      onReceiveStdout: onLine,
      onReceiveStderr: (s) => {
        errLines.push(s);
      },
      onExit: () => {
        engine = null;
      },
    }).then(
      (m) => {
        engine = m;
        // 线程数写在 config.toml 的 default_thread_num 里；引擎不认 INFO threads，发了会报错卡住
        for (const c of [
          `INFO rule ${msg.ruleCode}`,
          `START ${size}`,
          `INFO max_memory ${msg.memoryMb * 1024 * 1024}`,
          'INFO timeout_match 100000000',
          'INFO time_left 2147483647',
          'INFO show_detail 2',
          'INFO pondering 0',
        ])
          m.sendCommand(c);
        post({ type: 'ready' });
      },
      (err) => {
        const detail = err instanceof Error ? err.message : String(err);
        post({ type: 'error', message: detail ? `引擎启动失败：${detail}` : '引擎启动失败' });
      },
    );
  }

  return {
    handle(msg) {
      if (msg.type === 'init') {
        load(msg).then(
          (Rapfi) => start(Rapfi, msg),
          (err) => {
            const detail = err instanceof Error ? err.message : String(err);
            post({ type: 'error', message: `引擎加载失败：${detail}` });
          },
        );
        return;
      }
      if (msg.type === 'stop') {
        // 让引擎自己停下、吐出当前最好的点（和五子棋计算器一样发 YXSTOP）；只给多线程版用，单线程版这时线程被占住收不到
        if (engine && current >= 0) engine.sendCommand('YXSTOP');
        return;
      }
      if (!engine) return post({ type: 'error', message: '引擎没有启动' });
      lines = [];
      errLines = [];
      current = msg.id;
      mateSign = 0;
      if (msg.size !== size) {
        size = msg.size;
        engine.sendCommand(`START ${size}`);
      }
      engine.sendCommand(`INFO timeout_turn ${Math.max(100, Math.round(msg.maxMs))}`);
      engine.sendCommand(`INFO max_node ${Math.max(0, Math.round(msg.nodes))}`);
      // 一盘的总时间和剩余时间：引擎按这个分配每步（和五子棋计算器一样）；不给时当作不限
      engine.sendCommand(`INFO timeout_match ${msg.match ? Math.max(1, Math.round(msg.match.totalMs)) : 100000000}`);
      engine.sendCommand(`INFO time_left ${msg.match ? Math.max(1, Math.round(msg.match.leftMs)) : 2147483647}`);
      // 棋力 %：100 是全力；低于 100 时引擎少算几层、在前几个好点里随机挑（和五子棋计算器的棋力限制一样）
      engine.sendCommand(`INFO strength ${Math.min(100, Math.max(1, Math.round(msg.skill ?? 100)))}`);
      // 整块局面要一次送进去：引擎读到一半发现没输入会当成结束
      engine.sendCommand(['YXBOARD', ...msg.board, 'DONE'].join('\n'));
      // 不能下的点：只管这一次，搜索的第一手不走这些
      if (blocked) engine.sendCommand('YXBLOCKRESET');
      blocked = !!msg.banned?.length;
      if (msg.banned?.length) engine.sendCommand(['YXBLOCK', ...msg.banned, 'DONE'].join('\n'));
      engine.sendCommand(`YXNBEST ${Math.max(1, Math.round(msg.nbest))}`);
    },
    terminate() {
      const e = engine;
      engine = null;
      current = -1;
      try {
        e?.terminate?.();
      } catch {
        // 引擎退出时会抛一个退出状态，忽略
      }
    },
  };
}
