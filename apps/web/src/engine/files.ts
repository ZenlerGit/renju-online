import type { RuleId } from '@renju/core';
import { ENGINE_VERSION, nativeCores, nativeFile } from './native.ts';

/**
 * 浏览器里的 AI 引擎（Rapfi 网页版）用到的文件，放在 public/rapfi/<版本>/（见 scripts/rapfi-wasm/build.sh）。
 * 下载过的文件存进浏览器的 Cache Storage，以后不再下载；换版本时改 native.ts 的 ENGINE_VERSION，目录和缓存名一起换；同目录重编改 ENGINE_REV。
 */
export const ENGINE_DIR = `/rapfi/${ENGINE_VERSION}/`;
/** 同一目录里的文件重新编译过就加 1：缓存名和多线程脚本的地址跟着换，旧缓存不会再被用到 */
export const ENGINE_REV = 2;
const CACHE_NAME = `rapfi-${ENGINE_VERSION}-${ENGINE_REV}`;

/** 认得墙的 Rapfi（见 scripts/rapfi-walls/build.sh），局面里有墙（搅局的禁点）时用。不用神经网络，只有引擎和经典模型 */
export const WALLS_DIR = '/rapfi/walls-1/';

export const ENGINE_SCRIPT = 'rapfi.js';
export const ENGINE_WASM = 'rapfi.wasm';
export const MULTI_SCRIPT = 'rapfi-multi.js';
export const MULTI_WASM = 'rapfi-multi.wasm';
const COMMON = [ENGINE_SCRIPT, ENGINE_WASM, 'model210901.bin'];

/** 浏览器是否开启了跨源隔离并支持 SharedArrayBuffer（多线程 WASM 必需） */
export function threadsSupported(): boolean {
  try {
    return typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
  } catch {
    return false;
  }
}

/** 推荐线程数（至少 1，最多 8；留 1 核给界面） */
export function recommendedThreads(): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(1, Math.min(8, cores - 1));
}

/** 下载时这么久一点数据都没来，就断开重下 */
export const STALL_MS = 10_000;
/** 一个文件最多下几次 */
export const TRIES = 3;

/** 取一个文件：半路没动静、断了都从头再取，几次都不行才报错。onBytes 报告已下了多少字节 */
async function download(url: string, init: RequestInit = {}, onBytes?: (loaded: number) => void): Promise<{ res: Response; buf: ArrayBuffer }> {
  for (let i = 1; ; i++) {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(), STALL_MS);
    };
    try {
      alive();
      const res = await fetch(url, { ...init, signal: stop.signal });
      const parts: Uint8Array[] = [];
      let loaded = 0;
      const reader = res.body?.getReader();
      while (reader) {
        alive();
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.length;
        onBytes?.(loaded);
      }
      const all = new Uint8Array(loaded);
      let at = 0;
      for (const p of parts) {
        all.set(p, at);
        at += p.length;
      }
      return { res, buf: all.buffer };
    } catch (e) {
      if (i >= TRIES) throw new Error(`下载 ${url.split('/').pop()} 失败，网络不通（${e instanceof Error ? e.message : String(e)}）`);
    } finally {
      clearTimeout(timer);
    }
  }
}

let multiProbe: Promise<boolean> | null = null;
/** 有没有多线程版 rapfi-multi.wasm：本机下过就有，没下过问服务器。问到了就记住，网络不通没问到的下次再问 */
export function hasMultiEngine(): Promise<boolean> {
  if (!threadsSupported()) return Promise.resolve(false);
  const isWasm = (r: Response) => r.ok && (r.headers.get('content-type') ?? '').includes('wasm');
  const probe = async () => {
    const hit = await (await openCache())?.match(ENGINE_DIR + MULTI_WASM).catch(() => undefined);
    return (!!hit && isWasm(hit)) || isWasm((await download(ENGINE_DIR + MULTI_WASM, { method: 'HEAD' })).res);
  };
  multiProbe ??= probe().catch(
    () => {
      multiProbe = null;
      return false;
    },
  );
  return multiProbe;
}

/** 多线程的胶水脚本要用 <script> 加载，子线程还会各取一次：先下进浏览器自己的缓存 */
export async function fetchScript(url: string): Promise<void> {
  await download(url);
}

/** 每种规则要的神经网络权重；不在这里的规则（反向、六子等）引擎不会下，用简易算法 */
export const RULE_WEIGHTS: Partial<Record<RuleId, string[]>> = {
  renju: ['mix9svqrenju_bs15_black.bin.lz4', 'mix9svqrenju_bs15_white.bin.lz4'],
  freestyle: ['mix9svqfreestyle_bsmix.bin.lz4'],
};

/** 各文件大小（字节），下载进度和“要下多少”用 */
export const FILE_BYTES: Record<string, number> = {
  'rapfi.js': 75_271,
  'rapfi.wasm': 1_161_789,
  'rapfi-multi.js': 94_796,
  'rapfi-multi.wasm': 1_134_584,
  'model210901.bin': 23_204,
  'mix9svqrenju_bs15_black.bin.lz4': 9_984_172,
  'mix9svqrenju_bs15_white.bin.lz4': 9_844_944,
  'mix9svqfreestyle_bsmix.bin.lz4': 10_030_398,
};

export function engineFiles(rule: RuleId, multi = false, walls = false): string[] | null {
  const w = RULE_WEIGHTS[rule];
  if (!w) return null;
  const base = multi ? [MULTI_SCRIPT, MULTI_WASM, 'model210901.bin'] : COMMON;
  return walls ? base : [...base, ...w];
}

/** 进了有禁点的机器人房：先把认得墙的引擎下好，第一次出现禁点时不用等 */
export async function preloadWalls(): Promise<void> {
  if (!simdSupported()) return;
  const multi = await hasMultiEngine();
  for (const n of [multi ? MULTI_WASM : ENGINE_WASM, ...(multi ? [] : [ENGINE_SCRIPT]), 'model210901.bin']) await fetchEngineFile(n, undefined, 'low', WALLS_DIR).catch(() => undefined);
}

/** 浏览器支不支持 WebAssembly SIMD（引擎要用；iOS 16.4、安卓 Chrome 91 起都有） */
export function simdSupported(): boolean {
  try {
    // 最小的带 SIMD 指令的模块：一个返回 v128 常量的函数
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 22, 1, 20, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 11]);
    return typeof WebAssembly === 'object' && WebAssembly.validate(bytes);
  } catch {
    return false;
  }
}

async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

/** wasm 文件开头必须是 00 61 73 6d；不是的（比如拿到了网页）说明文件坏了 */
const badWasm = (name: string, buf: ArrayBuffer): boolean => name.endsWith('.wasm') && !(buf.byteLength > 4 && new DataView(buf).getUint32(0) === 0x0061736d);
const headHex = (buf: ArrayBuffer): string => [...new Uint8Array(buf.slice(0, 4))].map((b) => b.toString(16).padStart(2, '0')).join(' ');

/** 有缓存用缓存，没有就下载并存进缓存；onBytes 报告这个文件已下了多少字节 */
export async function fetchEngineFile(name: string, onBytes?: (loaded: number) => void, priority: 'high' | 'low' | 'auto' = 'auto', dir = ENGINE_DIR): Promise<ArrayBuffer> {
  const url = dir + name;
  const cache = await openCache();
  let hit = await cache?.match(url).catch(() => undefined);
  // 缓存里存过网页（文件当时不在，服务器回了首页）就丢掉重下
  if (hit && (hit.headers.get('content-type') ?? '').includes('text/html')) {
    await cache?.delete(url).catch(() => undefined);
    hit = undefined;
  }
  if (hit) {
    const buf = await hit.arrayBuffer();
    if (!badWasm(name, buf)) {
      onBytes?.(buf.byteLength);
      return buf;
    }
    await cache?.delete(url).catch(() => undefined);
  }
  const got = await download(url, { priority } as RequestInit, onBytes);
  const res = got.res;
  let buf = got.buf;
  if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`下载 ${name} 失败（${res.status}）`);
  if (badWasm(name, buf)) {
    // 浏览器或微信自己的缓存里可能是坏的：绕过缓存再下一次
    buf = (await download(url, { cache: 'reload' })).buf;
    if (badWasm(name, buf)) throw new Error(`${name} 下回来不是 wasm（开头 ${headHex(buf)}），请刷新重试`);
  }
  await cache?.put(url, new Response(buf.slice(0), { headers: { 'content-type': res.headers.get('content-type') ?? 'application/octet-stream' } })).catch(() => undefined);
  return buf;
}

/** 不管什么规则都要的文件：安卓 App 里引擎在 App 里，只缺一个经典模型 */
const BASE = nativeCores() ? ['model210901.bin'] : COMMON;
/** 还没下的文件，按顺序一个一个下：引擎 → 这个规则的权重 */
const queue: string[] = [];
let running = false;

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  const native = nativeCores() > 0;
  const cache = native ? null : await openCache();
  while ((native || cache) && queue.length > 0) {
    const name = queue.shift()!;
    try {
      if (native) await nativeFile(name);
      else if (!(await cache!.match(ENGINE_DIR + name))) await fetchEngineFile(name, undefined, 'low');
    } catch {
      break; // 出错就算了，用的时候再下
    }
  }
  running = false;
}

/** 在用流量：浏览器开了省流量，或当前是移动网络 */
function onMeteredNetwork(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; type?: string } }).connection;
  return !!c?.saveData || c?.type === 'cellular';
}

/**
 * 进了房间、打开复盘这类要用 AI 的页面以后，浏览器空闲时在后台把这个规则要的引擎和权重下好（不提示），存进 Cache Storage（安卓 App 里由 App 存），下过的跳过。
 * 一个文件下完再下下一个，请求标低优先级，不和页面本身抢网速。
 * 在用流量时不预下（allowMetered 为真才下），用到 AI 时再下。
 */
export function preloadWhenIdle(rule: RuleId, allowMetered = false): void {
  if (!simdSupported() && !nativeCores()) return;
  if (!allowMetered && onMeteredNetwork()) return;
  for (const n of [...BASE, ...(RULE_WEIGHTS[rule] ?? [])]) if (!queue.includes(n)) queue.push(n);
  const start = () => {
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) idle(() => void drain(), { timeout: 5000 });
    else window.setTimeout(() => void drain(), 1000);
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
