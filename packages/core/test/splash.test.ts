import { expect, it } from 'vitest';
import { SPLASH_BUILTIN, SPLASH_FILE, normalizeSplash, splashFor, splashKind, splashNow } from '../src/index.ts';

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

it('没存过放自带的 3D 落子（软木琴），App 和网页都开；后台删光了就是空的', () => {
  expect(normalizeSplash(undefined).items).toMatchObject([{ file: SPLASH_BUILTIN[0].file, app: true, web: true }]);
  expect(normalizeSplash({ items: [] })).toEqual({ items: [] });
});

it('补齐设置，认不出的和重复的丢掉', () => {
  const c = normalizeSplash({ items: [{ id: 'a', file: F, seconds: 99, color: 'red' }, { id: 'a', file: F }, { id: 'b', file: '../x.png' }, null] });
  expect(c.items).toEqual([{ id: 'a', name: '', app: false, web: false, file: F, seconds: 10, skippable: true, fit: 'cover', color: '#1C1B19', startAt: null, endAt: null }]);
});

it('App 和网页各拿自己开着的：没上架和已下架的不给，还没到时间的提前给，顺序不变', () => {
  const it_ = (id: string, x: object) => ({ id, file: F, app: true, ...x });
  const c = normalizeSplash({ items: [it_('soon', { startAt: 200, seconds: 1 }), it_('off', { app: false, web: true, seconds: 3 }), it_('gone', { endAt: 100 }), it_('on', { seconds: 2 })] });
  expect(splashFor('app', c, 100).items.map((x) => x.seconds)).toEqual([1, 2]);
  expect(splashFor('app', c, 100).items[0]).not.toHaveProperty('name');
  expect(splashFor('web', c, 100).items.map((x) => x.seconds)).toEqual([3]);
  expect(splashNow(splashFor('app', c, 100).items, 100)?.seconds).toBe(2);
  expect(splashNow(splashFor('app', c, 100).items, 200)?.seconds).toBe(1);
});

it('网页拿到的自带动画是没声音的那份；Lottie 网页放不了，开不了', () => {
  const on = { app: true, web: true };
  const c = normalizeSplash({ items: [...SPLASH_BUILTIN.map((x, i) => ({ id: `b${i}`, file: x.file, ...on })), { id: 'l', file: '0123456789abcdef.lottie', ...on }] });
  expect(splashFor('app', c, 0).items).toHaveLength(4);
  const web = new Set(splashFor('web', c, 0).items.map((x) => x.file));
  expect(web.size).toBe(1);
  expect([...web][0]).toMatch(SPLASH_FILE);
  expect(SPLASH_BUILTIN.map((x) => x.file)).not.toContain([...web][0]);
});
