/**
 * 测试环境（9443）的引擎调试：每次调 Rapfi 都记下用的是单线程还是多线程、算到第几层、用时，
 * 以及多线程退回单线程的原因。线上端口不同，永远不开。
 */
export const ENGINE_DEBUG = typeof location !== 'undefined' && location.port === '9443';

export interface DebugRun {
  id: number;
  tag: string;
  mode: string;
  budget: string;
  startedAt: number;
  endedAt?: number;
  /** 引擎最近一行输出（层数、评分、用时、步数、速度） */
  info: string;
  result?: string;
}

const state = { runs: [] as DebugRun[], notes: [] as string[] };
const listeners = new Set<() => void>();
let nextRun = 1;
const emit = () => listeners.forEach((f) => f());

export const debugState = () => state;
export function subscribeDebug(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

export function debugNote(text: string): void {
  if (!ENGINE_DEBUG) return;
  state.notes = [...state.notes.slice(-5), text];
  emit();
}

export function debugRunStart(tag: string, mode: string, nodes: number, maxSeconds: number): { progress(info: string): void; end(result: string): void } | null {
  if (!ENGINE_DEBUG) return null;
  const run: DebugRun = { id: nextRun++, tag, mode, budget: `${Math.round(nodes / 1000)}k步 / ${maxSeconds}秒`, startedAt: Date.now(), info: '' };
  state.runs = [run, ...state.runs].slice(0, 6);
  emit();
  return {
    progress(info) {
      run.info = info;
      emit();
    },
    end(result) {
      run.endedAt = Date.now();
      run.result = result;
      emit();
    },
  };
}

/** 这台设备的环境：是否跨源隔离、能否用共享内存、核数、从哪里打开 */
export function debugEnvLine(): string {
  const ua = navigator.userAgent;
  const where = /MicroMessenger/i.test(ua) ? '微信' : /; wv\)|Version\/[\d.]+ Chrome/.test(ua) ? 'App/WebView' : '浏览器';
  const sab = typeof SharedArrayBuffer !== 'undefined';
  return `${where} · 隔离${crossOriginIsolated ? '✓' : '✗'} · 共享内存${sab ? '✓' : '✗'} · ${navigator.hardwareConcurrency ?? '?'}核`;
}
