import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import type { RecognizeReportInput } from '@renju/core';
import type { AccountService } from '../src/account/routes.ts';
import { migrate } from '../src/migrations/index.ts';
import { RecognizeReports, RecognizeStore, REPORTS_PER_DAY } from '../src/recognizeReports.ts';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function fresh() {
  const db = new DatabaseSync(':memory:');
  await migrate(db);
  const dir = mkdtempSync(join(tmpdir(), 'renju-rec-'));
  dirs.push(dir);
  const store = new RecognizeStore(db);
  const account = { authUserId: () => null } as unknown as AccountService;
  return { store, svc: new RecognizeReports(store, dir, account) };
}

/** 一张假的 png：文件头对，后面每张不一样 */
const png = (i: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`img-${i}`)]);

const input = (over: Partial<RecognizeReportInput> = {}): RecognizeReportInput => ({
  userId: 'player-0001',
  reason: 'count',
  read: { stones: [{ x: 7, y: 7, stone: 'black', n: null }], grid: { originX: 10, originY: 10, spacingX: 20, spacingY: 20 }, canvas: { width: 300, height: 300 }, gridFallback: false, confidence: 0.8, numbered: false },
  edited: null,
  meta: { model: 'models-1', version: 'v1.0.1', commit: 'abc', page: '/practice', screen: '375x812' },
  ...over,
});

function post(svc: RecognizeReports, data: unknown, image: Blob | null, ip = '1.2.3.4') {
  const form = new FormData();
  if (image) form.set('image', image, 'a.png');
  form.set('data', JSON.stringify(data));
  return svc.routes().fetch(new Request('http://x/api/recognize/report', { method: 'POST', body: form, headers: { 'x-forwarded-for': ip } }), { incoming: { socket: {} } } as never);
}

describe('识谱上报', () => {
  it('收图和识别结果；同一张图只收一次；不是图片的不收', async () => {
    const { store, svc } = await fresh();
    expect((await post(svc, input(), new Blob([png(1)]))).status).toBe(200);
    expect((await post(svc, input({ reason: 'order' }), new Blob([png(1)]))).status).toBe(200);
    expect((await post(svc, input(), new Blob([Buffer.from('not an image')]))).status).toBe(400);
    expect((await post(svc, { ...input(), reason: 'nope' }, new Blob([png(2)]))).status).toBe(400);
    const rows = store.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: 'count', userId: 'player-0001', status: 'new', label: null, meta: { model: 'models-1' } });
    expect(rows[0]!.image).toMatch(/^[0-9a-f]{32}\.png$/);
    expect(await svc.image(rows[0]!.image)).toEqual(png(1));
    expect(await svc.image('../renju.db')).toBeNull();
  });

  it('每人每天有上限', async () => {
    const { svc } = await fresh();
    for (let i = 0; i < REPORTS_PER_DAY; i++) expect(await svc.add(input(), png(i), { userId: 'u-12345678', ip: 'a', ua: null })).toBe('ok');
    expect(await svc.add(input(), png(999), { userId: 'u-12345678', ip: 'a', ua: null })).toBe('limit');
    expect(await svc.add(input(), png(999), { userId: 'u-other-01', ip: 'a', ua: null })).toBe('ok');
  });

  it('后台标采用、摆正确盘面，导出只带采用的、有答案的', async () => {
    const { store, svc } = await fresh();
    const who = { userId: null, ip: 'b', ua: 'ua' };
    await svc.add(input({ reason: 'missing' }), png(1), who);
    await svc.add(input({ edited: [{ x: 1, y: 1, stone: 'white', n: 2 }] }), png(2), who);
    await svc.add(input({ reason: 'fail', read: null }), png(3), who);
    const [c, b, a] = store.list();
    store.mark(a!.id, 'adopted');
    store.setLabel(a!.id, { grid: { originX: 5, originY: 5, spacingX: 21, spacingY: 21 }, canvas: { width: 300, height: 300 }, stones: [{ x: 3, y: 4, stone: 'black', n: 1 }] });
    store.mark(b!.id, 'adopted');
    store.mark(c!.id, 'adopted');
    expect(store.counts()).toEqual({ new: 0, adopted: 3, misreport: 0, discard: 0 });
    expect(store.list({ reason: 'fail' }).map((r) => r.id)).toEqual([c!.id]);
    const { zip, count, skipped } = await svc.exportZip();
    expect(count).toBe(2);
    expect(skipped).toEqual([c!.id]);
    const files = unzipSync(zip);
    const lines = new TextDecoder().decode(files['labels.jsonl']).trim().split('\n').map((l) => JSON.parse(l) as { image: string; from: string; stones: unknown; grid: { originX: number } | null });
    expect(lines.map((l) => l.from).sort()).toEqual(['admin', 'player']);
    for (const l of lines) expect(files[l.image]).toBeDefined();
    expect(lines.find((l) => l.from === 'admin')).toMatchObject({ stones: [{ x: 3, y: 4, stone: 'black', n: 1 }], grid: { originX: 5 } });
    expect(lines.find((l) => l.from === 'player')).toMatchObject({ stones: [{ x: 1, y: 1, stone: 'white', n: 2 }], grid: { originX: 10 } });
  });
});
