import { ReverseEngine, WEIGHT_SIZE, type Side } from '@renju/engine/reverse';

/**
 * 后台线程里跑反向五子棋引擎：moves 是从头到现在的每一手（格子编号，黑先）。
 * 有 margin 是让着下，在差不到这么多分的点里随便挑；没有就认真算 nodes 个局面、最多 ms 毫秒。
 */
export interface ReverseAsk {
  moves: number[];
  margin?: number;
  nodes: number;
  ms: number;
}
/** score：轮到的一方的分，认真算才有；没有分数文件时 move 是 -1 */
export interface ReverseReply {
  move: number;
  score?: number;
}

/** 调好的分数，不在代码仓库里（见 docs/规划-引擎研究.md 第四节） */
const WEIGHTS_URL = '/reverse/weights.bin';

const scope = self as unknown as { postMessage(m: ReverseReply): void; onmessage: ((e: MessageEvent<ReverseAsk>) => void) | null };

const ready: Promise<ReverseEngine | null> = fetch(WEIGHTS_URL)
  .then((r) => (r.ok ? r.arrayBuffer() : new ArrayBuffer(0)))
  .then((b) => (b.byteLength === WEIGHT_SIZE * 4 ? new ReverseEngine(new Float32Array(b)) : null))
  .catch(() => null);

scope.onmessage = async (e) => {
  const engine = await ready;
  if (!engine) return scope.postMessage({ move: -1 });
  const { moves, margin, nodes, ms } = e.data;
  const side = (i: number) => (i % 2) as Side;
  const me = side(moves.length);
  moves.forEach((c, i) => engine.board.place(c, side(i)));
  const reply: ReverseReply = margin === undefined ? engine.think(me, { nodes, ms }) : { move: engine.casual(me, margin) };
  for (let i = moves.length - 1; i >= 0; i--) engine.board.remove(moves[i]!, side(i));
  scope.postMessage({ move: reply.move, score: reply.score });
};
