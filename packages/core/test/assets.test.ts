import { describe, expect, it } from 'vitest';
import { APP_ENGINE_FILES, appAssets, ENGINE_DIR, parseSums } from '../src/assets.ts';
import type { SplashPlay } from '../src/splash.ts';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const play = (file: string): SplashPlay => ({ file, seconds: 3, skippable: true, fit: 'cover', color: '#1C1B19', startAt: null, endAt: null });

describe('资源清单', () => {
  it('读 sha256sum 的输出，认不出的行跳过', () => {
    expect([...parseSums(`${A}  rapfi.js\n${B} *model210901.bin\n\nbad line\n`)]).toEqual([
      ['rapfi.js', A],
      ['model210901.bin', B],
    ]);
  });

  it('开屏文件在前、引擎权重按顺序在后、语音模型最后且用到才下；重复的只出一次，服务器上没有的不给', () => {
    const splash = { items: [play('1111111111111111.mp4'), play('1111111111111111.mp4'), play('2222222222222222.png')], backExit: false };
    const got = appAssets(splash, ['/tts/zh-a.zip', '/tts/zh-b.zip'], (path) => (path.includes('2222') || path.endsWith('_white.bin.lz4') || path.endsWith('zh-b.zip') ? null : { sha256: A, size: 1 }));
    expect(got.splash).toBe(splash);
    expect(got.files.map((f) => [f.path, !!f.lazy])).toEqual([
      ['/api/home/splash/1111111111111111.mp4', false],
      ...APP_ENGINE_FILES.filter((f) => !f.endsWith('_white.bin.lz4')).map((f) => [ENGINE_DIR + f, false]),
      ['/tts/zh-a.zip', true],
    ]);
  });

  it('下载地址和名字不一样时才写 url', () => {
    const got = appAssets({ items: [], backExit: true }, [], (path) => ({ sha256: A, size: 1, url: path.endsWith('model210901.bin') ? 'https://files.example/x?sig=1' : path }));
    expect(got.files.filter((f) => f.url).map((f) => [f.path, f.url])).toEqual([[`${ENGINE_DIR}model210901.bin`, 'https://files.example/x?sig=1']]);
  });
});
