import { strFromU8, unzipSync } from 'fflate';
import { cutBook, KIFU_ROOT, packBook, voiceKey, type Opening } from '@renju/core';
import { parseKifu } from '../../kifu/parse.ts';
import { call } from './kit.tsx';

/** 把选中的文件变成学习包，再一个个传：先传语音和开局谱，最后传内容；骨架文件（format 是 renju-skeleton）单独传 */

interface Bundle {
  items: unknown[];
  skeleton?: unknown;
  files: { name: string; bytes: Uint8Array<ArrayBuffer> }[];
}

/** 一次传多少内容（字节）；服务器单次上限 590 KB */
const BATCH = 400_000;

async function gzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}

/** 普通棋谱（.lib / .sgf）当成一个开局，文件名就是开局的名字，自动切段 */
async function fromKifu(file: File): Promise<Bundle> {
  const { tree } = await parseKifu(await file.arrayBuffer(), file.name);
  const title = file.name.replace(/\.[^.]+$/, '').slice(0, 20);
  const cuts = cutBook(tree);
  const files: Bundle['files'] = [];
  const segs: Opening['segs'] = [];
  for (const n of [KIFU_ROOT, ...cuts]) {
    const { bytes, nodes } = packBook(tree, n, { cuts });
    const at = tree.moveKey(n);
    const id = voiceKey(`${title}/${at}/${nodes}/${file.size}/${file.lastModified}`);
    files.push({ name: `book/${id}.bin`, bytes: await gzip(bytes) });
    segs.push({ at, file: id, nodes });
  }
  let at = KIFU_ROOT;
  for (let kids = tree.moveChildren(at); kids.length === 1; kids = tree.moveChildren(at)) at = kids[0]!;
  const opening: Opening = { kind: 'opening', id: `o-${voiceKey(title).slice(0, 8)}`, title, cover: tree.moveKey(at), segs, source: [{ from: 'own', name: file.name.slice(0, 40), use: 'ok' }] };
  return { items: [opening], files };
}

async function bundleOf(file: File): Promise<Bundle> {
  if (/\.(lib|sgf)$/i.test(file.name)) return fromKifu(file);
  const zip = /\.zip$/i.test(file.name) ? unzipSync(new Uint8Array(await file.arrayBuffer())) : null;
  if (zip && !zip['pack.json']) throw new Error(`${file.name} 里没有 pack.json`);
  const raw = JSON.parse(zip ? strFromU8(zip['pack.json']!) : await file.text()) as { format?: string; items?: unknown[] };
  if (raw.format === 'renju-skeleton') return { items: [], files: [], skeleton: raw };
  if (raw.format !== 'renju-learn' || !Array.isArray(raw.items)) throw new Error(`${file.name} 不是学习包`);
  const files = Object.entries(zip ?? {}).filter(([n]) => /^(voice|book)\/[^/]+$/.test(n)).map(([name, bytes]) => ({ name, bytes: new Uint8Array(bytes) }));
  return { items: raw.items, files };
}

export interface UploadResult {
  saved: number;
  errors: string[];
  warns: string[];
}

export async function uploadLearn(list: readonly File[], onStep: (done: number, all: number) => void): Promise<UploadResult> {
  const out: UploadResult = { saved: 0, errors: [], warns: [] };
  const got = await Promise.all(list.map(bundleOf));
  for (const b of got) {
    if (!b.skeleton) continue;
    const r = await call<UploadResult>('POST', '/api/manage/learn/skeleton', { data: b.skeleton });
    if (!r.ok) throw new Error(r.data.error ?? '骨架没传上去');
    out.saved += r.data.saved;
    out.errors.push(...r.data.errors);
    out.warns.push(...r.data.warns);
  }
  const files = got.flatMap((b) => b.files);
  let done = 0;
  const queue = [...files];
  const work = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const r = await fetch(`/api/manage/learn/file?name=${f.name}`, { method: 'POST', credentials: 'same-origin', body: f.bytes }).catch(() => null);
      if (!r?.ok) throw new Error(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? `${f.name} 没传上去，再传一次`);
      onStep(++done, files.length);
    }
  };
  await Promise.all([work(), work(), work(), work()]);

  const batches: unknown[][] = [[]];
  let size = 0;
  for (const item of got.flatMap((b) => b.items)) {
    const n = new TextEncoder().encode(JSON.stringify(item)).length;
    if (size && size + n > BATCH) (batches.push([]), (size = 0));
    batches.at(-1)!.push(item);
    size += n;
  }
  for (const items of batches.filter((b) => b.length)) {
    const r = await call<UploadResult>('POST', '/api/manage/learn/items', { items });
    if (!r.ok) throw new Error(r.data.error ?? '没传上去');
    out.saved += r.data.saved;
    out.errors.push(...r.data.errors);
    out.warns.push(...r.data.warns);
  }
  return out;
}
