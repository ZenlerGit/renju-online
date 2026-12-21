import { APP_COMMIT, APP_VERSION } from '../version.ts';
import { movesToString, type Point, type RuleId } from '@renju/core';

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
  const limitMs = maxSeconds * 1000;
  state.runs = [run, ...state.runs].slice(0, 6);
  emit();
  return {
    progress(info) {
      run.info = info;
      emit();
    },
    end(result) {
      run.endedAt = Date.now();
      const depth = /Depth (\S+)/.exec(run.info)?.[1];
      const why = result === '完成' ? (run.endedAt - run.startedAt >= limitMs * 0.95 ? '到时间停止' : '算完') : result;
      run.result = depth ? `${why} · 到第${depth}层` : why;
      emit();
    },
  };
}

/** 这台设备的环境：是否跨源隔离、能否用共享内存、核数、从哪里打开 */
export function debugEnvLine(): string {
  const ua = navigator.userAgent;
  const where = /MicroMessenger/i.test(ua) ? '微信' : /; wv\)|Version\/[\d.]+ Chrome/.test(ua) ? 'App/WebView' : '浏览器';
  const sab = typeof SharedArrayBuffer !== 'undefined';
  return `${APP_VERSION}·${APP_COMMIT} · ${where} · 隔离${crossOriginIsolated ? '✓' : '✗'} · 共享内存${sab ? '✓' : '✗'} · ${navigator.hardwareConcurrency ?? '?'}核`;
}

export const serverCompareOn = (): boolean => ENGINE_DEBUG && localStorage.getItem('eng-debug-server') === '1';
export function setServerCompare(on: boolean): void {
  localStorage.setItem('eng-debug-server', on ? '1' : '0');
  emit();
}

/** 把同一个局面也发给服务器上的原生 Rapfi 算，结果记成一条调试记录 */
export function debugServerRun(rule: RuleId, moves: readonly Point[], nodes: number, maxSeconds: number, tag: string): void {
  if (!serverCompareOn()) return;
  const run = debugRunStart(`服务器·${tag}`, 'Rapfi原生 · 1线程', nodes, maxSeconds);
  if (!run) return;
  fetch('/api/debug/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rule, code: movesToString([...moves]), nodes, maxSeconds }) })
    .then(async (r) => {
      const data = (await r.json()) as { info?: string; error?: string };
      if (!r.ok) return run.end(`出错：${data.error ?? r.status}`);
      run.progress(data.info ?? '');
      run.end('完成');
    })
    .catch((e: unknown) => run.end(`出错：${e instanceof Error ? e.message : String(e)}`));
}
