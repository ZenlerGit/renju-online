import { expect, it } from 'vitest';
import { normalizeSplash, splashForApp, splashKind } from '../src/index.ts';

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

it('补齐设置，认不出的和重复的丢掉', () => {
  expect(normalizeSplash(undefined)).toEqual({ items: [] });
  const c = normalizeSplash({ items: [{ id: 'a', file: F, seconds: 99, color: 'red' }, { id: 'a', file: F }, { id: 'b', file: '../x.png' }, null] });
  expect(c.items).toEqual([{ id: 'a', name: '', enabled: false, file: F, seconds: 10, skippable: true, fit: 'cover', color: '#1C1B19', startAt: null, endAt: null }]);
});

it('给 App 的：没上架和已下架的不给，还没到时间的提前给，顺序不变', () => {
  const it_ = (id: string, x: object) => ({ id, file: F, enabled: true, ...x });
  const c = normalizeSplash({ items: [it_('soon', { startAt: 200, seconds: 1 }), it_('off', { enabled: false }), it_('gone', { endAt: 100 }), it_('on', { seconds: 2 })] });
  expect(splashForApp(c, 100).items.map((x) => x.seconds)).toEqual([1, 2]);
  expect(splashForApp(c, 100).items[0]).not.toHaveProperty('name');
});
