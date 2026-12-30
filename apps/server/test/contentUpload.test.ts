import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { OpeningImages } from '../src/openingImages.ts';
import { VcfPool } from '../src/vcfPool.ts';
import { SanshouPool } from '../src/sanshouPool.ts';
import type { Store } from '../src/db.ts';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'renju-content-'));
  dirs.push(d);
  return d;
};
function fakeStore(): Store {
  const meta = new Map<string, string>();
  return { getMeta: (k: string) => meta.get(k) ?? null, setMeta: (k: string, v: string) => void meta.set(k, v) } as unknown as Store;
}

describe('内容放在数据目录、后台传', () => {
  it('开局指南截图：整包换，manifest 里的图都要在，名字不对的不给', async () => {
    const dir = join(tmp(), 'imgs');
    const imgs = new OpeningImages(dir);
    expect(imgs.count()).toBe(0);
    expect(imgs.file('manifest.json')).toBeNull();
    expect(await imgs.replace(strToU8('不是 zip'))).toEqual({ error: '不是 zip 文件' });
    expect(await imgs.replace(zipSync({ 'a.webp': strToU8('x') }))).toEqual({ error: 'zip 里没有 manifest.json' });
    expect('error' in (await imgs.replace(zipSync({ 'manifest.json': strToU8(JSON.stringify({ 'd1:x': 'a.webp' })) })))).toBe(true);
    const zip = zipSync({ 'imgs/manifest.json': strToU8(JSON.stringify({ 'd1:x': 'a.webp', 'd2:y': 'b.webp' })), 'imgs/a.webp': strToU8('A'), 'imgs/b.webp': strToU8('B') });
    expect(await imgs.replace(zip)).toEqual({ count: 2 });
    expect(imgs.file('a.webp')).toMatchObject({ type: 'image/webp' });
    expect(imgs.file('../db.sqlite')).toBeNull();
    expect(await imgs.replace(zipSync({ 'manifest.json': strToU8(JSON.stringify({ 'd1:x': 'c.webp' })), 'c.webp': strToU8('C') }))).toEqual({ count: 1 });
    expect(imgs.file('a.webp')).toBeNull();
    expect(existsSync(`${dir}.old`) || existsSync(`${dir}.new`)).toBe(false);
  });

  it('残局、VCT 基础题库：没传就是空的，传了马上生效、存在数据目录，坏文件不收', async () => {
    const dir = tmp();
    const vcf = new VcfPool(fakeStore(), dir, join(dir, 'base.json'));
    expect(vcf.stats().buckets).toEqual([]);
    expect(await vcf.replaceBase({ nope: 1 })).toEqual({ error: '文件里没有 problems 列表' });
    const problem = { id: 't1', side: 'black', black: ['H8', 'I8', 'J8'], white: ['H9', 'I9', 'J9'], solution: ['K8', 'G8'] };
    const r = await vcf.replaceBase({ problems: [problem] });
    expect('count' in r ? r.count + r.dropped : 0).toBe(1);
    expect(JSON.parse(readFileSync(join(dir, 'base.json'), 'utf8')).problems).toHaveLength(1);

    const dir2 = tmp();
    const ss = new SanshouPool(fakeStore(), dir2, join(dir2, 'base.json'));
    expect(JSON.parse(ss.file('index.json')!).sets).toEqual([]);
    expect('error' in (await ss.replaceBase({ nope: 1 }))).toBe(true);
  });
});
