import { expect, it } from 'vitest';
import { BUILTIN_WEB, SPLASH_BUILTIN, normalizeSplash, splashFor, splashKind, splashNow } from '../src/index.ts';

const F = '0123456789abcdef.gif';
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const lottie = (o: object) => new TextEncoder().encode(JSON.stringify({ v: '5', w: 100, h: 200, op: 60, layers: [], ...o }));

it('按内容认类型，App 放不了的说明原因', () => {
  const ext = (b: Uint8Array) => (splashKind(b) as { ext?: string }).ext;
  expect([ext(bytes('\x89PNG\r\n\x1a\n')), ext(bytes('\xff\xd8\xff\xe0')), ext(bytes('RIFF0000WEBPVP8 ')), ext(bytes('GIF89a')), ext(bytes('\0\0\0\x20ftypisom')), ext(bytes('PK\x03\x04')), ext(lottie({}))]).toEqual(['png', 'jpg', 'webp', 'gif', 'mp4', 'lottie', 'json']);
  expect(ext(lottie({ assets: [{ p: 'data:image/png;base64,AA', e: 1 }] }))).toBe('json');
  expect(splashKind(lottie({ assets: [{ p: 'img_0.png', e: 0 }] }))).toHaveProperty('error');
  expect(splashKind(bytes('\0\0\0\x14ftypqt  '))).toHaveProperty('error');
  expect(splashKind(bytes('<html>'))).toHaveProperty('error');
  expect(splashKind(bytes('{}'))).toHaveProperty('error');
  expect(splashKind(new Uint8Array())).toHaveProperty('error');
});

it('没存过放自带的 3D 落子（软木琴），只开 App；后台删光了就是空的；分享链接默认不放，App 按返回退出后默认放', () => {
  expect(normalizeSplash(undefined).items).toMatchObject([{ file: SPLASH_BUILTIN[0].file, app: true, web: false }]);
  expect(normalizeSplash({ items: [] })).toEqual({ items: [], share: false, backExit: true });
  expect(normalizeSplash({ items: [], backExit: false }).backExit).toBe(false);
  expect(normalizeSplash({ items: [], share: true }).share).toBe(true);
  expect(normalizeSplash(undefined).share).toBe(false);
});

it('补齐设置，认不出的和重复的丢掉', () => {
  const c = normalizeSplash({ items: [{ id: 'a', file: F, seconds: 99, color: 'red' }, { id: 'a', file: F }, { id: 'b', file: '../x.png' }, null] });
  expect(c.items).toEqual([{ id: 'a', name: '', app: false, web: false, anim: null, file: F, seconds: 10, skippable: true, fit: 'cover', color: '#1C1B19', startAt: null, endAt: null }]);
});

it('App 和网页各拿自己开着的：没上架和已下架的不给，还没到时间的提前给，顺序不变', () => {
  const it_ = (id: string, x: object) => ({ id, file: F, app: true, ...x });
  const c = normalizeSplash({ items: [it_('soon', { startAt: 200, seconds: 1 }), it_('off', { app: false, web: true, seconds: 3 }), it_('gone', { endAt: 100 }), it_('on', { seconds: 2 })] });
  expect(splashFor('app', c, 100).items.map((x) => x.seconds)).toEqual([1, 2]);
  expect(splashFor('app', c, 100).items[0]).not.toHaveProperty('name');
  expect(splashFor('app', c, 100).backExit).toBe(true);
  expect(splashFor('web', c, 100)).not.toHaveProperty('backExit');
  expect(splashFor('web', c, 100).items.map((x) => x.seconds)).toEqual([3]);
  expect(splashNow(splashFor('app', c, 100).items, 100)?.seconds).toBe(2);
  expect(splashNow(splashFor('app', c, 100).items, 200)?.seconds).toBe(1);
});

it('网页只放图片和动图：视频换成转好的动图、放一遍就结束；没转出动图的视频和 Lottie 开不了', () => {
  const on = { app: true, web: true, seconds: 10 };
  const anim = { file: '1111111111111111.webp', ms: 2500 };
  const c = normalizeSplash({
    items: [
      ...SPLASH_BUILTIN.map((x, i) => ({ id: `b${i}`, file: x.file, ...on })),
      { id: 'v', file: '2222222222222222.mp4', anim, ...on },
      { id: 'n', file: '3333333333333333.mp4', ...on },
      { id: 'bad', file: '4444444444444444.mp4', anim: { file: '../x.webp', ms: 1 }, ...on },
      { id: 'l', file: '0123456789abcdef.lottie', ...on },
      { id: 'g', file: F, ...on },
    ],
  });
  expect(c.items.map((x) => x.web)).toEqual([true, true, true, true, false, false, false, true]);
  expect(splashFor('app', c, 0).items).toHaveLength(8);
  expect(splashFor('app', c, 0).items[3]).toMatchObject({ file: '2222222222222222.mp4', seconds: 10 });
  expect(splashFor('web', c, 0).items.map((x) => [x.file, x.seconds])).toEqual([
    ...SPLASH_BUILTIN.map(() => [BUILTIN_WEB.file, BUILTIN_WEB.ms / 1000]),
    [anim.file, 2.5],
    [F, 10],
  ]);
});
