import { BOARD_SIZE, getRule, isAlternating, movesToString, positionFromMoves, type AnalysisPoint, type MovePoint, type Point, type Position, type RuleId } from '@renju/core';
import { boardLines, forcedBlock, legalMove, localAnalyze, markWin, RULE_CODE, vcfWin, type Candidate } from '@renju/engine/browser';
import { ENGINE_DIR, ENGINE_REV, ENGINE_SCRIPT, ENGINE_WASM, MULTI_SCRIPT, MULTI_WASM, engineFiles, fetchEngineFile, fetchScript, FILE_BYTES, hasMultiEngine, recommendedThreads, RULE_WEIGHTS, simdSupported, WALLS_DIR, threadsSupported } from './files.ts';
import type { FromWorker, ToWorker } from './host.ts';
import { loadSite } from '../site.ts';
import { debugNote, debugRunStart, debugSend, debugServerRun } from './debug.ts';
import { mainThreadEngine, type EngineChannel } from './mainThread.ts';
import { nativeCores, nativeEngine, nativeFile, NativeFileError } from './native.ts';

/**
 * 复盘的 AI 分析：全部在玩家自己的浏览器里算，不经过服务器。
 * 先找连续冲四必胜和对方冲四单挡点；没有就让 Rapfi 按计算量（节点数）算，到了最长时间或确认必胜/必败就停，给出前 nbest 个候选点；算的过程中每算完一层就报一次当前的候选点。
 * 引擎不会的规则、或手机不支持 WebAssembly SIMD 时，用简易算法估一下（strong 为 false）。
 */

export interface AnalyzeBudget {
  /** 算多少步（节点数）：同样的步数在快手机慢手机上结果一样，只是时间不同 */
  nodes: number;
  /** 最多算几秒，到了就用当前最好的结果 */
  maxSeconds: number;
  /** 一盘总共给引擎多少毫秒、这盘还剩多少：给了就像五子棋计算器的快棋、慢棋一样由引擎自己分配每步用多久；不给就是不限 */
  match?: { totalMs: number; leftMs: number };
  /** 棋力 %（Rapfi 的棋力限制），不给就是 100 全力 */
  skill?: number;
}

export type AnalyzeProgress =
  | { kind: 'download'; loaded: number; total: number }
  | { kind: 'init' }
  /** points：算到现在的候选点，好的在前 */
  | { kind: 'think'; depth: number; startedAt: number; points?: AnalysisPoint[] };

export interface LocalAnalysis {
  points: AnalysisPoint[];
  /** false：简易算法的估算（只有排序，胜率不准） */
  strong: boolean;
  /** 是否提前确定结果（必胜、冲四单挡点、禁手必败、引擎确认必胜必败） */
  early?: boolean;
  /** 用户手动点「停止」提前返回 */
  stopped?: boolean;
  /** 早停说明（如“对方冲四，只能挡这里”） */
  note?: string;
  /** 本次实际运行的引擎模式标记（原生多线程 / 多线程 / 单线程） */
  engineMode?: string;
}

const NBEST = 3;
/** 引擎的置换表大小；加上权重，整个引擎约占 130MB 内存 */

/** 引擎配置（Rapfi 的 config.toml），只列这个规则的权重：列了没下载的文件，引擎会整个不用神经网络。认得墙的引擎只用经典模型 */
function engineConfig(rule: RuleId, threads: number, walls: boolean): string {
  const w = RULE_WEIGHTS[rule]!;
  const weights = w.length === 1 ? `weight_file = "${w[0]}"` : `weight_file_black = "${w[0]}"\nweight_file_white = "${w[1]}"`;
  return `[general]
default_thread_num = ${threads}
message_mode = "normal"
coord_conversion_mode = "none"
default_candidate_range = "square3_line4"
default_tt_size_kb = 32768

[model]
binary_file = "model210901.bin"

${walls ? '' : `[model.evaluator]
type = "mix9svq"
[[model.evaluator.weights]]
${weights}
`}
[search]
aspiration_window = true
num_iteration_after_mate = 24
num_iteration_after_singular_root = 24
max_search_depth = 99

[search.timectl]
match_space = 21.0
match_space_min = 7.0
average_branch_factor = 1.7
advanced_stop_ratio = 0.75
move_horizon = 64
`;
}

/** 原生版（安卓 App 里带的）、多线程网页版、单线程网页版 */
type EngineKind = 'native' | 'multi' | 'single';
const KIND_NAME: Record<EngineKind, string> = { native: '原生多线程', multi: '多线程', single: '单线程' };
/** 原生引擎连着出错几次（包括权重没下下来）：到 2 次这次打开网页就不再用它 */
let nativeFails = 0;
const nativeUsable = (): boolean => nativeCores() > 0 && nativeFails < 2;

/** multi：引擎不占页面线程，能收「停止」命令（原生版和多线程网页版） */
type Live = { rule: RuleId; /** 认得墙的那个引擎 */ walls: boolean; worker: EngineChannel; ready: Promise<void>; mode: string; multi: boolean; /** 调试面板用：实际线程数和记忆表大小 */ detail: string };
let live: Live | null = null;

/** 多线程版在这台设备上启动失败过：记在本机，引擎版本（ENGINE_REV）变了再重新试 */
const MULTI_BROKEN_KEY = 'rapfi-multi-broken';
function multiBroken(): boolean {
  try {
    return localStorage.getItem(MULTI_BROKEN_KEY) === String(ENGINE_REV);
  } catch {
    return false;
  }
}
function markMultiBroken(): void {
  try {
    localStorage.setItem(MULTI_BROKEN_KEY, String(ENGINE_REV));
  } catch {
    // 存不了就只在这次退回
  }
}
let lastMode = '未启动';
/** 最近一次是不是服务器代算的 */
let lastViaServer = false;
/** 最近一次本机引擎每秒算多少步（引擎自己报的） */
let lastSpeed: number | undefined;
export function lastEngineSpeed(): number | undefined {
  return lastSpeed;
}
let nextId = 1;

/** 当前或最近一次分析使用的引擎模式标记 */
export function getEngineModeLabel(): string {
  return lastViaServer ? '服务器代算' : (live?.mode ?? lastMode);
}

/** 拿到某个规则的引擎线程：第一次要下载（有缓存就不下）并启动。walls：局面里有墙，用认得墙的那个，它没有原生版 */
function engineFor(rule: RuleId, walls: boolean, onProgress: (p: AnalyzeProgress) => void): Live {
  if (live && live.rule === rule && live.walls === walls) return live;
  const dir = walls ? WALLS_DIR : ENGINE_DIR;
  live?.worker.terminate();
  // 还没决定用哪个版本时先放一个空壳：这期间被换掉的话，真引擎一建好就关掉
  let dropped = false;
  const pending: EngineChannel = { onmessage: null, onerror: null, postMessage: () => undefined, terminate: () => void (dropped = true) };
  /** 文件都下好了：之后再出错才是引擎自己起不来 */
  let downloaded = false;
  const l: Live = { rule, walls, worker: pending, ready: Promise.resolve(), mode: '检测中', multi: false, detail: '' };
  const start = async (kind: EngineKind) => {
    const useMulti = kind === 'multi';
    // 多线程版在页面里跑（子线程要靠 <script> 才找得到胶水脚本）；单线程版在后台线程里跑
    const multiUrl = `${dir}${MULTI_SCRIPT}?v=${ENGINE_REV}`;
    const worker: EngineChannel = kind === 'native' ? nativeEngine() : useMulti ? mainThreadEngine(multiUrl) : (new Worker(new URL('./rapfi.worker.ts', import.meta.url), { type: 'module' }) as unknown as EngineChannel);
    l.worker = worker;
    l.multi = kind !== 'single';
    if (dropped) {
      worker.terminate();
      throw new Error('引擎已换掉');
    }
    const threads = kind === 'native' ? nativeCores() : useMulti ? recommendedThreads() : 1;
    const site = await loadSite();
    l.mode = KIND_NAME[kind];
    lastMode = l.mode;
    const memoryMb = l.multi ? site.bots.engineMemoryMb.multi : site.bots.engineMemoryMb.single;
    l.detail = `${threads}线程 · 记忆表${memoryMb}MB`;
    const scriptName = useMulti ? MULTI_SCRIPT : ENGINE_SCRIPT;
    const wasmName = useMulti ? MULTI_WASM : ENGINE_WASM;
    // 多线程的胶水脚本由 <script> 直接加载，不经缓存；原生版引擎在 App 里，只要模型和权重
    const names = kind === 'native' ? ['model210901.bin', ...RULE_WEIGHTS[rule]!] : engineFiles(rule, useMulti, walls)!.filter((n) => !(useMulti && n === scriptName));
    const total = names.reduce((s, n) => s + (FILE_BYTES[n] ?? 0), 0);
    const got: Record<string, number> = {};
    const report = () => onProgress({ kind: 'download', loaded: Object.values(got).reduce((a, b) => a + b, 0), total });
    const bufs = await Promise.all(
      names.map((n) => {
        const onBytes = (b: number) => {
          got[n] = b;
          report();
        };
        // 原生版的文件由 App 存着，不经过网页
        return kind === 'native' ? nativeFile(n, onBytes).then(() => undefined) : fetchEngineFile(n, onBytes, 'auto', dir);
      }),
    );
    if (useMulti) await fetchScript(multiUrl);
    downloaded = true;
    onProgress({ kind: 'init' });
    const files: Record<string, ArrayBuffer> = {};
    names.forEach((n, i) => {
      const buf = bufs[i];
      if (buf && n !== scriptName && n !== wasmName) files[n] = buf;
    });
    const script = kind !== 'single' ? undefined : new TextDecoder().decode(bufs[names.indexOf(scriptName)]);
    const wasm = bufs[names.indexOf(wasmName)];
    await new Promise<void>((ok, fail) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        fail(new Error('引擎启动超时，请刷新重试'));
      }, 15_000);
      const finishOk = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        ok();
      };
      const finishErr = (err: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        fail(err);
      };
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type === 'ready') finishOk();
        else if (e.data.type === 'error') finishErr(new Error(e.data.message));
      };
      worker.onerror = (ev) => finishErr(new Error(ev.message ? `引擎启动失败：${ev.message}` : '引擎启动失败'));
      const scriptUrl = new URL(dir + scriptName, window.location.origin).href;
      const init: ToWorker = { type: 'init', ...(script ? { script } : {}), scriptUrl, wasm, files, config: engineConfig(rule, threads, walls), ruleCode: RULE_CODE[rule]!, memoryMb, threads };
      worker.postMessage(init, [...(wasm ? [wasm] : []), ...Object.values(files)]);
    });
    // 闲着的时候引擎没了（安卓会清理后台进程），下次用时重新启动
    worker.onerror = () => {
      if (live === l) live = null;
    };
  };
  const ready = (async () => {
    if (!walls && nativeUsable()) {
      try {
        return await start('native');
      } catch (err) {
        if (dropped || live !== l) throw err;
        // 权重没下下来多半是网不好，网页版要下的更多：先报错让人再点一次，第二次还不行才换网页版
        if (err instanceof NativeFileError && ++nativeFails < 2) throw err;
        console.warn('原生引擎启动失败，改用网页版：', err);
        debugNote('engine', `原生引擎启动失败，改用网页版：${err instanceof Error ? err.message : String(err)}`);
        nativeFails = 2;
        l.worker.terminate();
      }
    }
    downloaded = false;
    const useMulti = !multiBroken() && (await hasMultiEngine());
    if (!useMulti) {
      debugNote('engine', `用单线程：${multiBroken() ? '本机记录过多线程启动失败' : !threadsSupported() ? '页面没开跨源隔离（crossOriginIsolated 为假）' : '服务器上没有多线程文件'}`);
      return start('single');
    }
    try {
      await start('multi');
    } catch (err) {
      // 没下下来是网络的事，不怪多线程：报错，下次用时重新来
      if (dropped || live !== l || !downloaded) throw err;
      // 多线程版起不来（崩了或卡住超时）：记下来，以后这台设备直接用单线程，这次马上换单线程重来
      console.warn('多线程引擎启动失败，改用单线程：', err);
      debugNote('engine', `多线程启动失败，退回单线程：${err instanceof Error ? err.message : String(err)}`);
      markMultiBroken();
      l.worker.terminate();
      await start('single');
    }
  })();
  l.ready = ready;
  live = l;
  ready.catch((err: unknown) => {
    debugSend('engine', 'engine-error', { mode: l.mode, message: err instanceof Error ? err.message : String(err) });
    if (live === l) live = null;
    l.worker.terminate();
  });
  return l;
}

let queue: Promise<unknown> = Promise.resolve();
let urgent = 0;
let idleWaiters: (() => void)[] = [];

/** 替机器人算棋时包一下：期间整盘分析暂停 */
export async function urgentJob<T>(job: () => Promise<T>): Promise<T> {
  urgent++;
  try {
    return await job();
  } finally {
    urgent--;
    if (urgent === 0) {
      const ws = idleWaiters;
      idleWaiters = [];
      ws.forEach((w) => w());
    }
  }
}

/** 等到没有机器人的活在算 */
export function whenNoUrgent(): Promise<void> {
  return urgent === 0 ? Promise.resolve() : new Promise((ok) => idleWaiters.push(ok));
}

function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => undefined);
  return run;
}

/** 提前下载并启动引擎（不算棋），用的时候就不用等；用不了 Rapfi 或启动失败都不管 */
export function warmEngine(rule: RuleId): void {
  if (!engineUsable(rule)) return;
  engineFor(rule, false, () => undefined).ready.catch(() => undefined);
}

/** 这个规则这台手机能不能用 Rapfi */
export function engineUsable(rule: RuleId): boolean {
  return getRule(rule).strongEngine && !!engineFiles(rule) && (nativeUsable() || simdSupported());
}

/** 这台设备能不能用多线程引擎（App 里的原生版；或者要跨源隔离、有多线程文件、之前没启动失败过） */
async function canUseMulti(): Promise<boolean> {
  return nativeUsable() || (!multiBroken() && (await hasMultiEngine()));
}

/** 这台设备只能用单线程网页版（不在 App 里，也起不了多线程） */
export async function singleOnly(): Promise<boolean> {
  return !(await canUseMulti());
}

/** 这台设备大概率能用多线程（同步判断，连房间时报给服务器） */
export function multiLikely(): boolean {
  return nativeUsable() || (threadsSupported() && !multiBroken());
}

/** 房间机器人的服务器代算由服务器按房间里有没有多线程设备来定；这里只管复盘分析 */
async function wantServerAssist(source: 'room' | 'review'): Promise<boolean> {
  if (source === 'room') return false;
  const site = await loadSite();
  if (!site.bots.serverAssist?.review) return false;
  return !(await canUseMulti());
}

async function serverCandidates(rule: RuleId, moves: readonly Point[], opts: AnalyzeBudget & { nbest: number; signal?: AbortSignal; tag?: string }): Promise<Candidate[]> {
  const run = debugRunStart(`${opts.tag ?? '引擎'}（服务器代算）`, 'Rapfi原生 · 服务器', opts.nodes, opts.maxSeconds);
  try {
    const r = await fetch('/api/engine/analyze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rule, code: movesToString([...moves]), nodes: opts.nodes, maxSeconds: Math.min(120, opts.maxSeconds), nbest: opts.nbest }),
      signal: opts.signal,
    });
    if (!r.ok) throw new Error(`服务器回了 ${r.status}`);
    const data = (await r.json()) as { candidates: Candidate[] };
    run?.end('完成');
    return data.candidates;
  } catch (e) {
    run?.end(`出错：${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}

export function engineCandidates(
  rule: RuleId,
  /** 从空棋盘起的落子顺序；或者直接给局面（棋子和轮到谁），这时只在本机算 */
  moves: readonly Point[] | Position,
  /**
   * stopWhen：什么时候不等算满就停。win 走棋的一方确认必胜（下棋用；要输时接着算，找能撑最久的下法）；sure 必胜必败都停（复盘用）。
   * 要引擎能中途收命令：原生版和多线程网页版有效，单线程网页版算到上限为止
   */
  opts: AnalyzeBudget & { nbest: number; stopWhen?: 'win' | 'sure'; signal?: AbortSignal; tag?: string; source?: 'room' | 'review'; /** 不能下的点（搅局的禁点） */ banned?: readonly Point[] },
  onProgress: (p: AnalyzeProgress) => void = () => undefined,
): Promise<Candidate[]> {
  return serial(async () => {
    if (opts.signal?.aborted) return [];
    const given = 'stones' in moves ? moves : null;
    const pos = given ?? positionFromMoves(rule, moves as readonly Point[]);
    const clean = (cs: Candidate[]) => cs.filter((c) => legalMove(pos, c.move) && !opts.banned?.some((b) => b.x === c.move.x && b.y === c.move.y)).map((c) => markWin(pos, c));
    // 多线程补偿：这台设备只能单线程，且后台开了对应的开关，就让服务器代算；服务器算不了再回本机
    if (!given && (await wantServerAssist(opts.source ?? 'review'))) {
      const cs = await serverCandidates(rule, moves as readonly Point[], opts).catch((e: unknown) => {
        debugNote('engine', `服务器代算失败，改在本机算：${e instanceof Error ? e.message : String(e)}`);
        return null;
      });
      if (cs) {
        lastViaServer = true;
        return clean(cs);
      }
    }
    lastViaServer = false;
    const eng = engineFor(rule, !!pos.walls?.length, onProgress);
    await eng.ready;
    if (opts.signal?.aborted) return [];
    const id = nextId++;
    const startedAt = Date.now();
    onProgress({ kind: 'think', depth: 0, startedAt });
    const run = debugRunStart(opts.tag ?? '引擎', `${eng.mode} · ${eng.detail}`, opts.nodes, opts.maxSeconds, opts.nbest);
    const candidates = await new Promise<Candidate[]>((ok, fail) => {
      let settled = false;
      let latest: Candidate[] = [];
      let stopTimer = 0;
      let enough = false;
      const cleanup = () => {
        window.clearTimeout(timer);
        window.clearTimeout(stopTimer);
        opts.signal?.removeEventListener('abort', onAbort);
      };
      // 强行关掉引擎：单线程版在后台线程里，直接关不碍事；多线程版只在软停 1.5 秒还停不下来时才这样兜底
      const kill = () => {
        if (live === eng) live = null;
        eng.worker.terminate();
      };
      // 多线程版：发停止命令，引擎自己停下并交回结果，引擎留着下次接着用（不在页面里强杀子线程，那会卡死页面）
      const softStop = (onTimeout: () => void) => {
        eng.worker.postMessage({ type: 'stop' });
        window.clearTimeout(stopTimer);
        stopTimer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          kill();
          onTimeout();
        }, 1_500);
      };
      const timer = window.setTimeout(() => {
        if (settled) return;
        const fail_ = () => fail(new Error('分析超时，请重试'));
        if (eng.multi) return softStop(fail_);
        settled = true;
        cleanup();
        kill();
        fail_();
      }, Math.max(8_000, opts.maxSeconds * 1000 + 8_000));
      const finishOk = (cs: Candidate[]) => {
        if (settled) return;
        settled = true;
        cleanup();
        ok(cs);
      };
      const finishErr = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        fail(err);
      };
      const onAbort = () => {
        if (settled) return;
        if (eng.multi) return softStop(() => ok(latest));
        settled = true;
        cleanup();
        kill();
        ok(latest);
      };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      eng.worker.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === 'progress' && m.id === id) {
          if (m.candidates?.length) latest = m.candidates;
          run?.progress(m.info ?? `第${m.depth}层`);
          onProgress({ kind: 'think', depth: m.depth, startedAt, points: toPoints(clean(latest)) });
          if (!enough && eng.multi && m.sure && (opts.stopWhen === 'sure' || (opts.stopWhen === 'win' && m.sure === 1))) {
            enough = true;
            eng.worker.postMessage({ type: 'stop' });
          }
        } else if (m.type === 'done' && m.id === id) {
          lastSpeed = m.speed;
          nativeFails = 0;
          finishOk(m.candidates);
        }
        else if (m.type === 'error') finishErr(new Error(m.message));
      };
      eng.worker.onerror = (ev) => {
        if (live === eng) live = null;
        if (!settled) nativeFails++;
        finishErr(new Error(ev.message ? `引擎出错了：${ev.message}` : '引擎出错了'));
      };
      const msg: ToWorker = { type: 'analyze', id, size: pos.size ?? BOARD_SIZE, board: boardLines(pos), nbest: opts.nbest, nodes: opts.nodes, maxMs: opts.maxSeconds * 1000, match: opts.match, skill: opts.skill, banned: opts.banned?.filter((b) => !pos.walls?.some((w) => w.x === b.x && w.y === b.y)).map((b) => `${b.x},${b.y}`) };
      eng.worker.postMessage(msg);
    }).then(
      (cs) => {
        run?.end(opts.signal?.aborted ? '已停止' : '完成', lastSpeed);
        return cs;
      },
      (err: Error) => {
        run?.end(`出错：${err.message}`);
        throw err;
      },
    );
    return clean(candidates);
  });
}

const toPoints = (cs: readonly Candidate[]): AnalysisPoint[] => cs.map((c) => ({ x: c.move.x, y: c.move.y, winrate: c.winrate, mate: c.mate, pv: c.pv.slice(0, 12) }));

/** 复盘的「AI 分析」：单步早停（必胜、冲四单挡点、禁手必败、引擎确认必胜必败），支持中途停止返回当前结果 */
export async function analyzeHere(
  rule: RuleId,
  moves: readonly MovePoint[],
  budget: AnalyzeBudget,
  onProgress: (p: AnalyzeProgress) => void,
  signal?: AbortSignal,
  nbest = NBEST,
  walls: Point[] = [],
  size = BOARD_SIZE,
): Promise<LocalAnalysis> {
  const safeNbest = Math.max(1, Math.min(5, Math.round(nbest)));
  const pos = { ...positionFromMoves(rule, moves), walls, size };
  /** 15 路、没有禁点：服务器也能算 */
  const plain = !walls.length && size === BOARD_SIZE;
  const simple = (): LocalAnalysis => ({ points: toPoints(localAnalyze(pos, safeNbest).candidates), strong: false });
  if (!engineUsable(rule)) return simple();
  const win = vcfWin(pos);
  if (win) return { points: toPoints(win.candidates), strong: true, early: true };
  const fb = forcedBlock(pos);
  if (fb) {
    if (fb.kind === 'lose') {
      return {
        points: [{ x: fb.move.x, y: fb.move.y, winrate: 0, mate: -1, pv: [fb.move] }],
        strong: true,
        early: true,
        note: '挡点是禁手，必败',
      };
    }
    return {
      points: [{ x: fb.move.x, y: fb.move.y, winrate: 0.5, pv: [fb.move] }],
      strong: true,
      early: true,
      note: '对方冲四，只能挡这里',
    };
  }
  if (plain) debugServerRun(rule, moves, budget.nodes, budget.maxSeconds, '复盘单步分析');
  const good = await engineCandidates(rule, isAlternating(moves) && plain ? moves : pos, { ...budget, tag: '复盘单步分析', nbest: safeNbest, stopWhen: 'sure', signal }, onProgress);
  const engineMode = getEngineModeLabel();
  if (signal?.aborted) {
    return { points: toPoints(good), strong: true, stopped: true, engineMode };
  }
  if (good.length === 0) return simple();
  const hasMate = good[0]?.mate !== undefined;
  return { points: toPoints(good), strong: true, engineMode, ...(hasMate ? { early: true } : {}) };
}
