import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { APP_ENGINE_FILES, ASSET_INDEX, DEFAULT_SITE_CONFIG, ENGINE_DIR, parseAssetIndex, type SplashConfig } from '@renju/core';
import { AssetManifest } from '../src/assets.ts';

const repo = resolve(import.meta.dirname, '../../..');
const root = mkdtempSync(join(tmpdir(), 'renju-assets-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** 网站目录：dir 下放这些文件和 SHA256SUMS，用 scripts/asset-index.mjs 生成文件表，再删掉 gone 里的文件（挪到私有存储了） */
function site(dir: string, files: Record<string, string>, gone: string[] = []) {
  const d = join(root, 'dist', dir);
  mkdirSync(d, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(d, name), text);
  writeFileSync(join(d, 'SHA256SUMS'), Object.entries(files).map(([n, t]) => `${sha(Buffer.from(t))}  ${n}`).join('\n'));
  execFileSync(process.execPath, [join(repo, 'scripts/asset-index.mjs'), d]);
  for (const n of gone) rmSync(join(d, n));
}

describe('App 的资源清单', () => {
  const splashFile = Buffer.from('splash-bytes');
  const name = `${sha(splashFile).slice(0, 16)}.png`;
  mkdirSync(join(root, 'splash'));
  writeFileSync(join(root, 'splash', name), splashFile);
  // 白方权重不在文件表里；网页版引擎在表里但不给 App；黑方权重挪走了，表里还有就照样给
  const engine = APP_ENGINE_FILES.filter((n) => !n.endsWith('_white.bin.lz4'));
  site(ENGINE_DIR, { ...Object.fromEntries(engine.map((n) => [n, n])), 'rapfi-multi.wasm': 'w' }, ['mix9svqrenju_bs15_black.bin.lz4']);
  site('/tts/', { 'zh-a.zip': 'zip', 'notes.txt': 't' });
  const splash: SplashConfig = { ...DEFAULT_SITE_CONFIG.splash, items: [{ ...DEFAULT_SITE_CONFIG.splash.items[0]!, id: 'x', file: name, app: true }], backExit: false };

  it('开屏、文件表里的权重和语音模型（用到才下）；校验值和大小不用读文件本身', async () => {
    const m = await new AssetManifest(join(root, 'dist'), [join(root, 'nope'), join(root, 'splash')]).forApp(splash, Date.now());
    expect(m.splash.backExit).toBe(false);
    expect(m.files).toEqual([
      { path: `/api/home/splash/${name}`, sha256: sha(splashFile), size: splashFile.length },
      ...engine.map((n) => ({ path: ENGINE_DIR + n, sha256: sha(Buffer.from(n)), size: n.length })),
      { path: '/tts/zh-a.zip', sha256: sha(Buffer.from('zip')), size: 3, lazy: true },
    ]);
  });

  it('设了私有存储前缀：引擎和语音模型带那里的地址，开屏（在服务器上）照旧从网站下', async () => {
    const m = await new AssetManifest(join(root, 'dist'), [join(root, 'splash')], 'https://files.example/app/').forApp(splash, Date.now());
    expect(m.files.map((f) => f.url)).toEqual(m.files.map((f) => (f.path.startsWith('/api/home/splash/') ? undefined : `https://files.example/app${f.path}`)));
  });

  it('网站自带的引擎目录有文件表，和 SHA256SUMS、文件对得上', () => {
    const dir = join(repo, 'apps/web/public', ENGINE_DIR);
    const index = parseAssetIndex(readFileSync(join(dir, ASSET_INDEX), 'utf8'));
    for (const n of APP_ENGINE_FILES) {
      const b = readFileSync(join(dir, n));
      expect(index.get(n)).toEqual({ sha256: sha(b), size: b.length });
    }
  });
});
