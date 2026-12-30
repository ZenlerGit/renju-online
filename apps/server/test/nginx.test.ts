import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ASSETS_URL, AVATAR_MAX_BYTES, RECOGNIZE_IMAGE_MAX, SPLASH_URL, VOICE_MAX_BYTES } from '@renju/core';
import { expect, it } from 'vitest';

/**
 * 正式站和门禁卡工坊共用一个域名，/api/ 下没点名的路径会转给那边。
 * 网页和安卓 App 用到的每个接口都要在 deploy/nginx-renju.conf 里转到五子棋（8787），不然上线后就是 404。
 */
const root = resolve(import.meta.dirname, '../../..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [readFileSync(join(dir, e.name), 'utf8')] : []));
}

it('网页和 App 用到的接口，nginx 都转给了五子棋', () => {
  const conf = readFileSync(join(root, 'deploy/nginx-renju.conf'), 'utf8');
  const ours = [...conf.matchAll(/location (~ )?(\S+) \{[^}]*proxy_pass http:\/\/127\.0\.0\.1:8787;/g)]
    .filter((m) => m[2] !== '/')
    .map((m) => (m[1] ? new RegExp(m[2]!) : new RegExp(`^${m[2]}`)));
  const used = new Set(sources(join(root, 'apps/web/src')).flatMap((s) => [...s.matchAll(/['"`](\/api\/[\w/-]*)/g)].map((m) => m[1]!)));
  // App 直接拉的（android-shell 里写死的地址）
  for (const p of [ASSETS_URL, SPLASH_URL, `${SPLASH_URL}/x.mp4`]) used.add(p);
  expect(used.size).toBeGreaterThan(30);
  expect([...used].filter((p) => !ours.some((r) => r.test(p)))).toEqual([]);
});

it('后台、头像和识谱上报能传的大小，nginx 都放行', () => {
  const conf = readFileSync(join(root, 'deploy/nginx-renju.conf'), 'utf8');
  const limit = (location: string) => {
    const m = new RegExp(`location ${location} \\{\\s+client_max_body_size (\\d+)([km]);`).exec(conf)!;
    return Number(m[1]) * (m[2] === 'm' ? 1024 * 1024 : 1024);
  };
  const admin = readFileSync(join(root, 'apps/server/src/admin.ts'), 'utf8');
  const biggest = Math.max(...[...admin.matchAll(/readJson\(c, (\d+) \* 1024 \* 1024\)/g)].map((m) => Number(m[1]) * 1024 * 1024), VOICE_MAX_BYTES * 1.4);
  expect(biggest).toBeGreaterThanOrEqual(4 * 1024 * 1024);
  expect(limit('/api/manage/')).toBeGreaterThan(biggest);
  expect(limit('/api/rooms')).toBeGreaterThan(AVATAR_MAX_BYTES * 1.4 + 200);
  expect(limit('/api/recognize/')).toBeGreaterThan(RECOGNIZE_IMAGE_MAX + 256 * 1024);
});
