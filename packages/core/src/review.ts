/**
 * 复盘棋盘（纯逻辑）：一棵着法树。
 * 根节点是空棋盘；原对局的着法是第一条主线；在任意一步之后自己摆棋会长出新的分支。
 * 复盘位上的人改动后整棵树随房间快照广播；观众“自己看”时在本地拷贝一份，用同样的函数操作。
 * 摆棋和上一手黑白交替；载入的对局每手带颜色时照原样（搅局会同色连下），禁手不强制。分支不保存。
 */

import { BOARD_SIZE, inBoard, type Point } from './board.ts';
import type { MovePoint } from './position.ts';

/** 一棵复盘树最多的节点数（防止有人无限摆子占内存） */
export const REVIEW_MAX_NODES = 2000;

export interface ReviewNode {
  id: number;
  parent: number | null;
  /** 根节点为 null */
  move: MovePoint | null;
  children: number[];
  /** 前进时走哪个孩子（最近一次走过的） */
  next: number | null;
}

export interface ReviewState {
  /** 复盘的是哪一局（房间历史对局的 id）；空棋盘摆谱时为 null */
  gameId: string | null;
  nodes: ReviewNode[];
  cursor: number;
}

export function createReview(gameId: string | null, moves: readonly MovePoint[]): ReviewState {
  const nodes: ReviewNode[] = [{ id: 0, parent: null, move: null, children: [], next: null }];
  let prev = 0;
  for (const m of moves.slice(0, REVIEW_MAX_NODES - 1)) {
    const id = nodes.length;
    nodes.push({ id, parent: prev, move: { x: m.x, y: m.y, ...(m.stone ? { stone: m.stone } : {}) }, children: [], next: null });
    nodes[prev]!.children.push(id);
    nodes[prev]!.next = id;
    prev = id;
  }
  // 复盘从最后一手开始，方便直接看终局
  return { gameId, nodes, cursor: prev };
}

/** 从根到某节点的着法 */
export function reviewMoves(s: ReviewState, id = s.cursor): MovePoint[] {
  const out: MovePoint[] = [];
  for (let n: ReviewNode | undefined = s.nodes[id]; n && n.move; n = n.parent === null ? undefined : s.nodes[n.parent]) out.push(n.move);
  return out.reverse();
}

/** 当前是第几手（根为 0） */
export function reviewDepth(s: ReviewState, id = s.cursor): number {
  let d = 0;
  for (let n = s.nodes[id]; n && n.parent !== null; n = s.nodes[n.parent]) d++;
  return d;
}

const cloneNodes = (s: ReviewState) => s.nodes.map((n) => ({ ...n, children: [...n.children] }));

/** 记住从根到 id 这条路，以后“前进”沿着它走 */
function remember(nodes: ReviewNode[], id: number): void {
  for (let n = nodes[id]; n && n.parent !== null; n = nodes[n.parent]) nodes[n.parent]!.next = n.id;
}

export function reviewJump(s: ReviewState, id: number): ReviewState {
  if (!Number.isInteger(id) || !s.nodes[id]) return s;
  const nodes = cloneNodes(s);
  remember(nodes, id);
  return { ...s, nodes, cursor: id };
}

export function reviewBack(s: ReviewState, steps = 1): ReviewState {
  let id = s.cursor;
  for (let i = 0; i < steps; i++) {
    const p = s.nodes[id]!.parent;
    if (p === null) break;
    id = p;
  }
  return id === s.cursor ? s : { ...s, cursor: id };
}

export function reviewForward(s: ReviewState, steps = 1): ReviewState {
  let id = s.cursor;
  for (let i = 0; i < steps; i++) {
    const n = s.nodes[id]!;
    const next = n.next ?? n.children[0];
    if (next === undefined || next === null) break;
    id = next;
  }
  return id === s.cursor ? s : { ...s, cursor: id };
}

/** 跳到开头 / 结尾（沿“前进”方向走到底） */
export function reviewStart(s: ReviewState): ReviewState {
  return reviewBack(s, Infinity);
}
export function reviewEnd(s: ReviewState): ReviewState {
  return reviewForward(s, Infinity);
}

/**
 * 在当前位置之后摆一手：已有同一着法的分支就走进去，否则新建分支。
 * 落点被占、出界或树已满返回 null。
 */
export function reviewPlay(s: ReviewState, p: Point, size = BOARD_SIZE): ReviewState | null {
  if (!p || !inBoard(p.x, p.y, size)) return null;
  const path = reviewMoves(s);
  if (path.some((m) => m.x === p.x && m.y === p.y)) return null;
  const cur = s.nodes[s.cursor]!;
  const existing = cur.children.find((c) => {
    const m = s.nodes[c]!.move!;
    return m.x === p.x && m.y === p.y;
  });
  if (existing !== undefined) return reviewJump(s, existing);
  if (s.nodes.length >= REVIEW_MAX_NODES) return null;
  const nodes = cloneNodes(s);
  const id = nodes.length;
  nodes.push({ id, parent: cur.id, move: { x: p.x, y: p.y }, children: [], next: null });
  nodes[cur.id]!.children.push(id);
  nodes[cur.id]!.next = id;
  return { ...s, nodes, cursor: id };
}

/**
 * 实战（主线）：从根一路走每个节点的第一个孩子。载入对局时原局就是这条线；
 * 空棋盘摆谱时，第一次摆出来的那条线算主线。
 */
export function reviewIsMain(s: ReviewState, id = s.cursor): boolean {
  for (let n = s.nodes[id]; n && n.parent !== null; n = s.nodes[n.parent]) {
    if (s.nodes[n.parent]!.children[0] !== n.id) return false;
  }
  return true;
}

/** 当前变化是从实战的哪一手岔出去的：返回那个实战节点（在实战上时就是自己） */
export function reviewBranchPoint(s: ReviewState, id = s.cursor): number {
  let point = id;
  for (let n = s.nodes[id]; n && n.parent !== null; n = s.nodes[n.parent]) {
    if (s.nodes[n.parent]!.children[0] !== n.id) point = n.parent;
  }
  return point;
}

/**
 * 回到实战：光标回到岔出去的那一手，并且以后“前进/后退/到结尾”都沿实战走。
 * 变化本身保留，还能从分支列表点回去。
 */
export function reviewToMain(s: ReviewState): ReviewState {
  const nodes = cloneNodes(s);
  for (const n of nodes) if (n.children.length) n.next = n.children[0]!;
  return { ...s, nodes, cursor: reviewBranchPoint(s) };
}

/** 所有分支的末端（叶子），第一个是原对局的主线 */
export function reviewLeaves(s: ReviewState): number[] {
  return s.nodes.filter((n) => n.children.length === 0 && n.parent !== null).map((n) => n.id);
}

/** 检查一棵从网络收到的树是否结构完好（自己看时从快照拷贝、或服务端校验用） */
export function isValidReview(v: unknown): v is ReviewState {
  if (!v || typeof v !== 'object') return false;
  const s = v as ReviewState;
  if (!Array.isArray(s.nodes) || s.nodes.length === 0 || s.nodes.length > REVIEW_MAX_NODES) return false;
  if (!Number.isInteger(s.cursor) || !s.nodes[s.cursor]) return false;
  return s.nodes.every((n, i) => n && n.id === i && (i === 0 ? n.parent === null : Number.isInteger(n.parent) && n.parent! < i));
}
