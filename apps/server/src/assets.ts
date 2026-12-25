import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { appAssets, ENGINE_DIR, parseSums, splashFor, SPLASH_URL, type AppAssets, type SplashConfig } from '@renju/core';

/**
 * App 的资源清单（core 的 assets.ts）：开屏文件按内容算校验值，文件名带内容哈希，算过就记住；
 * 引擎文件的校验值读网站目录里的 SHA256SUMS，打包引擎时生成。
 */
export class AssetManifest {
  private readonly sums = new Map<string, { sha256: string; size: number } | null>();
  private readonly webDist: string;
  private readonly splashDirs: string[];

  constructor(webDist: string, splashDirs: string[]) {
    this.webDist = webDist;
    this.splashDirs = splashDirs;
  }

  async forApp(splash: SplashConfig, now: number): Promise<AppAssets> {
    const list = splashFor('app', splash, now);
    const engine = await this.engine();
    for (const x of list.items) await this.splashFile(x.file);
    return appAssets(list, (path) => (path.startsWith(ENGINE_DIR) ? (engine.get(path) ?? null) : (this.sums.get(path) ?? null)));
  }

  private async splashFile(name: string): Promise<void> {
    const path = `${SPLASH_URL}/${name}`;
    if (this.sums.get(path)) return;
    for (const dir of this.splashDirs) {
      try {
        const b = await readFile(join(dir, name));
        this.sums.set(path, { sha256: createHash('sha256').update(b).digest('hex'), size: b.length });
        return;
      } catch {
        // 不在这个目录，找下一个
      }
    }
    this.sums.set(path, null);
  }

  /** 每次都读：重新打包引擎、部署了新文件不用重启 */
  private async engine(): Promise<Map<string, { sha256: string; size: number }>> {
    const dir = join(this.webDist, ENGINE_DIR);
    const out = new Map<string, { sha256: string; size: number }>();
    let text = '';
    try {
      text = await readFile(join(dir, 'SHA256SUMS'), 'utf8');
    } catch {
      return out;
    }
    for (const [name, sha256] of parseSums(text)) {
      try {
        out.set(ENGINE_DIR + name, { sha256, size: (await stat(join(dir, name))).size });
      } catch {
        // 校验表里有、文件没部署：不给
      }
    }
    return out;
  }
}
