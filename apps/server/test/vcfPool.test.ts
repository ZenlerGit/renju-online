import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { positionKey } from '@renju/core';
import { VcfPool, defaultLevel } from '../src/vcfPool.ts';
import type { Store } from '../src/db.ts';

// 内容不在仓库里：读仓库外的内容目录（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content），没有就跳过要用它的测试
const BASE = join(process.env.RENJU_CONTENT ?? resolve(import.meta.dirname, '../../../../renju-content'), 'vcf/gomoku_quest_solved.json');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function fakeStore(): Store {
  const meta = new Map<string, string>();
  return { getMeta: (k: string) => meta.get(k) ?? null, setMeta: (k: string, v: string) => void meta.set(k, v) } as unknown as Store;
}

describe('残局题库', () => {
  it('默认等级：抓禁比同手数连五高一级，1–11 级按手数，其余进最高的 12 级', () => {
    const odd = (from: number) => Array.from({ length: 11 }, (_, i) => from + 2 * i);
    const levels = Array.from({ length: 11 }, (_, i) => i + 1);
    expect(odd(3).map((p) => defaultLevel('black_five', p))).toEqual(levels);
    expect(odd(3).map((p) => defaultLevel('white_five', p))).toEqual(levels);
    expect(odd(1).map((p) => defaultLevel('white_forbidden', p))).toEqual(levels);
    expect(defaultLevel('black_five', 25)).toBe(12);
    expect(defaultLevel('white_five', 1)).toBe(12);
  });

  it('旋转、镜像后算同一局面', () => {
    const mir = (c: string) => 'ABCDEFGHIJKLMNO'[14 - 'ABCDEFGHIJKLMNO'.indexOf(c[0]!)]! + c.slice(1);
    const b = ['H8', 'I9', 'J10'];
    const w = ['H9', 'C3'];
    expect(positionKey('black', b, w)).toBe(positionKey('black', b.map(mir), w.map(mir)));
    expect(positionKey('black', b, w)).not.toBe(positionKey('white', b, w));
  });

  it.skipIf(!existsSync(BASE))('基础题库 1–6 级默认 75% 进挑战，7 级以上只进练习；上传的题去重后进练习，重启后还在', async () => {
    // 每题建库时都要用判题把答案走一遍，全量 4000 多题要好几秒；这里取每 4 题一题（含前 20 题），各手数分组都有
    const all = (JSON.parse(readFileSync(BASE, 'utf8')) as { problems: Record<string, unknown>[] }).problems;
    const dir = mkdtempSync(join(tmpdir(), 'renju-vcf-'));
    dirs.push(dir);
    const sample = join(dir, 'base.json');
    writeFileSync(sample, JSON.stringify({ problems: all.filter((_, i) => i < 20 || i % 4 === 0) }));
    const store = fakeStore();
    const pool = new VcfPool(store, dir, sample);
    const m = pool.stats().manifest as { levels: Record<string, { challenge: number; practice: number }>; challengeCount: number; practiceCount: number };
    expect(Object.keys(m.levels)).toHaveLength(12);
    for (const l of [7, 8, 9, 10, 11, 12]) expect(m.levels[String(l)]!.challenge).toBe(0);
    const c16 = [1, 2, 3, 4, 5, 6].reduce((n, l) => n + m.levels[String(l)]!.challenge, 0);
    const p16 = [1, 2, 3, 4, 5, 6].reduce((n, l) => n + m.levels[String(l)]!.practice, 0);
    expect(Math.abs(c16 / (c16 + p16) - 0.75)).toBeLessThan(0.01);
    const shard = JSON.parse(pool.file('practice-1.json')!) as { line: string[] }[];
    expect(shard[0]!.line.length).toBeGreaterThan(0);

    // 同一批题再传一遍：全部算重复
    const problems = all.slice(0, 20);
    expect(pool.check(problems, 'again').every((r) => r.status !== 'ok')).toBe(true);

    // 换一个空题库：加进去，默认只进练习
    const dir2 = mkdtempSync(join(tmpdir(), 'renju-vcf-'));
    dirs.push(dir2);
    const store2 = fakeStore();
    const pool2 = new VcfPool(store2, dir2, join(dir2, 'none.json'));
    const checked = pool2.check(problems, 'pack');
    const levels: Record<string, number> = {};
    for (const r of checked) if (r.status === 'ok' && 'bucket' in r) levels[r.bucket!] = r.defaultLevel!;
    const res = await pool2.add(problems, 'pack', levels);
    expect(res.added).toBe(checked.filter((r) => r.status === 'ok').length);
    const m2 = pool2.stats().manifest as { challengeCount: number; practiceCount: number };
    expect(m2.challengeCount).toBe(0);
    expect(m2.practiceCount).toBe(res.added);
    const again = new VcfPool(store2, dir2, join(dir2, 'none.json'));
    expect((again.stats().manifest as { practiceCount: number }).practiceCount).toBe(res.added);
  });
});
