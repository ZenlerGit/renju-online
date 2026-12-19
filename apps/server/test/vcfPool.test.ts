import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { VcfPool, defaultLevel, positionKey } from '../src/vcfPool.ts';
import type { Store } from '../src/db.ts';

const BASE = resolve(import.meta.dirname, '../../../data/vcf/gomoku_quest_solved.json');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function fakeStore(): Store {
  const meta = new Map<string, string>();
  return { getMeta: (k: string) => meta.get(k) ?? null, setMeta: (k: string, v: string) => void meta.set(k, v) } as unknown as Store;
}

describe('残局题库', () => {
  it('默认等级：抓禁比同手数连五高一级，更长的进 6 级', () => {
    expect([3, 5, 7, 9, 11, 13].map((p) => defaultLevel('black_five', p))).toEqual([1, 2, 3, 4, 5, 6]);
    expect([1, 3, 5, 7, 9, 11].map((p) => defaultLevel('white_forbidden', p))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(defaultLevel('white_five', 1)).toBe(0);
  });

  it('旋转、镜像后算同一局面', () => {
    const mir = (c: string) => 'ABCDEFGHIJKLMNO'[14 - 'ABCDEFGHIJKLMNO'.indexOf(c[0]!)]! + c.slice(1);
    const b = ['H8', 'I9', 'J10'];
    const w = ['H9', 'C3'];
    expect(positionKey('black', b, w)).toBe(positionKey('black', b.map(mir), w.map(mir)));
    expect(positionKey('black', b, w)).not.toBe(positionKey('white', b, w));
  });

  it('基础题库默认 75% 进挑战，6 级只进练习；上传的题去重后进练习，重启后还在', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'renju-vcf-'));
    dirs.push(dir);
    const store = fakeStore();
    const pool = new VcfPool(store, dir, BASE);
    const m = pool.stats().manifest as { levels: Record<string, { challenge: number; practice: number }>; challengeCount: number; practiceCount: number };
    expect(m.levels['6']!.challenge).toBe(0);
    expect(m.levels['6']!.practice).toBeGreaterThan(0);
    const c15 = [1, 2, 3, 4, 5].reduce((n, l) => n + m.levels[String(l)]!.challenge, 0);
    const p15 = [1, 2, 3, 4, 5].reduce((n, l) => n + m.levels[String(l)]!.practice, 0);
    expect(Math.abs(c15 / (c15 + p15) - 0.75)).toBeLessThan(0.01);
    const shard = JSON.parse(pool.file('practice-1.json')!) as { line: string[] }[];
    expect(shard[0]!.line.length).toBeGreaterThan(0);

    // 同一批题再传一遍：全部算重复
    const problems = (JSON.parse(readFileSync(BASE, 'utf8')) as { problems: Record<string, unknown>[] }).problems.slice(0, 20);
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
