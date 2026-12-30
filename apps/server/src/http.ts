import type { HttpBindings } from '@hono/node-server';
import { Hono, type Context } from 'hono';
import { encodeBody } from './compress.ts';

/** 各组 HTTP 接口共用的：建路由、发 JSON、取 IP、读请求内容、拒绝请求、出错处理 */

export type Env = { Bindings: HttpBindings };
export type Ctx = Context<Env>;
export const router = (): Hono<Env> => new Hono<Env>();

/** 拒绝这次请求：在接口里 throw，由 onError 发给前端 */
export class Refuse extends Error {
  readonly status: number;
  readonly extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** 发内容：文本、JSON 这些按浏览器支持的编码压缩（见 compress.ts） */
export function compressed(c: Ctx, status: number, headers: Record<string, string>, body: Buffer | string, cacheKey?: string): Response {
  const out = encodeBody(c.req.header('accept-encoding') ?? '', headers, body, cacheKey);
  return new Response(out.body as BodyInit, { status, headers: out.headers });
}

export function send(c: Ctx, status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return compressed(c, status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }, JSON.stringify(body));
}

/** 真实 IP：nginx 写的 X-Forwarded-For 第一个，没有就用连接地址 */
export function clientIp(c: Ctx): string {
  return c.req.header('x-forwarded-for')?.split(',')[0]!.trim() ?? c.env.incoming.socket.remoteAddress ?? 'unknown';
}

export const userAgent = (c: Ctx): string | null => (c.req.header('user-agent') ?? '').slice(0, 200) || null;

/** 读整个请求体（文件上传），边读边数，超过 limit 字节回 null */
export async function readBytes(c: Ctx, limit: number): Promise<Buffer | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = c.req.raw.body?.getReader();
  for (;;) {
    const chunk = reader && (await reader.read());
    if (!chunk || chunk.done) break;
    size += chunk.value.length;
    if (size > limit) {
      void reader.cancel();
      return null;
    }
    parts.push(chunk.value);
  }
  return Buffer.concat(parts);
}

/** 读 JSON 请求内容，最多 limit 个字；空的当 {}；太大或不是 JSON 回 400 */
export async function readJson(c: Ctx, limit = 4096): Promise<unknown> {
  const refuse = () => new Refuse(400, '请求内容不对或太大');
  // 边读边数，超了马上停；一个汉字可能被切在两块之间，用流式解码接起来
  const reader = c.req.raw.body?.getReader();
  const decoder = new TextDecoder();
  let raw = '';
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
      if (raw.length > limit) {
        void reader.cancel();
        throw refuse();
      }
    }
  }
  raw += decoder.decode();
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw refuse();
  }
}

export function onError(e: Error, c: Ctx): Response {
  if (e instanceof Refuse) return send(c, e.status, { error: e.message, ...e.extra });
  console.error(e);
  return send(c, 500, { error: 'server' });
}
