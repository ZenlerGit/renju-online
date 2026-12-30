import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { splashFileUrl, splashFor, splashNow } from '@renju/core';
import { compressed, router, send } from '../http.ts';
import { currentSite } from '../site.ts';

/** 打包好的网页：别的接口都没接住的 GET 走这里，前端路由的网址都给首页文件 */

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

/** 页面里写上网页现在该放的开屏，一打开就开始下文件，不等页面代码；App（UA 带 RenjuApp）自己放，不写 */
function homeSplash(html: Buffer, ua: string): Buffer {
  const now = Date.now();
  const item = /\bRenjuApp\b/.test(ua) ? undefined : splashNow(splashFor('web', currentSite().splash, now).items, now);
  if (!item) return html;
  const tags = `<script>splash={item:${JSON.stringify(item)},file:fetch("${splashFileUrl(item.file)}").then(r=>r.ok&&r.blob().then(()=>true)).catch(()=>false)}</script>`;
  return Buffer.from(html.toString().replace('</head>', () => `${tags}</head>`));
}

export function webRoutes(dist: string) {
  const r = router();
  r.get('*', async (c) => {
    const pathname = new URL(c.req.url).pathname;
    let path: string;
    try {
      path = decodeURIComponent(pathname);
    } catch {
      return send(c, 400, { error: 'bad-request' });
    }
    let file = join(dist, normalize(path).replace(/^([/\\])+/, ''));
    if (!file.startsWith(dist)) return send(c, 400, { error: 'bad path' });
    let route = false;
    if (!(await stat(file).then((s) => s.isFile(), () => false))) {
      file = join(dist, 'index.html'); // 前端路由：/ 和 /r/123456 都返回首页文件
      route = true;
    }
    const body = await readFile(file).catch(() => null);
    if (!body) return c.text('前端还没有构建：先运行 npm run build', 404);
    // 首页放开屏；房间、题目这些分享链接打开的页面，后台开了「分享链接也放开屏」才放
    if (pathname === '/' || (route && currentSite().splash.share)) return compressed(c, 200, { 'content-type': MIME['.html']!, 'cache-control': 'no-cache' }, homeSplash(body, c.req.header('user-agent') ?? ''));
    // assets 文件名带哈希；rapfi/ 按引擎版本分目录（见 scripts/rapfi-wasm/build.sh），recognize/ 按模型和运行库版本分目录，内容不会变
    const isAsset = file.includes(`${join('dist', 'assets')}`) || file.includes(`${join('dist', 'rapfi')}`) || file.includes(`${join('dist', 'recognize')}`);
    return compressed(c, 200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache' }, body, file);
  });
  return r;
}
