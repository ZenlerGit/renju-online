import type { HttpBindings } from '@hono/node-server';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compressed } from './compress.ts';

/** 各组接口共用的：建路由、发 JSON、读请求内容、拒绝请求、出错处理 */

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

export function send(c: Ctx, status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return compressed(c, status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }, JSON.stringify(body));
}

export function clientIp(c: Ctx): string {
  return c.req.header('x-forwarded-for')?.split(',')[0]!.trim() ?? c.env.incoming.socket.remoteAddress ?? 'unknown';
}

export const userAgent = (c: Ctx): string | null => (c.req.header('user-agent') ?? '').slice(0, 200) || null;

/** 读 JSON 请求内容，最多 limit 个字；空的当 {} */
export async function readJson(c: Ctx, limit = 4096): Promise<unknown> {
  const refuse = () => new Refuse(400, '请求内容不对或太大');
  // 一个字最多占 3 字节，先按字节挡住过大的，再按字数算
  await bodyLimit({ maxSize: limit * 3, onError: () => { throw refuse(); } })(c, async () => {});
  const raw = await c.req.text();
  if (raw.length > limit) throw refuse();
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
