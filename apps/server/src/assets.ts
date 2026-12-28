import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { appAssets, ENGINE_DIR, parseSums, SPEECH_DIR, splashFor, SPLASH_URL, type AppAssets, type SplashConfig } from '@renju/core';

type Sum = { sha256: string; size: number };

/**
 * App 的资源清单（core 的 assets.ts）：开屏文件按内容算校验值，文件名带内容哈希，算过就记住；
 * 引擎文件和语音模型的校验值读网站目录里的 SHA256SUMS（打包时生成），每次都读，换了文件不用重启。
 * urlBase：文件放在别处（私有存储、CDN）时的地址前缀，清单里的下载地址就是它加上文件名；不给就从网站下。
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
      const got = engine.get(path) ?? speech.get(path) ?? this.splashSums.get(path) ?? null;
      return got && (this.urlBase ? { ...got, url: this.urlBase + path } : got);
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

  /** 网站目录 dir（比如 /rapfi/250615/）里 SHA256SUMS 列着、也部署了的文件：地址 → 校验值和大小 */
  private async sums(dir: string): Promise<Map<string, Sum>> {
    const local = join(this.webDist, dir);
    const out = new Map<string, Sum>();
    let text = '';
    try {
      text = await readFile(join(local, 'SHA256SUMS'), 'utf8');
    } catch {
      return out;
    }
    for (const [name, sha256] of parseSums(text)) {
      try {
        out.set(dir + name, { sha256, size: (await stat(join(local, name))).size });
      } catch {
        // 校验表里有、文件没部署：不给
      }
    }
    return out;
  }
}
