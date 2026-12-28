import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { APP_ENGINE_FILES, DEFAULT_SITE_CONFIG, ENGINE_DIR, type SplashConfig } from '@renju/core';
import { AssetManifest } from '../src/assets.ts';

const root = mkdtempSync(join(tmpdir(), 'renju-assets-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** 网站目录：dir 下放这些文件，SHA256SUMS 列上 listed 里的 */
function site(dir: string, files: Record<string, string>, listed = Object.keys(files)) {
  const d = join(root, 'dist', dir);
  mkdirSync(d, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(d, name), text);
  writeFileSync(join(d, 'SHA256SUMS'), listed.map((n) => `${sha(Buffer.from(files[n] ?? 'x'))}  ${n}`).join('\n'));
}

describe('App 的资源清单', () => {
  const splashFile = Buffer.from('splash-bytes');
  const name = `${sha(splashFile).slice(0, 16)}.png`;
  mkdirSync(join(root, 'splash'));
  writeFileSync(join(root, 'splash', name), splashFile);
  // 白方权重列在校验表里但没部署；多线程网页版引擎不给 App
  site(ENGINE_DIR, { ...Object.fromEntries(APP_ENGINE_FILES.filter((n) => !n.endsWith('_white.bin.lz4')).map((n) => [n, n])), 'rapfi-multi.wasm': 'w' }, [...APP_ENGINE_FILES, 'rapfi-multi.wasm']);
  site('/tts/', { 'zh-a.zip': 'zip', 'notes.txt': 't' });
  const splash: SplashConfig = { ...DEFAULT_SITE_CONFIG.splash, items: [{ ...DEFAULT_SITE_CONFIG.splash.items[0]!, id: 'x', file: name, app: true }], backExit: false };

  it('开屏、部署了的权重、语音模型（用到才下）；校验值和大小是真文件的', async () => {
    const m = await new AssetManifest(join(root, 'dist'), [join(root, 'nope'), join(root, 'splash')]).forApp(splash, Date.now());
    expect(m.splash.backExit).toBe(false);
    expect(m.files).toEqual([
      { path: `/api/home/splash/${name}`, sha256: sha(splashFile), size: splashFile.length },
      ...APP_ENGINE_FILES.filter((n) => !n.endsWith('_white.bin.lz4')).map((n) => ({ path: ENGINE_DIR + n, sha256: sha(Buffer.from(n)), size: n.length })),
      { path: '/tts/zh-a.zip', sha256: sha(Buffer.from('zip')), size: 3, lazy: true },
    ]);
  });

  it('文件放在别处时，每个文件带上那里的下载地址', async () => {
    const m = await new AssetManifest(join(root, 'dist'), [join(root, 'splash')], 'https://files.example/app/').forApp(splash, Date.now());
    expect(m.files.map((f) => f.url)).toEqual(m.files.map((f) => `https://files.example/app${f.path}`));
  });
});
