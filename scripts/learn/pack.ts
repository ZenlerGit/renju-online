import { existsSync, readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { checkPack } from '@renju/core/learn';

/** 读一个学习包（.json 或 .zip），顺手检查。有错就列出来并退出 */
export function readPack(file: string): { raw: { items: unknown[] }; files: Record<string, Uint8Array> } {
  if (!existsSync(file)) fail(`找不到文件：${file}`);
  const bytes = readFileSync(file);
  const files: Record<string, Uint8Array> = file.toLowerCase().endsWith('.zip') ? unzipSync(bytes) : { 'pack.json': bytes };
  if (!files['pack.json']) fail('压缩包里没有 pack.json');
  let raw: { items: unknown[] };
  try {
    raw = JSON.parse(strFromU8(files['pack.json']!).replace(/^﻿/, '')) as { items: unknown[] };
  } catch (e) {
    fail(`pack.json 不是正确的 JSON：${(e as Error).message}`);
  }
  const r = checkPack(raw!);
  if (r.error) fail(r.error);
  let bad = 0;
  for (const i of r.items) {
    for (const e of i.errors) console.log(`✗ ${i.label}：${e}`), bad++;
    for (const w of i.warns) console.log(`? ${i.label}：${w}`);
  }
  if (bad) fail(`${bad} 处要改`);
  return { raw: raw!, files };
}

export function fail(text: string): never {
  console.error(text);
  process.exit(1);
}
