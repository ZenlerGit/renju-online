import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AnalysisPoint } from '@renju/core';

/** 复盘局面分析结果的存取：玩家浏览器算好存上来，别人看同一局面直接读。 */

let BASE = '';
let server: ChildProcess | null = null;
let dir = '';

beforeAll(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  dir = mkdtempSync(join(tmpdir(), 'renju-analysis-'));
  server = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/index.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...process.env, RAPFI_CMD: '', PORT: String(port), HOST: '127.0.0.1', DB_FILE: join(dir, 'test.db') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  await new Promise<void>((ok, fail) => {
    const t = setTimeout(() => fail(new Error('服务没有启动：' + log)), 15000);
    const on = (b: Buffer) => {
      log += b.toString();
      if (log.includes('已启动')) {
        clearTimeout(t);
        ok();
      }
    };
    server!.stdout!.on('data', on);
    server!.stderr!.on('data', on);
  });
  BASE = `http://127.0.0.1:${port}`;
}, 30000);

afterAll(() => {
  server?.kill();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 上数据库文件可能还被占用 */
  }
});

const post = (body: unknown) => fetch(`${BASE}/api/games/analysis`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = (rule: string, moves: string) => fetch(`${BASE}/api/games/analysis?rule=${rule}&moves=${moves}`);
const point = (x: number, y: number, extra: Partial<AnalysisPoint> = {}): AnalysisPoint => ({ x, y, winrate: 0.6, pv: [{ x, y }, { x: 9, y: 9 }], ...extra });

describe('复盘分析结果 /api/games/analysis', () => {
  it('存上去后，同一局面（走子顺序不同也算）能读到', async () => {
    expect((await get('freestyle', 'h8i9')).status).toBe(404);
    const r = await post({ rule: 'freestyle', moves: 'h8i9', points: [point(7, 8), point(6, 6, { winrate: 0.4, mate: -5 })] });
    expect(r.status).toBe(200);
    const hit = (await (await get('freestyle', 'h8i9')).json()) as { points: AnalysisPoint[] };
    expect(hit.points).toEqual([point(7, 8), point(6, 6, { winrate: 0.4, mate: -5 })]);
    // 换个规则就是另一个局面
    expect((await get('renju', 'h8i9')).status).toBe(404);
  });

  it('重新算的结果覆盖旧的', async () => {
    await post({ rule: 'renju', moves: 'h8', points: [point(8, 8)] });
    await post({ rule: 'renju', moves: 'h8', points: [point(6, 6, { winrate: 0.25 })] });
    const hit = (await (await get('renju', 'h8')).json()) as { points: AnalysisPoint[] };
    expect(hit.points).toEqual([point(6, 6, { winrate: 0.25 })]);
  });

  it('坏局面、坏结果不收', async () => {
    expect((await post({ rule: 'freestyle', moves: 'h8h8', points: [point(1, 1)] })).status).toBe(400);
    expect((await post({ rule: 'nope', moves: 'h8', points: [point(1, 1)] })).status).toBe(400);
    // 推荐点落在已有棋子上、胜率超出范围、没有候选点
    expect((await post({ rule: 'freestyle', moves: 'h8', points: [point(7, 7)] })).status).toBe(400);
    expect((await post({ rule: 'freestyle', moves: 'h8', points: [point(1, 1, { winrate: 2 })] })).status).toBe(400);
    expect((await post({ rule: 'freestyle', moves: 'h8', points: [] })).status).toBe(400);
    expect((await get('freestyle', 'z9')).status).toBe(400);
  });
});
