import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { compressed } from '../compress.ts';
import { router, send, type Ctx } from '../http.ts';
import type { SanshouPool } from '../sanshouPool.ts';
import type { VcfPool } from '../vcfPool.ts';

/** 头像、题库文件和打包好的网页 */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

const AVATAR_MIME: Record<string, string> = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };

export function fileRoutes({ vcf, sanshou, avatarDir, webDist }: { vcf: VcfPool; sanshou: SanshouPool; avatarDir: string; webDist: string }) {
  const r = router();

  r.get('/avatars/:name{[0-9a-f]{16}\\.(?:webp|jpg|png)}', async (c) => {
    const name = c.req.param('name');
    const bytes = await readFile(join(avatarDir, name)).catch(() => null);
    if (!bytes) return send(c, 404, { error: 'not-found' });
    return new Response(bytes, { headers: { 'content-type': AVATAR_MIME[extname(name)]!, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
  });

  const poolFile = (c: Ctx, body: string | Buffer | null) =>
    body === null
      ? send(c, 404, { error: 'not-found' })
      : compressed(c, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }, body, c.req.path);
  r.get('/vcf/:file{(?:(?:challenge|practice)-[1-9][0-9]?|manifest)\\.json}', (c) => poolFile(c, vcf.file(c.req.param('file'))));
  r.get('/sanshou/:file{(?:index|set-[0-9a-f]{8})\\.json}', (c) => poolFile(c, sanshou.file(c.req.param('file'))));

  r.get('*', async (c) => {
    const rel = normalize(decodeURIComponent(new URL(c.req.url).pathname)).replace(/^([/\\])+/, '');
    let file = join(webDist, rel);
    if (!file.startsWith(webDist)) return send(c, 400, { error: 'bad path' });
    try {
      if (!(await stat(file)).isFile()) throw new Error();
    } catch {
      file = join(webDist, 'index.html'); // 前端路由：/ 和 /r/123456 都返回首页文件
    }
    try {
      const body = await readFile(file);
      // assets 文件名带哈希；rapfi/ 按引擎版本分目录（见 scripts/rapfi-wasm/build.sh），recognize/ 按模型和运行库版本分目录，内容不会变
      const isAsset = file.includes(`${join('dist', 'assets')}`) || file.includes(`${join('dist', 'rapfi')}`) || file.includes(`${join('dist', 'recognize')}`);
      const headers = {
        'content-type': MIME[extname(file)] ?? 'application/octet-stream',
        'cache-control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
      };
      return compressed(c, 200, headers, body, file);
    } catch {
      return new Response('前端还没有构建：先运行 npm run build', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  });

  return r;
}
