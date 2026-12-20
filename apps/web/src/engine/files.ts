import type { RuleId } from '@renju/core';

/**
 * 浏览器里的 AI 引擎（Rapfi 网页版）用到的文件，放在 public/rapfi/<版本>/（见 scripts/rapfi-wasm/build.sh）。
 * 下载过的文件存进浏览器的 Cache Storage，以后不再下载；换版本时改 VERSION，目录和缓存名一起换。
 */
const VERSION = '250615';
export const ENGINE_DIR = `/rapfi/${VERSION}/`;
const CACHE_NAME = `rapfi-${VERSION}`;

export const ENGINE_SCRIPT = 'rapfi.js';
export const ENGINE_WASM = 'rapfi.wasm';
const COMMON = [ENGINE_SCRIPT, ENGINE_WASM, 'model210901.bin'];

/** 每种规则要的神经网络权重；不在这里的规则（反向、六子等）引擎不会下，用简易算法 */
export const RULE_WEIGHTS: Partial<Record<RuleId, string[]>> = {
  renju: ['mix9svqrenju_bs15_black.bin.lz4', 'mix9svqrenju_bs15_white.bin.lz4'],
  freestyle: ['mix9svqfreestyle_bsmix.bin.lz4'],
};

/** 各文件大小（字节），下载进度和“要下多少”用 */
export const FILE_BYTES: Record<string, number> = {
  'rapfi.js': 88_083,
  'rapfi.wasm': 1_138_958,
  'model210901.bin': 23_204,
  'mix9svqrenju_bs15_black.bin.lz4': 9_984_172,
  'mix9svqrenju_bs15_white.bin.lz4': 9_844_944,
  'mix9svqfreestyle_bsmix.bin.lz4': 10_030_398,
};

export function engineFiles(rule: RuleId): string[] | null {
  const w = RULE_WEIGHTS[rule];
  return w ? [...COMMON, ...w] : null;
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

/** 有缓存用缓存，没有就下载并存进缓存；onBytes 报告这个文件已下了多少字节 */
export async function fetchEngineFile(name: string, onBytes?: (loaded: number) => void): Promise<ArrayBuffer> {
  const url = ENGINE_DIR + name;
  const cache = await openCache();
  const hit = await cache?.match(url).catch(() => undefined);
  if (hit) {
    const buf = await hit.arrayBuffer();
    onBytes?.(buf.byteLength);
    return buf;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载 ${name} 失败（${res.status}）`);
  let buf: ArrayBuffer;
  if (onBytes && res.body) {
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      onBytes(loaded);
    }
    const all = new Uint8Array(loaded);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    buf = all.buffer;
  } else {
    buf = await res.arrayBuffer();
  }
  await cache?.put(url, new Response(buf.slice(0), { headers: { 'content-type': res.headers.get('content-type') ?? 'application/octet-stream' } })).catch(() => undefined);
  return buf;
}

let preloading: Promise<void> | null = null;

/** 进网站后在后台把引擎和所有规则的权重下好（不提示）；下过的直接跳过，出错就算了，用的时候再下 */
export function preloadEngine(): Promise<void> {
  if (!simdSupported()) return Promise.resolve();
  preloading ??= (async () => {
    const names = [...new Set(Object.values(RULE_WEIGHTS).flatMap((w) => [...COMMON, ...w!]))];
    const cache = await openCache();
    if (!cache) return;
    for (const name of names) {
      try {
        if (!(await cache.match(ENGINE_DIR + name))) await fetchEngineFile(name);
      } catch {
        return;
      }
    }
  })();
  return preloading;
}
