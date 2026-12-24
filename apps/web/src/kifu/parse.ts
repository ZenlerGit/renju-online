import { KifuTree, type ImportedKifu, type KifuData, type KifuFormat } from '@renju/core';

type Reply = { ok: true; data: KifuData; format: KifuFormat; title: string; warnings: string[] } | { ok: false; message: string };

/** 解析棋谱（在 Worker 里），bytes 会被复制一份，原数组还能存起来 */
export function parseKifu(bytes: ArrayBuffer, name: string): Promise<ImportedKifu> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./parse.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Reply>) => {
      worker.terminate();
      const r = e.data;
      if (r.ok) resolve({ tree: KifuTree.fromData(r.data), format: r.format, title: r.title, warnings: r.warnings });
      else reject(new Error(r.message));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || '解析棋谱出错'));
    };
    worker.postMessage({ bytes: bytes.slice(0), name });
  });
}
