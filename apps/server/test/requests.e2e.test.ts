import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_SITE_CONFIG } from '@renju/core';
import { Store } from '../src/db.ts';

/** HTTP 请求的收和拒：限流各算各的、内容分块到达、坏网址和坏 Cookie、服务器代算的次数。 */

const PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let dir = '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'renju-requests-'));
  const store = await Store.open(join(dir, 'test.db'));
  const site = structuredClone(DEFAULT_SITE_CONFIG);
  site.bots.serverAssist.review = true;
  store.saveSiteConfig(site, '测试', '打开服务器代算');
  store.close();
  server = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/index.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...process.env, RAPFI_CMD: '', PORT: String(PORT), HOST: '127.0.0.1', DB_FILE: join(dir, 'test.db') },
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
    server.stdout!.on('data', on);
    server.stderr!.on('data', on);
  });
}, 20000);

afterAll(() => {
  server?.kill();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 上数据库文件可能还被占用 */
  }
});

const post = (path: string, body: unknown, ip: string) =>
  fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }).then((r) => r.status);

it('进站和操作上报不占意见反馈的次数', async () => {
  const ip = '10.20.0.1';
  for (let i = 0; i < 10; i++) {
    expect(await post('/api/rooms/visit', { path: '/' }, ip)).toBe(200);
    expect(await post('/api/rooms/event', { event: 'endgame_right' }, ip)).toBe(200);
  }
  for (let i = 0; i < 5; i++) expect(await post('/api/rooms/feedback', { text: `意见 ${i}` }, ip)).toBe(200);
  expect(await post('/api/rooms/feedback', { text: '第六条' }, ip)).toBe(429);
});

it('汉字被切在两块之间也不乱码', async () => {
  const text = '反向五子棋的规则';
  const bytes = Buffer.from(JSON.stringify({ text }));
  const cut = bytes.indexOf(Buffer.from('反')) + 1;
  const status = await new Promise<number>((ok, fail) => {
    const r = request(`${BASE}/api/rooms/feedback`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.20.0.2' } }, (res) => {
      res.resume();
      ok(res.statusCode!);
    });
    r.on('error', fail);
    r.write(bytes.subarray(0, cut));
    setTimeout(() => r.end(bytes.subarray(cut)), 100);
  });
  expect(status).toBe(200);
  const { feedback } = (await (await fetch(`${BASE}/api/rooms/feedback`)).json()) as { feedback: { text: string }[] };
  expect(feedback.map((f) => f.text)).toContain(text);
});

it('坏网址回 400，坏 Cookie 当作没有', async () => {
  const status = await new Promise<number>((ok, fail) => {
    request({ host: '127.0.0.1', port: PORT, path: '/%E4%BD' }, (res) => {
      res.resume();
      ok(res.statusCode!);
    }).on('error', fail).end();
  });
  expect(status).toBe(400);
  const me = await fetch(`${BASE}/api/manage/me`, { headers: { cookie: 'a=%E4%BD' } });
  expect(me.status).toBe(200);
});

it('服务器代算：每个网络每小时有上限，别的网络不受影响', async () => {
  const ask = (ip: string) => post('/api/engine/analyze', { rule: 'freestyle', code: 'h8', nodes: 1000, maxSeconds: 1, nbest: 1 }, ip);
  const got: number[] = [];
  for (let i = 0; i < 601; i++) got.push(await ask('10.20.0.3'));
  expect(got.slice(0, 600).every((s) => s === 200)).toBe(true);
  expect(got[600]).toBe(429);
  expect(await ask('10.20.0.4')).toBe(200);
}, 60000);
