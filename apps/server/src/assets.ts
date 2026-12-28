import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { appAssets, ASSET_INDEX, ENGINE_DIR, parseAssetIndex, SPEECH_DIR, splashFor, SPLASH_URL, type AppAssets, type SplashConfig } from '@renju/core';

type Sum = { sha256: string; size: number };

/**
 * App 的资源清单（core 的 assets.ts）：开屏文件在服务器上（自带的和后台传的），按内容算校验值，文件名带内容哈希，算过就记住；
 * 引擎文件和语音模型只读网站目录里的文件表 assets.json（scripts/asset-index.mjs 生成），每次都读，换了文件不用重启，文件本身不用在网站目录里。
 * urlBase：引擎文件和语音模型放在别处（私有存储、CDN）时的地址前缀，清单里的下载地址就是它加上文件名；不给就从网站下。
 * 开屏文件不受它管，总是从网站下（后台传的只存在服务器上）。
 */
export class AssetManifest {
  private readonly splashSums = new Map<string, Sum | null>();
  private readonly webDist: string;
  private readonly splashDirs: string[];
  private readonly urlBase: string;

  constructor(webDist: string, splashDirs: string[], urlBase = '') {
    this.webDist = webDist;
    this.splashDirs = splashDirs;
    this.urlBase = urlBase.replace(/\/+$/, '');
  }

  async forApp(splash: SplashConfig, now: number): Promise<AppAssets> {
    const list = splashFor('app', splash, now);
    const [engine, speech] = await Promise.all([this.sums(ENGINE_DIR), this.sums(SPEECH_DIR)]);
    for (const x of list.items) await this.splashFile(x.file);
    const speechZips = [...speech.keys()].filter((p) => p.endsWith('.zip'));
    return appAssets(list, speechZips, (path) => {
      const got = engine.get(path) ?? speech.get(path);
      if (got) return this.urlBase ? { ...got, url: this.urlBase + path } : got;
      return this.splashSums.get(path) ?? null;
    });
  }

  private async splashFile(name: string): Promise<void> {
    const path = `${SPLASH_URL}/${name}`;
    if (this.splashSums.get(path)) return;
    for (const dir of this.splashDirs) {
      try {
        const b = await readFile(join(dir, name));
        this.splashSums.set(path, { sha256: createHash('sha256').update(b).digest('hex'), size: b.length });
        return;
      } catch {
        // 不在这个目录，找下一个
      }
    }
    this.splashSums.set(path, null);
  }

  /** 网站目录 dir（比如 /rapfi/250615/）的文件表：地址 → 校验值和大小；没有文件表就是空的 */
  private async sums(dir: string): Promise<Map<string, Sum>> {
    let text = '';
    try {
      text = await readFile(join(this.webDist, dir, ASSET_INDEX), 'utf8');
    } catch {
      return new Map();
    }
    return new Map([...parseAssetIndex(text)].map(([name, sum]) => [dir + name, sum]));
  }
}
