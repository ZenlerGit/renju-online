import { APP_COMMIT, APP_VERSION } from '../version.ts';
import { movesToString, type Point, type RuleId } from '@renju/core';

/**
 * 引擎调试：每次调 Rapfi 都记下用的是单线程还是多线程、算到第几层、用时，
 * 以及多线程退回单线程的原因。后台「调试模式」开关关着时什么都不做。
 */
/** 后台开了「调试模式」才为真（页面取到站点配置后由 main.tsx 打开） */
export let ENGINE_DEBUG = false;
export function enableDebug(on: boolean): void {
  ENGINE_DEBUG = on;
}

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

/** 把调试信息发给服务器写进日志（测试环境），不用用户截图 */
export function debugSend(kind: string, data: unknown): void {
  if (!ENGINE_DEBUG) return;
  try {
    void fetch('/api/debug/log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ build: APP_COMMIT, kind, data }), keepalive: true }).catch(() => undefined);
  } catch {
    // 发不出去就算了
  }
}

export function debugNote(text: string): void {
  if (!ENGINE_DEBUG) return;
  debugSend('note', text);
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
      debugSend('run', { tag, mode, budget: run.budget, ms: run.endedAt - run.startedAt, info: run.info, result });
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

/** 启动时把环境和引擎文件的真实情况报给服务器：每个 wasm 下回来的状态、类型、大小、开头字节，以及浏览器缓存里存的是什么 */
export async function debugProbe(): Promise<void> {
  if (!ENGINE_DEBUG) return;
  const head = (b: ArrayBuffer) => [...new Uint8Array(b.slice(0, 4))].map((x) => x.toString(16).padStart(2, '0')).join(' ');
  debugSend('env', { env: debugEnvLine(), ua: navigator.userAgent, isolated: crossOriginIsolated });
  window.addEventListener('error', (e) => debugSend('error', { message: e.message, file: e.filename, line: e.lineno }));
  window.addEventListener('unhandledrejection', (e) => debugSend('rejection', String((e.reason as Error)?.message ?? e.reason)));
  const files: unknown[] = [];
  for (const n of ['rapfi.wasm', 'rapfi-multi.wasm']) {
    for (const mode of ['default', 'reload'] as const) {
      try {
        const r = await fetch(`/rapfi/250615/${n}`, { cache: mode });
        const b = await r.arrayBuffer();
        files.push({ n, mode, status: r.status, type: r.headers.get('content-type'), size: b.byteLength, head: head(b), cc: r.headers.get('cache-control') });
      } catch (e) {
        files.push({ n, mode, error: String(e) });
      }
    }
  }
  const stored: unknown[] = [];
  try {
    for (const key of await caches.keys()) {
      const c = await caches.open(key);
      for (const req of await c.keys()) {
        if (!req.url.endsWith('.wasm')) continue;
        const r = await c.match(req);
        const b = r ? await r.arrayBuffer() : new ArrayBuffer(0);
        stored.push({ cache: key, url: req.url, type: r?.headers.get('content-type'), size: b.byteLength, head: head(b) });
      }
    }
  } catch (e) {
    stored.push({ error: String(e) });
  }
  debugSend('probe', { files, stored });
}
