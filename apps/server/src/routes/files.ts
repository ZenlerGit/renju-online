import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { ASSETS_URL, SPLASH_FILE, SPLASH_KINDS, SPLASH_URL, splashExt, splashFor } from '@renju/core';
import type { Store } from '../db.ts';
import { compressed, router, send, type Ctx } from '../http.ts';
import { openingBookFile } from '../openingBook.ts';
import type { SanshouPool } from '../sanshouPool.ts';
import type { OpeningImages } from '../openingImages.ts';
import { currentSite } from '../site.ts';
import type { VcfPool } from '../vcfPool.ts';
import type { AssetManifest } from '../assets.ts';

/** 头像、首页资讯和配图、开屏、语音、题库文件、开局库 */

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const VOICE_MIME: Record<string, string> = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };
const AVATAR_MIME: Record<string, string> = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const FOREVER = 'public, max-age=31536000, immutable';

/** 请求头 Range 里的一段（只认一段），返回首尾字节位置；没给返回 null，超出文件返回 'bad' */
function byteRange(header: string | undefined, size: number): [number, number] | null | 'bad' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  const [start, end] = m[1] ? [Number(m[1]), m[2] ? Math.min(Number(m[2]), size - 1) : size - 1] : [Math.max(0, size - Number(m[2])), size - 1];
  return start > end || start >= size ? 'bad' : [start, end];
}

export interface FileDirs {
  avatarDir: string;
  homeImageDir: string;
  voiceDir: string;
  /** 自带的开屏动画，跟着仓库走 */
  builtinSplashDir: string;
  /** 后台上传的开屏文件 */
  splashDir: string;
}

export function fileRoutes({ store, vcf, sanshou, openingImages, assets, dirs }: { store: Store; vcf: VcfPool; sanshou: SanshouPool; openingImages: OpeningImages; assets: AssetManifest; dirs: FileDirs }) {
  const r = router();

  /** 数据目录里的一个文件，一年不变（文件名带内容哈希） */
  const fixedFile = async (dir: string, name: string, type: string) => {
    const bytes = await readFile(join(dir, name)).catch(() => null);
    if (!bytes) return null;
    return new Response(bytes, { headers: { 'content-type': type, 'content-length': String(bytes.length), 'cache-control': FOREVER, 'x-content-type-options': 'nosniff' } });
  };

  r.get('/avatars/:name{[0-9a-f]{16}\\.(?:webp|jpg|png)}', async (c) => {
    const name = c.req.param('name');
    return (await fixedFile(dirs.avatarDir, name, AVATAR_MIME[extname(name)]!)) ?? send(c, 404, { error: 'not-found' });
  });

  // 首页资讯：已发布的，按后台顺序；列表不带正文
  r.get('/api/news', (c) => {
    const limit = Math.min(50, Math.max(1, Number(c.req.query('limit')) || 20));
    const offset = Math.max(0, Number(c.req.query('offset')) || 0);
    const category = c.req.query('category');
    return send(c, 200, { items: store.news.listPublished({ now: Date.now(), limit, offset, category: category && /^[\w-]{1,40}$/.test(category) ? category : undefined }) });
  });
  r.get('/api/news/:id{n-[0-9a-f]{12}}', (c) => {
    const item = store.news.getPublished(c.req.param('id'), Date.now());
    return item ? send(c, 200, { item }) : send(c, 404, { error: 'not-found' });
  });
  r.get('/api/home/image/:name{[0-9a-f]{16}\\.(?:png|jpg|webp)}', async (c) => {
    const name = c.req.param('name');
    return (await fixedFile(dirs.homeImageDir, name, IMAGE_MIME[extname(name)]!)) ?? send(c, 404, { error: 'not-found' });
  });

  // App 每次打开拉一次资源清单（开屏列表和要备好的文件），见 docs/规划-资源管理.md
  r.get(ASSETS_URL, async (c) => send(c, 200, await assets.forApp(currentSite().splash, Date.now())));
  // 装着还没有资源管理的旧版 App 拉这个；文件名带内容哈希，一台手机一个文件只下一次。网页的写在首页里（homeSplash）
  r.get(SPLASH_URL, (c) => send(c, 200, splashFor('app', currentSite().splash, Date.now())));
  r.get(`${SPLASH_URL}/:file`, async (c) => {
    const file = c.req.param('file');
    if (!SPLASH_FILE.test(file)) return send(c, 404, { error: 'not-found' });
    const bytes = await readFile(join(dirs.builtinSplashDir, file)).catch(() => readFile(join(dirs.splashDir, file))).catch(() => null);
    if (!bytes) return send(c, 404, { error: 'not-found' });
    const head = { 'content-type': SPLASH_KINDS[splashExt(file)].mime, 'accept-ranges': 'bytes', 'cache-control': FOREVER, 'x-content-type-options': 'nosniff' };
    // 视频要能按段取：iPhone（含微信）不给段就不放
    const part = byteRange(c.req.header('range'), bytes.length);
    if (part === 'bad') return new Response(null, { status: 416, headers: { ...head, 'content-range': `bytes */${bytes.length}` } });
    if (part) return new Response(bytes.subarray(part[0], part[1] + 1), { status: 206, headers: { ...head, 'content-range': `bytes ${part[0]}-${part[1]}/${bytes.length}`, 'content-length': String(part[1] - part[0] + 1) } });
    return new Response(bytes, { headers: { ...head, 'content-length': String(bytes.length) } });
  });

  r.get('/api/rooms/voice/:name{[0-9a-f]{16}\\.(?:mp3|ogg|wav|m4a)}', async (c) => {
    const name = c.req.param('name');
    return (await fixedFile(dirs.voiceDir, name, VOICE_MIME[extname(name)]!)) ?? send(c, 404, { error: 'not-found' });
  });

  const poolFile = (c: Ctx, body: string | Buffer | null) =>
    body === null ? send(c, 404, { error: 'not-found' }) : compressed(c, 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }, body, c.req.path);
  r.get('/vcf/:file{(?:(?:challenge|practice)-[1-9][0-9]?|hard|ids|manifest)\\.json}', (c) => poolFile(c, vcf.file(c.req.param('file'))));
  r.get('/sanshou/:file{(?:index|ids|set-[0-9a-f]{8})\\.json}', (c) => poolFile(c, sanshou.file(c.req.param('file'))));

  r.get('/opening-book/imgs/:file', (c) => {
    const got = openingImages.file(c.req.param('file'));
    if (!got) return send(c, 404, { error: 'not-found' });
    return new Response(new Uint8Array(got.bytes), { headers: { 'content-type': got.type, 'cache-control': got.type.startsWith('image/') ? 'public, max-age=86400' : 'no-cache' } });
  });
  r.get('/api/opening-book', (c) => {
    const book = openingBookFile();
    if (!book) return send(c, 404, { error: '没有开局库' });
    const headers = { etag: book.etag, 'cache-control': 'no-cache' };
    if (c.req.header('if-none-match') === book.etag) return new Response(null, { status: 304, headers });
    return compressed(c, 200, { 'content-type': 'application/json; charset=utf-8', ...headers }, book.body, 'opening-book');
  });

  return r;
}
