import { getRule, positionFromMoves, type AnalysisPoint, type Point, type RuleId } from '@renju/core';
import { boardLines, legalMove, localAnalyze, markWin, RULE_CODE, vcfWin, type Analysis } from '@renju/engine/browser';
import { ENGINE_SCRIPT, ENGINE_WASM, engineFiles, fetchEngineFile, FILE_BYTES, RULE_WEIGHTS, simdSupported } from './files.ts';
import type { FromWorker, ToWorker } from './rapfi.worker.ts';

/**
 * 复盘的 AI 分析：全部在玩家自己的浏览器里算，不经过服务器。
 * 先找连续冲四必胜；没有就让 Rapfi 按计算量（节点数）算，到了最长时间也停，给出前 nbest 个候选点。
 * 引擎不会的规则、或手机不支持 WebAssembly SIMD 时，用简易算法估一下（strong 为 false）。
 */

export interface AnalyzeBudget {
  /** 算多少步（节点数）：同样的步数在快手机慢手机上结果一样，只是时间不同 */
  nodes: number;
  /** 最多算几秒，到了就用当前最好的结果 */
  maxSeconds: number;
}

export type AnalyzeProgress =
  | { kind: 'download'; loaded: number; total: number }
  | { kind: 'think'; depth: number; startedAt: number };

export interface LocalAnalysis {
  points: AnalysisPoint[];
  /** false：简易算法的估算（只有排序，胜率不准） */
  strong: boolean;
}

const NBEST = 3;
/** 引擎的置换表大小；加上权重，整个引擎约占 130MB 内存 */
const MEMORY_MB = 64;

/** 引擎配置（Rapfi 的 config.toml），只列这个规则的权重：列了没下载的文件，引擎会整个不用神经网络 */
function engineConfig(rule: RuleId): string {
  const w = RULE_WEIGHTS[rule]!;
  const weights = w.length === 1 ? `weight_file = "${w[0]}"` : `weight_file_black = "${w[0]}"\nweight_file_white = "${w[1]}"`;
  return `[general]
default_thread_num = 1
message_mode = "normal"
coord_conversion_mode = "none"
default_candidate_range = "square3_line4"
default_tt_size_kb = 32768

[model]
binary_file = "model210901.bin"

[model.evaluator]
type = "mix9svq"
[[model.evaluator.weights]]
${weights}

[search]
aspiration_window = true
num_iteration_after_mate = 24
num_iteration_after_singular_root = 24
max_search_depth = 99
`;
}

type Live = { rule: RuleId; worker: Worker; ready: Promise<void> };
let live: Live | null = null;
let nextId = 1;

/** 拿到某个规则的引擎线程：第一次要下载（有缓存就不下）并启动 */
function engineFor(rule: RuleId, onProgress: (p: AnalyzeProgress) => void): Live {
  if (live && live.rule === rule) return live;
  live?.worker.terminate();
  const worker = new Worker(new URL('./rapfi.worker.ts', import.meta.url));
  const ready = (async () => {
    const names = engineFiles(rule)!;
    const total = names.reduce((s, n) => s + (FILE_BYTES[n] ?? 0), 0);
    const got: Record<string, number> = {};
    const report = () => onProgress({ kind: 'download', loaded: Object.values(got).reduce((a, b) => a + b, 0), total });
    const bufs = await Promise.all(
      names.map((n) =>
        fetchEngineFile(n, (b) => {
          got[n] = b;
          report();
        }),
      ),
    );
    const files: Record<string, ArrayBuffer> = {};
    names.forEach((n, i) => {
      if (n !== ENGINE_SCRIPT && n !== ENGINE_WASM) files[n] = bufs[i]!;
    });
    const script = new TextDecoder().decode(bufs[names.indexOf(ENGINE_SCRIPT)]);
    const wasm = bufs[names.indexOf(ENGINE_WASM)]!;
    await new Promise<void>((ok, fail) => {
      worker.onmessage = (e: MessageEvent<FromWorker>) => (e.data.type === 'ready' ? ok() : e.data.type === 'error' ? fail(new Error(e.data.message)) : undefined);
      worker.onerror = () => fail(new Error('引擎启动失败'));
      const init: ToWorker = { type: 'init', script, wasm, files, config: engineConfig(rule), ruleCode: RULE_CODE[rule]!, memoryMb: MEMORY_MB };
      worker.postMessage(init, [wasm, ...Object.values(files)]);
    });
  })();
  const l: Live = { rule, worker, ready };
  live = l;
  // 下载或启动失败：扔掉，下次点重新来
  ready.catch(() => {
    if (live === l) live = null;
    worker.terminate();
  });
  return l;
}

let queue: Promise<unknown> = Promise.resolve();

export function analyzeHere(rule: RuleId, moves: readonly Point[], budget: AnalyzeBudget, onProgress: (p: AnalyzeProgress) => void): Promise<LocalAnalysis> {
  const run = queue.then(() => analyzeNow(rule, moves, budget, onProgress));
  queue = run.catch(() => undefined);
  return run;
}

async function analyzeNow(rule: RuleId, moves: readonly Point[], budget: AnalyzeBudget, onProgress: (p: AnalyzeProgress) => void): Promise<LocalAnalysis> {
  const pos = positionFromMoves(rule, moves);
  const toPoints = (a: Analysis): AnalysisPoint[] => a.candidates.map((c) => ({ x: c.move.x, y: c.move.y, winrate: c.winrate, mate: c.mate, pv: c.pv.slice(0, 12) }));
  const simple = (): LocalAnalysis => ({ points: toPoints(localAnalyze(pos, NBEST)), strong: false });
  if (!getRule(rule).strongEngine || !engineFiles(rule) || !simdSupported()) return simple();
  const win = vcfWin(pos);
  if (win) return { points: toPoints(win), strong: true };

  const eng = engineFor(rule, onProgress);
  await eng.ready;
  const id = nextId++;
  const startedAt = Date.now();
  onProgress({ kind: 'think', depth: 0, startedAt });
  const candidates = await new Promise<Analysis['candidates']>((ok, fail) => {
    eng.worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === 'progress' && m.id === id) onProgress({ kind: 'think', depth: m.depth, startedAt });
      else if (m.type === 'done' && m.id === id) ok(m.candidates);
      else if (m.type === 'error') fail(new Error(m.message));
    };
    eng.worker.onerror = () => {
      if (live === eng) live = null;
      fail(new Error('引擎出错了'));
    };
    const msg: ToWorker = { type: 'analyze', id, board: boardLines(pos), nbest: NBEST, nodes: budget.nodes, maxMs: budget.maxSeconds * 1000 };
    eng.worker.postMessage(msg);
  });
  const good = candidates.filter((c) => legalMove(pos, c.move)).map((c) => markWin(pos, c));
  if (good.length === 0) return simple();
  return { points: toPoints({ candidates: good, engine: 'rapfi', timeMs: Date.now() - startedAt }), strong: true };
}
