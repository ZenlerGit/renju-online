import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AnalyzeJobView } from '@renju/core';

/** 个人局面分析接口：不配 Rapfi，结果来自简易 AI（strong: false），流程和真引擎一样。 */

let BASE = '';
let server: ChildProcess | null = null;
let dir = '';

beforeAll(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  dir = mkdtempSync(join(tmpdir(), 'renju-analyze-'));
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

const post = (body: unknown) => fetch(`${BASE}/api/games/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('个人局面分析 /api/games/analyze', () => {
  it('提交后能查到结果', async () => {
    const r = await post({ rule: 'freestyle', moves: [{ x: 7, y: 7 }, { x: 8, y: 8 }] });
    expect(r.status).toBe(200);
    const job = (await r.json()) as AnalyzeJobView;
    expect(job.id).toBeTruthy();
    let view = job;
    for (let i = 0; i < 20 && view.status !== 'done'; i++) {
      await new Promise((ok) => setTimeout(ok, 100));
      view = (await (await fetch(`${BASE}/api/games/analyze/${job.id}`)).json()) as AnalyzeJobView;
    }
    expect(view.status).toBe('done');
    expect(view.points.length).toBeGreaterThan(0);
    expect(view.strong).toBe(false);
  });

  it('趣味规则也能分析', async () => {
    const r = await post({ rule: 'reverse', moves: [{ x: 7, y: 7 }] });
    expect(r.status).toBe(200);
  });

  it('坏局面、已分胜负的局面不收', async () => {
    expect((await post({ rule: 'freestyle', moves: [{ x: 7, y: 7 }, { x: 7, y: 7 }] })).status).toBe(400);
    expect((await post({ rule: 'nope', moves: [] })).status).toBe(400);
    const five = [0, 1, 2, 3, 4].flatMap((x) => [{ x, y: 0 }, { x, y: 5 }]).slice(0, 9);
    const r = await post({ rule: 'freestyle', moves: five });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe('position-over');
  });

  it('查不存在的任务', async () => {
    expect((await fetch(`${BASE}/api/games/analyze/xxx`)).status).toBe(404);
  });
});
