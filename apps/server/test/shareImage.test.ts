import { describe, expect, it } from 'vitest';
import { shareImageRoutes } from '../src/routes/shareImage.ts';

const gif = (size = 100) => Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(size)]);
const post = (app: ReturnType<typeof shareImageRoutes>, body: Buffer) =>
  app.request('/api/games/share-image', { method: 'POST', headers: { 'x-forwarded-for': '1.1.1.1' }, body: body as BodyInit });
const urlOf = async (res: Response) => ((await res.json()) as { url: string }).url;

describe('分享图临时放一下', () => {
  it('放上去能原样取回，十分钟后没了', async () => {
    let at = 0;
    const app = shareImageRoutes(() => at);
    const url = await urlOf(await post(app, gif()));
    const got = await app.request(url);
    expect(got.headers.get('content-type')).toBe('image/gif');
    expect(Buffer.from(await got.arrayBuffer())).toEqual(gif());
    at = 10 * 60_000;
    expect((await app.request(url)).status).toBe(404);
  });

  it('不是图片、太大的不收', async () => {
    const app = shareImageRoutes();
    expect((await post(app, Buffer.from('<script>alert(1)</script>'))).status).toBe(400);
    await expect(async () => {
      const res = await post(app, gif(700 * 1024));
      if (res.status !== 200) throw new Error(String(res.status));
    }).rejects.toThrow();
  });

  it('放满了先丢最早的', async () => {
    const app = shareImageRoutes();
    const urls: string[] = [];
    for (let i = 0; i < 60; i++) urls.push(await urlOf(await post(app, gif(599 * 1024))));
    expect((await app.request(urls[0]!)).status).toBe(404);
    expect((await app.request(urls[59]!)).status).toBe(200);
  });
});
