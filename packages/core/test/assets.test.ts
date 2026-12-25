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

  it('开屏文件在前、引擎权重按顺序在后；重复的只出一次，服务器上没有的不给', () => {
    const splash = { items: [play('1111111111111111.mp4'), play('1111111111111111.mp4'), play('2222222222222222.png')] };
    const got = appAssets(splash, (path) => (path.includes('2222') || path.endsWith('_white.bin.lz4') ? null : { sha256: A, size: 1 }));
    expect(got.splash).toBe(splash);
    expect(got.files.map((f) => f.path)).toEqual([
      '/api/home/splash/1111111111111111.mp4',
      ...APP_ENGINE_FILES.filter((f) => !f.endsWith('_white.bin.lz4')).map((f) => ENGINE_DIR + f),
    ]);
  });
});
