import { importKifu } from '@renju/core';

/** 在后台线程里解析棋谱：大谱（上百万个节点）在主线程解析会卡住页面 */
self.onmessage = (e: MessageEvent<{ bytes: ArrayBuffer; name: string }>) => {
  try {
    const r = importKifu(new Uint8Array(e.data.bytes), e.data.name);
    const data = r.tree.toData();
    const buffers = [data.parent, data.firstChild, data.nextSibling, data.lastChild, data.point, data.flags, data.comment, data.boardText].map((a) => a.buffer);
    (self as unknown as Worker).postMessage({ ok: true, data, format: r.format, title: r.title, warnings: r.warnings }, buffers as ArrayBuffer[]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, message: err instanceof Error ? err.message : String(err) });
  }
};
