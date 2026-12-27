import { BOARD_SIZE, type Point } from '@renju/core';
import { SCALE } from '@renju/engine/reverse';
import type { ReverseAsk, ReverseReply } from './reverse.worker.ts';

/** 困难、大师每手看多少个局面 */
const NODES = { 4: 1000, 5: 100_000 } as const;
/** 慢的手机上每手最多想这么久 */
const MAX_MS = 3000;
/** 第一次要下分数文件，多等一会儿 */
const GRACE_MS = 5000;

let worker: Worker | null = null;
/** 同时只算一个：前一个算完再问下一个 */
let last: Promise<unknown> = Promise.resolve();

function ask(req: ReverseAsk): Promise<ReverseReply> {
  return new Promise((done, fail) => {
    const w = (worker ??= new Worker(new URL('./reverse.worker.ts', import.meta.url), { type: 'module' }));
    const drop = (why: string) => {
      clearTimeout(timer);
      w.terminate();
      worker = null;
      fail(new Error(why));
    };
    const timer = setTimeout(() => drop('反向引擎没有反应'), req.ms + GRACE_MS);
    w.onerror = () => drop('反向引擎出错');
    w.onmessage = (e: MessageEvent<ReverseReply>) => {
      clearTimeout(timer);
      done(e.data);
    };
    w.postMessage(req);
  });
}

/** 反向五子棋的困难、大师走哪一步；引擎用不了返回 null */
export async function reverseMove(moves: Point[], level: 4 | 5, maxMs: number): Promise<{ move: Point; winrate: number } | null> {
  const req = { moves: moves.map((p) => p.y * BOARD_SIZE + p.x), nodes: NODES[level], ms: Math.min(MAX_MS, maxMs) };
  const run = last.then(() => ask(req)).catch(() => null);
  last = run;
  const r = await run;
  if (!r || r.move < 0) return null;
  return { move: { x: r.move % BOARD_SIZE, y: Math.floor(r.move / BOARD_SIZE) }, winrate: 1 / (1 + Math.exp(-r.score / SCALE)) };
}
