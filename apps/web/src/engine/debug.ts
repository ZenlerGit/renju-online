import { APP_COMMIT, APP_VERSION } from '../version.ts';
import { movesToString, type Point, type RuleId } from '@renju/core';

/**
 * 引擎调试：每次调 Rapfi 都记下用的是单线程还是多线程、算到第几层、用时，
 * 以及多线程退回单线程的原因。两种打开方式：
 * - 后台「调试模式」：所有设备都出面板，并把日志发到服务器；
 * - 本机暗号：在意见反馈里输入 DEBUG_UNLOCK_CODE，只有这台设备出面板，不发日志、不开服务器对比。
 * 都没开时什么都不做。
 */
/** 本机打开调试面板的暗号：在意见反馈里原样输入，提交时不会当反馈发出。改暗号只改这一处 */
export const DEBUG_UNLOCK_CODE = '#herzdebug';
const DEVICE_KEY = 'renju.debug.device';

/** 这台设备用暗号打开了调试（记在本机，一直开着，直到再输一次暗号） */
export const deviceDebugOn = (): boolean => localStorage.getItem(DEVICE_KEY) === '1';
/** 切换本机调试，返回切换后的状态 */
export function toggleDeviceDebug(): boolean {
  const on = !deviceDebugOn();
  if (on) localStorage.setItem(DEVICE_KEY, '1');
  else localStorage.removeItem(DEVICE_KEY);
  enableDebug(on || SERVER_DEBUG, SERVER_DEBUG);
  return on;
}

/** 面板开着才为真 */
export let ENGINE_DEBUG = false;
/** 后台开了「调试模式」才为真：只有这时才往服务器发日志、才能让服务器也算一遍对比 */
let SERVER_DEBUG = false;
export function enableDebug(on: boolean, server = false): void {
  ENGINE_DEBUG = on;
  SERVER_DEBUG = server;
}
export const serverDebugOn = (): boolean => SERVER_DEBUG;

export interface DebugRun {
  id: number;
  tag: string;
  mode: string;
  budget: string;
  startedAt: number;
  endedAt?: number;
  /** 引擎最近一行输出（层数、评分、用时、步数、速度） */
  info: string;
  /** 引擎这次的输出，最多留最后 20 行 */
  log: string[];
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
  if (!SERVER_DEBUG) return;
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

export function debugRunStart(tag: string, mode: string, nodes: number, maxSeconds: number, nbest?: number): { progress(info: string): void; end(result: string): void } | null {
  if (!ENGINE_DEBUG) return null;
  const run: DebugRun = { id: nextRun++, tag, mode, budget: `${Math.round(nodes / 1000)}k步 / ${maxSeconds}秒${nbest ? ` / 前${nbest}个点` : ''}`, startedAt: Date.now(), info: '', log: [] };
  const limitMs = maxSeconds * 1000;
  state.runs = [run, ...state.runs].slice(0, 10);
  emit();
  return {
    progress(info) {
      run.info = info;
      run.log = [...run.log.slice(-19), info];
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

export const serverCompareOn = (): boolean => SERVER_DEBUG && localStorage.getItem('eng-debug-server') === '1';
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
  if (!SERVER_DEBUG) return;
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

/** 面板上「复制」用：环境、提示和每次计算的记录，整理成纯文本 */
export function debugText(): string {
  const lines = [debugEnvLine(), ...state.notes.map((n) => `提示：${n}`)];
  for (const r of state.runs) {
    const secs = (((r.endedAt ?? Date.now()) - r.startedAt) / 1000).toFixed(1);
    lines.push('', `${r.tag} · ${r.mode} · ${r.budget} · ${secs}秒 · ${r.result ?? '计算中'}`, ...r.log);
  }
  return lines.join('\n');
}
