import { APP_COMMIT, APP_VERSION } from '../version.ts';
import { nativeCores } from './native.ts';
import { movesToString, type Point, type RuleId } from '@renju/core';

/**
 * 调试：后台「调试模式」是总闸；开着时，在意见反馈里输过 DEBUG_CODE 的设备出调试条。
 * 调试条里一项一项开关（DEBUG_ITEMS），开了哪项才记哪项、显示哪项、往服务器发哪项，记在本机 localStorage，
 * 和 debug 库按命名空间开关的做法一样。以后加调试信息就在 DEBUG_ITEMS 里加一项。
 */
/** 在意见反馈里原样输入：这台设备打开调试条，再输一次关掉；不当反馈发出 */
export const DEBUG_CODE = '调试模式';
const DEVICE_KEY = 'renju.debug.device';
const ITEMS_KEY = 'renju.debug.items';

/** 每项开关；「刷新后记」的是打开页面时才记一次的 */
export const DEBUG_ITEMS = {
  env: { name: '环境', hint: '版本、在哪打开、多线程条件、屏幕' },
  engine: { name: '引擎', hint: '单 / 多线程、层数、用时、速度、退回原因' },
  compare: { name: '对比', hint: '复盘单步分析时服务器也算一遍' },
  net: { name: '连接', hint: '房间连上、进房、断开、超时、重连、延迟' },
  match: { name: '匹配', hint: '排队时服务器回了什么、配到哪个房间' },
  input: { name: '手势和识图', hint: '双指点棋盘、往图片识谱里拖和粘贴时收到了什么，识别不准上报发没发出去' },
  splash: { name: '开屏', hint: '开屏每一步和怎么结束的（刷新后记）' },
  load: { name: '打开速度', hint: '每个文件耗时、缓存、存储空间（刷新后记）' },
  probe: { name: '引擎文件', hint: '下载状态、缓存里存的（刷新后记）' },
  economy: { name: '商城', hint: '余额、购买、兑换、充值、领奖时服务器回了什么' },
  error: { name: '报错', hint: '页面报错和没接住的出错' },
} as const;
export type DebugItem = keyof typeof DEBUG_ITEMS;

/** 这台设备输过暗号（记在本机，直到再输一次） */
export const deviceDebugOn = (): boolean => localStorage.getItem(DEVICE_KEY) === '1';
/** 切换这台设备的调试，返回切换后的状态 */
export function toggleDeviceDebug(): boolean {
  const on = !deviceDebugOn();
  if (on) localStorage.setItem(DEVICE_KEY, '1');
  else localStorage.removeItem(DEVICE_KEY);
  enableDebug(on);
  return on;
}

/** 调试条开着才为真 */
export let ENGINE_DEBUG = false;
export function enableDebug(on: boolean): void {
  ENGINE_DEBUG = on;
}

/** 本机勾了哪些项，第一次用时从 localStorage 读 */
let items: Set<DebugItem> | null = null;
const checked = (): Set<DebugItem> => (items ??= new Set((localStorage.getItem(ITEMS_KEY) ?? '').split(',').filter((x): x is DebugItem => x in DEBUG_ITEMS)));
/** 调试条开着、这一项也开着 */
export const debugOn = (item: DebugItem): boolean => ENGINE_DEBUG && checked().has(item);
export const debugItemChecked = (item: DebugItem): boolean => checked().has(item);
export function setDebugItem(item: DebugItem, on: boolean): void {
  const set = checked();
  if (on) set.add(item);
  else set.delete(item);
  localStorage.setItem(ITEMS_KEY, [...set].join(','));
  state.notes = state.notes.filter((n) => set.has(n.item));
  emit();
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
  /** 引擎这次的输出，最多留最后 20 行 */
  log: string[];
  result?: string;
}

const state = { runs: [] as DebugRun[], notes: [] as { item: DebugItem; text: string }[] };
const listeners = new Set<() => void>();
let nextRun = 1;
const emit = () => listeners.forEach((f) => f());

export const debugState = () => state;
export function subscribeDebug(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** 这一项开着就把调试信息发给服务器写进日志（测试环境），不用用户截图；kind 是日志里的类型 */
export function debugSend(item: DebugItem, kind: string, data: unknown): void {
  if (!debugOn(item)) return;
  try {
    void fetch('/api/debug/log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ build: APP_COMMIT, kind, data }), keepalive: true }).catch(() => undefined);
  } catch {
    // 发不出去就算了
  }
}

/** 一条提示：显示在调试条上，也发到调试日志（类型是这一项的名字） */
export function debugNote(item: DebugItem, text: string): void {
  if (!debugOn(item)) return;
  debugSend(item, item, text);
  state.notes = [...state.notes.slice(-7), { item, text }];
  emit();
}

export function debugRunStart(tag: string, mode: string, nodes: number, maxSeconds: number, nbest?: number): { progress(info: string): void; end(result: string, speed?: number): void } | null {
  if (!debugOn('engine')) return null;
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
    end(result, speed) {
      run.endedAt = Date.now();
      const depth = /Depth (\S+)/.exec(run.info)?.[1];
      const why = result === '完成' ? (run.endedAt - run.startedAt >= limitMs * 0.95 ? '到时间停止' : '算完') : result;
      debugSend('engine', 'run', { tag, mode, budget: run.budget, ms: run.endedAt - run.startedAt, info: run.info, result, speed });
      run.result = `${why}${depth ? ` · 到第${depth}层` : ''}${speed ? ` · 每秒${(speed / 10_000).toFixed(1)}万步` : ''}`;
      emit();
    },
  };
}

/** 这台设备的环境：是否跨源隔离、能否用共享内存、核数、从哪里打开 */
export function debugEnvLine(): string {
  const ua = navigator.userAgent;
  const where = /MicroMessenger/i.test(ua) ? '微信' : /; wv\)|Version\/[\d.]+ Chrome/.test(ua) ? 'App/WebView' : '浏览器';
  const sab = typeof SharedArrayBuffer !== 'undefined';
  return `${APP_VERSION}·${APP_COMMIT} · ${where} · 隔离${crossOriginIsolated ? '✓' : '✗'} · 共享内存${sab ? '✓' : '✗'} · ${navigator.hardwareConcurrency ?? '?'}核${nativeCores() ? ' · 原生引擎✓' : ''} · 屏幕 ${innerWidth}×${innerHeight}@${devicePixelRatio}`;
}

/** 把同一个局面也发给服务器上的原生 Rapfi 算，结果记成一条调试记录 */
export function debugServerRun(rule: RuleId, moves: readonly Point[], nodes: number, maxSeconds: number, tag: string): void {
  if (!debugOn('compare')) return;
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
  if (!debugOn('probe')) return;
  const head = (b: ArrayBuffer) => [...new Uint8Array(b.slice(0, 4))].map((x) => x.toString(16).padStart(2, '0')).join(' ');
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
  debugSend('probe', 'probe', { files, stored });
}

/**
 * 打开测速：页面加载完 3 秒后，把这次打开每个文件的耗时、是否走了缓存、引擎文件在不在缓存里、
 * 浏览器给的存储空间、后台有没有在跑整盘分析，发到调试日志。
 */
export function debugLoadTiming(analysisRunning: () => boolean): Promise<void> {
  if (!debugOn('load')) return Promise.resolve();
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
      debugSend('load', 'load', {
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

/** 调试条打开时：环境开着就报一次环境；页面报错一直听着，报错那项开着才记 */
export function debugStart(): void {
  debugSend('env', 'env', { env: debugEnvLine(), ua: navigator.userAgent, isolated: crossOriginIsolated });
  window.addEventListener('error', (e) => debugNote('error', `${e.message} ${e.filename}:${e.lineno}`));
  window.addEventListener('unhandledrejection', (e) => debugNote('error', `没接住的出错：${String((e.reason as Error)?.message ?? e.reason)}`));
}

/** 面板上「复制」用：环境、提示和每次计算的记录，整理成纯文本 */
export function debugText(): string {
  const lines = [...(debugOn('env') ? [debugEnvLine()] : []), ...state.notes.map((n) => `${DEBUG_ITEMS[n.item].name}：${n.text}`)];
  for (const r of state.runs) {
    const secs = (((r.endedAt ?? Date.now()) - r.startedAt) / 1000).toFixed(1);
    lines.push('', `${r.tag} · ${r.mode} · ${r.budget} · ${secs}秒 · ${r.result ?? '计算中'}`, ...r.log);
  }
  return lines.join('\n');
}
