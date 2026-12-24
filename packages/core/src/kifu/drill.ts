import { BOARD_SIZE, type Point } from '../board.ts';
import { KIFU_ROOT, type KifuTree } from './tree.ts';

/**
 * 跟谱练：玩家下一方，机器人按谱应另一方。这里只查谱，走子、思考和引擎在页面里。
 * 「谱里的着法」不含虚手和玩家自己试下的（KifuFlag.User）。
 */

/** 停在 i 时谱里接着的着法 */
export function bookMoves(tree: KifuTree, i: number): number[] {
  return tree.moveChildren(i).filter((c) => !tree.isUser(c) && !tree.isVirtual(c));
}

/** 只剩虚手可走就走过去（虚手不画，只换手） */
export function skipVirtual(tree: KifuTree, i: number): number {
  let c = i;
  while (!bookMoves(tree, c).length) {
    const v = tree.moveChildren(c).find((k) => !tree.isUser(k) && tree.isVirtual(k));
    if (v === undefined) return i;
    c = v;
  }
  return c;
}

/** 机器人按谱应哪一手：这次还没练过的优先，再随机；谱里没有就 -1 */
export function bookReply(tree: KifuTree, i: number, seen: ReadonlySet<number>, random: () => number = Math.random): number {
  const all = bookMoves(tree, i);
  const fresh = all.filter((c) => !seen.has(c));
  const pool = fresh.length ? fresh : all;
  return pool.length ? pool[Math.floor(random() * pool.length)]! : -1;
}

/**
 * 下到谱外以后换个次序又走成谱里有的局面：返回谱里那个节点，没有就 -1。
 * 只顺着当前棋盘上有的子往下找，最多看 limit 个节点。
 */
export function rejoinBook(tree: KifuTree, i: number, limit = 50_000): number {
  const moves = tree.moves(i);
  if (!moves.length || moves.some((m) => m.virtual)) return -1;
  const key = (p: Point) => p.y * BOARD_SIZE + p.x;
  const stones = new Map(moves.map((m) => [key(m), m.stone]));
  const stack: [node: number, depth: number][] = [[KIFU_ROOT, 0]];
  for (let n = 0; stack.length && n < limit; n++) {
    const [node, depth] = stack.pop()!;
    if (depth === moves.length) return node;
    for (const c of bookMoves(tree, node)) if (stones.get(key(tree.point(c)!)) === tree.stone(c)) stack.push([c, depth + 1]);
  }
  return -1;
}
