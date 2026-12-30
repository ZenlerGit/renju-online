import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { VcfPool } from '../src/vcfPool.ts';
import { hardProblem } from '../src/vcfExam.ts';
import type { Store } from '../src/db.ts';

const P = JSON.parse(
  '[{"id":"h-black","side":"black","black":["G12","F11","J11","H10","I10","K10","F9","J9","K9","H8","L8","J7"],"white":["H12","I12","E10","G10","L10","G9","H9","I9","I8","J8","K8","K7"],"line":["H11","F13","I11","G11","K11","L11","K13","K12","J12","L14","J13","J10","J15","J14","H13","I14","I13"]},{"id":"h-ban","side":"white","black":["I12","E11","G11","J10","G9","H8","I8","K8","C7","D7","J7","E6","I6"],"white":["E12","I11","F10","H10","H9","J9","K9","D8","G8","F7","I7","I5"],"line":["I10","J11","G10","E10","F11","D13","F9","F8","F13","F12","H11","G12","H12","H13","I9"]},{"id":"n-long","side":"black","black":["I14","H13","J13","I12","K12","L12","I11","L11","I10","J10","G9","K9","L9","H8","J8"],"white":["H15","I13","H12","G11","H11","J11","K10","L10","M10","H9","I9","F8","K8","L8","I7"],"line":["J12","M12","K13","H10","L14","M15","L13","L15","M13","N13","K11","N14","K14","K15","J14"]},{"id":"n-short","side":"black","black":["H10","I10","K10","F9","G9","L9","H8","J8","K8","F7","J7","I6","L6","F5","I5","H3","J3","K3"],"white":["G10","M10","H9","I9","J9","F8","I8","I7","K7","G6","K6","H5","J5","K5","I4","J4","L4","I3"],"line":["L10","J10","L8","L7","M8","N8","J11"]}]',
) as { id: string; side: 'black' | 'white'; black: string[]; white: string[]; line: string[] }[];
const [black, ban, notHard, short] = P as [(typeof P)[0], (typeof P)[0], (typeof P)[0], (typeof P)[0]];
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function open(base: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), 'renju-hard-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'base.json'), JSON.stringify({ problems: base }));
  const meta = new Map<string, string>();
  const store = { getMeta: (k: string) => meta.get(k) ?? null, setMeta: (k: string, v: string) => void meta.set(k, v) } as unknown as Store;
  return () => new VcfPool(store, dir, join(dir, 'base.json'));
}
const ids = (pool: VcfPool, file: string) => (JSON.parse(pool.file(file)!) as { id: string }[]).map((x) => x.id);
const normal = (pool: VcfPool) => Array.from({ length: 12 }, (_, i) => [...ids(pool, `practice-${i + 1}.json`), ...ids(pool, `challenge-${i + 1}.json`)]).flat().sort();

describe('困难模式题库', () => {
  it('题号清单和每级练习分片一样、顺序一样', () => {
    const pool = open([black, short])();
    const { levels, hard } = JSON.parse(pool.file('ids.json')!) as { levels: Record<string, string[]>; hard: string[] };
    expect(hard).toEqual([]);
    for (let l = 1; l <= 12; l++) expect(levels[l]).toEqual(ids(pool, `practice-${l}.json`));
  });

  it('够难的收，不够难、太短、变化太多的不收并说明原因', async () => {
    expect(await hardProblem(black)).toBeNull();
    expect(await hardProblem(ban)).toBeNull();
    expect(await hardProblem(notHard)).toMatch(/深错路|再冲|乱冲|赢点|最短/);
    expect(await hardProblem(short)).toContain('只收 15～29 手');
    expect(await hardProblem(black, 5)).toContain('测不完');
  });

  it('普通题库里已有的移过去，不进等级和挑战，改等级和重匹配都不动它，重启后还在', async () => {
    const reopen = open([black, short]);
    const pool = reopen();
    expect(normal(pool)).toEqual(['h-black', 'n-short']);
    expect((await pool.checkHard(P, 'f')).map((x) => x.status)).toEqual(['ok', 'ok', 'bad', 'bad']);
    expect(await pool.addHard(P, 'f')).toEqual({ added: 1, moved: 1, skipped: 2 });
    expect((await pool.checkHard([black], 'f'))[0]!.status).toBe('dup');
    expect(pool.check([ban], 'f')[0]!.status).toBe('dup');
    pool.apply({}, true, undefined, undefined, true);
    await pool.removeUploads({});
    for (const p of [pool, reopen()]) {
      expect(ids(p, 'hard.json')).toEqual(['h-black', 'h-ban']);
      expect(JSON.parse(p.file('ids.json')!).hard).toEqual(['h-black', 'h-ban']);
      expect(normal(p)).toEqual(['n-short']);
    }
    await pool.clearHard();
    expect(ids(pool, 'hard.json')).toEqual([]);
    expect(normal(pool)).toEqual(['h-black', 'n-short']);
  });

  it('分片里只有谁先走，不带手数、题型、来源和提示', async () => {
    const pool = open([])();
    await pool.addHard([ban], '陷阱 15 手');
    expect(Object.keys(JSON.parse(pool.file('hard.json')!)[0])).toEqual(['id', 'side', 'black', 'white', 'line']);
  });
});
