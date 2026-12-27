import { BOARD_SIZE, inBoard, type BotLevel, type Point } from '@renju/core';
import { SCALE } from '@renju/engine/reverse';
import type { ReverseAsk, ReverseReply } from './reverse.worker.ts';

/** 简单、中等让着下：在比最好的点差不到这么多分的点里随便挑（100 分 = 胜负比的自然对数 1） */
const EASY_MARGIN = 300;
const MEDIUM_MARGIN = 60;
/** 困难每手看多少个局面 */
const HARD_NODES = 100_000;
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

/** 开头两手不用算：天元，和挨着第一手的八个点随便一个，每盘不一样 */
function firstMoves(moves: Point[]): Point {
  const p = moves[0];
  if (!p) return { x: 7, y: 7 };
  const near = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => ({ x: p.x + dx, y: p.y + dy }))).filter((q) => (q.x !== p.x || q.y !== p.y) && inBoard(q.x, q.y));
  return near[Math.floor(Math.random() * near.length)]!;
}

/** 反向五子棋机器人走哪一步：2 简单、3 中等、4 困难（更低、更高的按最近的一档）；引擎用不了返回 null */
export async function reverseMove(moves: Point[], level: BotLevel, maxMs: number): Promise<{ move: Point; winrate?: number } | null> {
  if (moves.length < 2) return { move: firstMoves(moves) };
  const margin = level <= 2 ? EASY_MARGIN : level === 3 ? MEDIUM_MARGIN : undefined;
  const req: ReverseAsk = { moves: moves.map((p) => p.y * BOARD_SIZE + p.x), margin, nodes: HARD_NODES, ms: Math.min(MAX_MS, maxMs) };
  const run = last.then(() => ask(req)).catch(() => null);
  last = run;
  const r = await run;
  if (!r || r.move < 0) return null;
  return { move: { x: r.move % BOARD_SIZE, y: Math.floor(r.move / BOARD_SIZE) }, ...(r.score !== undefined ? { winrate: 1 / (1 + Math.exp(-r.score / SCALE)) } : {}) };
}
