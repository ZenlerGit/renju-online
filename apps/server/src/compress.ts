import type { ServerResponse } from 'node:http';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

/**
 * 发响应时按浏览器支持的编码压缩：支持 br 用 br，否则 gzip。
 * 文本、JSON、JS、wasm 才压，小于 1KB 的不压。
 * 传了 cacheKey 的（静态文件、题库文件）压一次就记住，内容没变下次直接发。
 */
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|wasm)|image\/svg)/;
const MIN_BYTES = 1024;
const cache = new Map<string, { src: Buffer | string; br?: Buffer; gzip?: Buffer }>();

function pick(accept: string): 'br' | 'gzip' | null {
  if (/\bbr\b/.test(accept)) return 'br';
  if (/\bgzip\b/.test(accept)) return 'gzip';
  return null;
}

function encode(enc: 'br' | 'gzip', body: Buffer | string, strong: boolean): Buffer {
  return enc === 'br'
    ? brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: strong ? 9 : 4 } })
    : gzipSync(body, { level: strong ? 9 : 6 });
}

const same = (a: Buffer | string, b: Buffer | string): boolean => a === b || (Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.equals(b));

/** 按 Accept-Encoding 压好要发的内容，返回发出去的头和内容 */
export function encodeBody(accept: string, headers: Record<string, string>, body: Buffer | string, cacheKey?: string): { headers: Record<string, string>; body: Buffer | string } {
  const type = headers['content-type'] ?? '';
  const size = typeof body === 'string' ? Buffer.byteLength(body) : body.length;
  const enc = COMPRESSIBLE.test(type) && size >= MIN_BYTES ? pick(accept) : null;
  if (!enc) return { headers, body };
  let out: Buffer;
  if (cacheKey) {
    let hit = cache.get(cacheKey);
    if (!hit || !same(hit.src, body)) cache.set(cacheKey, (hit = { src: body }));
    out = hit[enc] ??= encode(enc, body, true);
  } else {
    out = encode(enc, body, false);
  }
  return { headers: { ...headers, 'content-encoding': enc, vary: 'Accept-Encoding' }, body: out };
}

export function sendBody(res: ServerResponse, status: number, headers: Record<string, string>, body: Buffer | string, cacheKey?: string): void {
  const out = encodeBody(String(res.req?.headers['accept-encoding'] ?? ''), headers, body, cacheKey);
  res.writeHead(status, out.headers);
  res.end(res.req?.method === 'HEAD' ? undefined : out.body);
}
