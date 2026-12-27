import { VcfJudge, otherStone, parseCoord, type Point, type Stone } from '@renju/core';
import type { VcfPuzzle } from './vcfPool.ts';

/** 困难模式的标准：手数范围、走错后最多还能冲几手、深错路几条、平均每步乱冲对率 */
const HARD = { minPly: 15, maxPly: 29, trap: 5, deepTraps: 4, luck: 0.45 };
/** 走错后还能再冲这么多手，算一条深错路 */
const DEEP = 3;
/** 最多看多少个局面，超了算测不完 */
const NODE_LIMIT = 2000;
/** 每看多少个局面让出一次，不卡对局 */
const YIELD_EVERY = 5;

interface Move {
  move: Point;
  block: Point | null;
  /** 走这一手后最短几步赢，0 = 赢不了 */
  win: number;
  /** 走这一手后最多还能冲几手 */
  run: number;
}
interface Node {
  win: number;
  luck: number;
  run: number;
  moves: Move[];
}

/** 把所有连续冲四的走法走完，看题够不够难；够难返回 null，不够返回原因 */
export async function hardProblem(p: Pick<VcfPuzzle, 'side' | 'black' | 'white' | 'line'>, limit = NODE_LIMIT): Promise<string | null> {
  const ply = p.line.length;
  if (ply < HARD.minPly || ply > HARD.maxPly) return `答案 ${ply} 手，困难模式只收 ${HARD.minPly}～${HARD.maxPly} 手`;
  const me = p.side;
  const foe = otherStone(me);
  const stones = (list: string[], stone: Stone) => list.map((c) => ({ ...parseCoord(c)!, stone }));
  const judge = new VcfJudge('renju', [...stones(p.black, 'black'), ...stones(p.white, 'white')]);
  const b = judge.board;
  if (judge.fivePoints(me).length) return '一手就能连五';
  const seen = new Map<string, Node>();
  const mine: number[] = [];
  const theirs: number[] = [];
  const key = () => `${[...mine].sort((x, y) => x - y)}/${[...theirs].sort((x, y) => x - y)}`;
  const put = (m: Move) => {
    b.place(m.move.x, m.move.y, me);
    b.place(m.block!.x, m.block!.y, foe);
    mine.push(m.move.y * b.size + m.move.x);
    theirs.push(m.block!.y * b.size + m.block!.x);
  };
  const undo = (m: Move) => {
    b.remove(m.block!.x, m.block!.y);
    b.remove(m.move.x, m.move.y);
    mine.pop();
    theirs.pop();
  };
  const walk = async (): Promise<Node | null> => {
    const k = key();
    const old = seen.get(k);
    if (old) return old;
    if (seen.size >= limit) return null;
    const node: Node = { win: 0, luck: 0, run: 0, moves: [] };
    seen.set(k, node);
    if (seen.size % YIELD_EVERY === 0) await new Promise((r) => setImmediate(r));
    const must = judge.fivePoints(foe);
    if (must.length > 1) return node;
    const fours = judge.fourMoves(me).filter(({ move }) => !must[0] || (move.x === must[0].x && move.y === must[0].y));
    for (const { move } of fours) {
      const r = judge.reply(move, me);
      const m: Move = { move, block: r.block, win: 1, run: 0 };
      let luck = 1;
      if (!r.attackerWon) {
        put(m);
        const next = await walk();
        undo(m);
        if (!next) return null;
        m.win = next.win && next.win + 1;
        m.run = next.run + 1;
        luck = next.luck;
      }
      node.moves.push(m);
      node.luck += luck / fours.length;
      node.run = Math.max(node.run, m.run);
      if (m.win && (!node.win || m.win < node.win)) node.win = m.win;
    }
    return node;
  };
  const root = await walk();
  if (!root) return '变化太多，测不完';
  const best = root.win * 2 - 1;
  if (best !== ply) return `答案 ${ply} 手，最短 ${best} 手`;
  let trap = 0;
  let deep = 0;
  for (let node = root, step = 1; ; step++) {
    const good = node.moves.filter((m) => m.win);
    if (node.win > 1 && good.length > 1) return `第 ${step * 2 - 1} 手有 ${good.length} 个赢点`;
    for (const m of node.moves) {
      if (m.win) continue;
      trap = Math.max(trap, m.run);
      if (m.run >= DEEP) deep++;
    }
    if (node.win === 1) break;
    put(good[0]!);
    node = seen.get(key())!;
  }
  if (trap < HARD.trap) return `走错后最多再冲 ${trap} 手，不到 ${HARD.trap} 手`;
  if (deep < HARD.deepTraps) return `深错路 ${deep} 条，不到 ${HARD.deepTraps} 条`;
  const luck = root.luck ** (1 / root.win);
  if (luck > HARD.luck) return `平均每步乱冲有 ${Math.round(luck * 100)}% 能对，超过 ${HARD.luck * 100}%`;
  return null;
}
