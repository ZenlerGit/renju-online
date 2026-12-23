import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

/**
 * 正式站和门禁卡工坊共用一个域名，/api/ 下没点名的路径会转给那边。
 * 网页里用到的每个接口都要在 deploy/nginx-renju.conf 里转到五子棋（8787），不然上线后就是 404。
 */
const root = resolve(import.meta.dirname, '../../..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [readFileSync(join(dir, e.name), 'utf8')] : []));
}

it('网页用到的接口，nginx 都转给了五子棋', () => {
  const conf = readFileSync(join(root, 'deploy/nginx-renju.conf'), 'utf8');
  const ours = [...conf.matchAll(/location (~ )?(\S+) \{[^}]*proxy_pass http:\/\/127\.0\.0\.1:8787;/g)]
    .filter((m) => m[2] !== '/')
    .map((m) => (m[1] ? new RegExp(m[2]!) : new RegExp(`^${m[2]}`)));
  const used = new Set(sources(join(root, 'apps/web/src')).flatMap((s) => [...s.matchAll(/['"`](\/api\/[\w/-]*)/g)].map((m) => m[1]!)));
  expect(used.size).toBeGreaterThan(30);
  expect([...used].filter((p) => !ours.some((r) => r.test(p)))).toEqual([]);
});
