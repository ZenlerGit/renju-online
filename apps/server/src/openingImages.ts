import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { unzipSync } from 'fflate';

/** 开局指南截图：一个 zip 里 manifest.json（开局:变例 → 文件名）加图片，整包换；网页按 /opening-book/imgs/<文件> 取 */
export const OPENING_IMAGES_MAX = 6 * 1024 * 1024;
const IMAGE = /^[\w-]{1,60}\.(webp|png|jpg|jpeg)$/;
const TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', json: 'application/json; charset=utf-8' };

export class OpeningImages {
  private readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }

  /** 现在有几张图 */
  count(): number {
    const m = this.manifest();
    return m ? Object.keys(m).length : 0;
  }

  private manifest(): Record<string, string> | null {
    try {
      return JSON.parse(readFileSync(join(this.dir, 'manifest.json'), 'utf8')) as Record<string, string>;
    } catch {
      return null;
    }
  }

  /** 网页取的文件：manifest.json 或图片，名字不对、没有就是 null */
  file(name: string): { bytes: Buffer; type: string } | null {
    if (name !== 'manifest.json' && !IMAGE.test(name)) return null;
    const path = join(this.dir, name);
    if (!existsSync(path)) return null;
    return { bytes: readFileSync(path), type: TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()]! };
  }

  /** 整包换掉；zip 里文件夹不管，只看文件名。返回哪里不对，或换好后几张图 */
  async replace(zip: Uint8Array): Promise<{ error: string } | { count: number }> {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(zip);
    } catch {
      return { error: '不是 zip 文件' };
    }
    const flat = new Map<string, Uint8Array>();
    for (const [path, bytes] of Object.entries(files)) {
      const name = basename(path);
      if (!path.endsWith('/') && (name === 'manifest.json' || IMAGE.test(name))) flat.set(name, bytes);
    }
    const raw = flat.get('manifest.json');
    if (!raw) return { error: 'zip 里没有 manifest.json' };
    let manifest: unknown;
    try {
      manifest = JSON.parse(Buffer.from(raw).toString('utf8'));
    } catch {
      return { error: 'manifest.json 不是 JSON' };
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { error: 'manifest.json 格式不对' };
    const missing = Object.values(manifest).filter((f) => typeof f !== 'string' || !flat.has(f));
    if (missing.length) return { error: `manifest.json 里有 ${missing.length} 张图 zip 里没有，比如 ${String(missing[0])}` };
    const next = `${this.dir}.new`;
    const old = `${this.dir}.old`;
    await rm(next, { recursive: true, force: true });
    await mkdir(next, { recursive: true });
    for (const [name, bytes] of flat) await writeFile(join(next, name), bytes);
    await rm(old, { recursive: true, force: true });
    if (existsSync(this.dir)) await rename(this.dir, old);
    await rename(next, this.dir);
    await rm(old, { recursive: true, force: true });
    return { count: this.count() };
  }
}
