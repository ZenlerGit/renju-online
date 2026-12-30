import { randomBytes } from 'node:crypto';
import { clientIp, Refuse, router, send, type Ctx } from '../http.ts';
import { RateLimiter } from '../ratelimit.ts';

/**
 * 分享图临时放一下：微信里长按图片只认真正的网址，网页自己生成的图要先放上来。
 * 只存在内存里，十分钟后丢，重启也丢；总共放不下时先丢最早的。
 */
const KEEP_MS = 10 * 60_000;
/** nginx 对 /api/games/ 放行到 600 KB */
const MAX_BYTES = 600 * 1024;
const MAX_TOTAL = 32 * 1024 * 1024;

/** 按文件头认：只收网页会生成的 PNG 和 GIF */
function kindOf(b: Buffer): 'png' | 'gif' | null {
  if (b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (b.length > 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
  return null;
}

async function readBytes(c: Ctx): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = c.req.raw.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      void reader.cancel();
      throw new Refuse(413, '图片太大');
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

export function shareImageRoutes(now: () => number = Date.now) {
  const limiter = new RateLimiter(120, 60 * 60_000); // 每个网络每小时最多 120 张
  /** 按放进来的先后排 */
  const kept = new Map<string, { bytes: Buffer; at: number }>();
  let total = 0;
  const drop = (id: string) => {
    total -= kept.get(id)!.bytes.length;
    kept.delete(id);
  };
  const tidy = (room: number) => {
    for (const [id, x] of kept) {
      if (now() - x.at < KEEP_MS && total + room <= MAX_TOTAL) break;
      drop(id);
    }
  };
  setInterval(() => tidy(0), 60_000).unref();

  const r = router();
  r.post('/api/games/share-image', async (c) => {
    if (!limiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const bytes = await readBytes(c);
    const kind = kindOf(bytes);
    if (!kind) return send(c, 400, { error: 'bad-request' });
    tidy(bytes.length);
    const id = `${randomBytes(12).toString('hex')}.${kind}`;
    kept.set(id, { bytes, at: now() });
    total += bytes.length;
    return send(c, 200, { url: `/api/games/share-image/${id}` });
  });
  r.get('/api/games/share-image/:id', (c) => {
    tidy(0);
    const id = c.req.param('id');
    const x = kept.get(id);
    if (!x) return send(c, 404, { error: 'not-found' });
    return new Response(x.bytes as BodyInit, { headers: { 'content-type': id.endsWith('.gif') ? 'image/gif' : 'image/png', 'content-length': String(x.bytes.length), 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff' } });
  });
  return r;
}
