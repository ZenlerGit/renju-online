import { afterEach, describe, expect, it } from 'vitest';
import { canSaveToAlbum, saveToAlbum } from '../src/appShare.ts';

const win = globalThis as Record<string, unknown>;

class Reader {
  result = '';
  onload = () => {};
  readAsDataURL(b: Blob) {
    void b.arrayBuffer().then((x) => {
      this.result = `data:${b.type};base64,${Buffer.from(x).toString('base64')}`;
      this.onload();
    });
  }
}

afterEach(() => {
  for (const k of ['RenjuShare', '__renjuSave', 'FileReader']) delete win[k];
});

describe('App 存图片到相册', () => {
  it('浏览器和没有这个接口的旧 App 不能存', () => {
    expect(canSaveToAlbum()).toBe(false);
    win.RenjuShare = { share: () => true, shareImage: () => true };
    expect(canSaveToAlbum()).toBe(false);
  });

  it('动图原样交给 App，结果照 App 说的', async () => {
    win.FileReader = Reader;
    const calls: unknown[][] = [];
    win.RenjuShare = {
      saveImage: (id: number, ...rest: string[]) => {
        calls.push(rest);
        setTimeout(() => (win.__renjuSave as (id: number, r: string) => void)(id, calls.length === 1 ? 'denied' : 'saved'));
      },
    };
    const image = new Blob(['GIF89a'], { type: 'image/gif' });
    expect(await saveToAlbum(image, '五子棋')).toBe('denied');
    expect(await saveToAlbum(image, '五子棋')).toBe('saved');
    expect(calls[0]).toEqual([Buffer.from('GIF89a').toString('base64'), 'image/gif', '五子棋']);
  });
});
