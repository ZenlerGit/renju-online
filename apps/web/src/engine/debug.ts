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

export interface ErrorInfo {
  message: string;
  file?: string;
  line?: number;
  col?: number;
  stack?: string;
  path?: string;
  version?: string;
}

/**
 * 报错去重和限次：同一条（消息+文件+行）10 秒内只发一次，一个页面最多发 20 条。
 * 只负责决定发不发，发出去的内容由 send 处理；内部出错也不往外抛。
 */
export function createErrorReporter(send: (data: ErrorInfo) => void, now: () => number = Date.now, windowMs = 10_000, max = 20): (info: ErrorInfo) => void {
  const last = new Map<string, number>();
  let count = 0;
  return (info) => {
    try {
      if (count >= max) return;
      const key = `${info.message}|${info.file ?? ''}|${info.line ?? ''}`;
      const t = now();
      const prev = last.get(key);
      if (prev !== undefined && t - prev < windowMs) return;
      last.set(key, t);
      count++;
      send({ ...info, message: info.message.slice(0, 300), stack: info.stack?.split('\n').slice(0, 5).join('\n').slice(0, 1000) });
    } catch {
      // 报错收集本身出错就算了，不能影响页面
    }
  };
}

/** 装上 window.onerror 和 unhandledrejection，只在调试模式开着时往 /api/debug/log 发 */
export function installErrorReporter(): void {
  const report = createErrorReporter((data) => debugSend('error', data));
  const path = () => location.pathname;
  const version = () => `${APP_VERSION}·${APP_COMMIT}`;
  window.addEventListener('error', (e) => report({ message: e.message, file: e.filename, line: e.lineno, col: e.colno, stack: e.error?.stack, path: path(), version: version() }));
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as unknown;
    const err = r instanceof Error ? r : null;
    report({ message: err?.message ?? String(r), stack: err?.stack, path: path(), version: version() });
  });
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

/**
 * 打开测速：页面加载完 3 秒后，把这次打开每个文件的耗时、是否走了缓存、引擎文件在不在缓存里、
 * 浏览器给的存储空间、后台有没有在跑整盘分析，发到调试日志。
 */
export function debugLoadTiming(analysisRunning: () => boolean): Promise<void> {
  return new Promise((done) => {
    const send = async () => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const paint = Object.fromEntries(performance.getEntriesByType('paint').map((p) => [p.name, Math.round(p.startTime)]));
      const files = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).slice(0, 40).map((r) => ({
        url: r.name.replace(location.origin, '').slice(0, 80),
        start: Math.round(r.startTime),
        ms: Math.round(r.duration),
        // transferSize 为 0 且有内容：走了浏览器缓存
        net: r.transferSize,
        size: r.decodedBodySize,
      }));
      let engineCached: string[] = [];
      try {
        for (const key of await caches.keys()) {
          const c = await caches.open(key);
          engineCached = engineCached.concat((await c.keys()).map((q) => `${key}:${q.url.split('/').pop()}`));
        }
      } catch {
        engineCached = ['没有 Cache Storage'];
      }
      let storage: unknown = null;
      try {
        const e = await navigator.storage?.estimate();
        storage = e ? { usedMb: Math.round((e.usage ?? 0) / 1e6), quotaMb: Math.round((e.quota ?? 0) / 1e6) } : null;
      } catch {
        storage = '取不到';
      }
      debugSend('load', {
        page: location.pathname + location.search,
        nav: nav ? { type: nav.type, ttfb: Math.round(nav.responseStart), domReady: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd) } : null,
        paint,
        files,
        engineCached,
        storage,
        analysisRunning: analysisRunning(),
      });
      done();
    };
    const later = () => window.setTimeout(() => void send(), 3000);
    if (document.readyState === 'complete') later();
    else window.addEventListener('load', later, { once: true });
  });
}
