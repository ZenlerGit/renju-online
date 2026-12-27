import { Board, DIRECTIONS, lineLength, otherStone, parseCoord, toCoord, type Point, type Stone } from './board.ts';
import type { PuzzlePosition, PuzzleRule, PuzzleVerdict } from './customPuzzle.ts';
import { vcfJudgeOf } from './funPuzzle.ts';
import type { VcfJudge } from './vcfJudge.ts';

/**
 * 自制题的答案。
 *
 * VCF 题：做题人只摆自己一方（只能冲四），答案是一串坐标；交上来由系统按规则回放判对错（对方的挡点是唯一的，自动补上），不用引擎。
 *
 * VCT 题：答案是一棵树，一手一个节点，从先手方开始按深度黑白交替：进攻方的一手下面挂对方的几种防法，
 * 每种防法下面再挂进攻方的下一手（一般一手，另开分支重摆时可以有几种攻法）。和学习模块 tree 题型同一种写法（一手一个节点、kids 是下一手的几种走法），
 * 批改的结果记在节点的 mark 上：ok 对、bad 错、add 出题人补的。做题时系统不参与，不标防点、不判对错。
 */

export type PuzzleKind = 'vcf' | 'vct';
export const PUZZLE_KINDS: readonly PuzzleKind[] = ['vcf', 'vct'];
export const PUZZLE_KIND_NAMES: Record<PuzzleKind, string> = { vcf: 'VCF', vct: 'VCT' };

export type TreeMark = 'ok' | 'bad' | 'add';

export interface TreeNode {
  /** 坐标，如 h8 */
  at: string;
  kids?: TreeNode[];
  mark?: TreeMark;
}

/** 一棵答案树最多多少个节点 */
export const TREE_MAX_NODES = 300;

/** 节点按深度的颜色：深度 0 是先手方 */
export const nodeStone = (depth: number, side: Stone): Stone => (depth % 2 === 0 ? side : otherStone(side));

/** 这条路线的最后一手是不是连成了五（含长连）：连上了这一支就到头了 */
export function endsInFive(pos: PuzzlePosition, side: Stone, line: readonly TreeNode[]): boolean {
  const last = line[line.length - 1];
  if (!last) return false;
  const board = new Board();
  for (const p of pos.black) board.place(p.x, p.y, 'black');
  for (const p of pos.white) board.place(p.x, p.y, 'white');
  line.forEach((n, i) => {
    const q = parseCoord(n.at)!;
    if (board.isEmpty(q.x, q.y)) board.place(q.x, q.y, nodeStone(i, side));
  });
  const q = parseCoord(last.at)!;
  const stone = nodeStone(line.length - 1, side);
  return DIRECTIONS.some(([dx, dy]) => lineLength(board, q.x, q.y, dx, dy, stone) >= 5);
}

/** 沿着下标走到的那些节点；path 走不通的部分丢掉 */
export function nodesOnPath(roots: readonly TreeNode[], path: readonly number[]): TreeNode[] {
  const out: TreeNode[] = [];
  let list: readonly TreeNode[] = roots;
  for (const i of path) {
    const n = list[i];
    if (!n) break;
    out.push(n);
    list = n.kids ?? [];
  }
  return out;
}

export function countNodes(roots: readonly TreeNode[]): number {
  return roots.reduce((n, r) => n + 1 + countNodes(r.kids ?? []), 0);
}

/** 从根到每个叶子的路线（下标），按树的顺序 */
export function leafPaths(roots: readonly TreeNode[], prefix: number[] = []): number[][] {
  const out: number[][] = [];
  roots.forEach((n, i) => {
    const p = [...prefix, i];
    if (n.kids?.length) out.push(...leafPaths(n.kids, p));
    else out.push(p);
  });
  return out;
}

/** 换掉 path 指的那个节点的子节点列表（path 为空是根） */
export function withKids(roots: readonly TreeNode[], path: readonly number[], f: (kids: TreeNode[]) => TreeNode[]): TreeNode[] {
  if (!path.length) return f([...roots]);
  return roots.map((n, i) => (i === path[0] ? { ...n, kids: withKids(n.kids ?? [], path.slice(1), f) } : n));
}

/** 走到 path 之后，下一手的几种走法 */
export const kidsAt = (roots: readonly TreeNode[], path: readonly number[]): readonly TreeNode[] =>
  path.length ? (nodesOnPath(roots, path)[path.length - 1]?.kids ?? []) : roots;

/** 从 path 起一直走第一个子节点，走到叶子 */
export function toLeaf(roots: readonly TreeNode[], path: readonly number[]): number[] {
  const out = [...path];
  for (let kids = kidsAt(roots, path); kids.length; kids = kids[0]!.kids ?? []) out.push(0);
  return out;
}

/** 这条变化从第几手（下标）起是它独有的，前面的手和别的变化共用 */
export function ownFrom(roots: readonly TreeNode[], line: readonly number[]): number {
  for (let d = line.length - 1; d > 0; d--) if (kidsAt(roots, line.slice(0, d)).length > 1) return d;
  return 0;
}

/** 删掉一条变化从第 from 手（下标）起的部分；和别的变化共用的手不动 */
export function cutLine(roots: readonly TreeNode[], line: readonly number[], from = 0): TreeNode[] {
  const d = Math.max(from, ownFrom(roots, line));
  return withKids(roots, line.slice(0, d), (list) => list.filter((_, i) => i !== line[d]));
}

/**
 * 在变化 line 的前 n 手后面下 node，返回新的树和现在这条变化。
 * 已经有这一手就走进去；line 到头了就接上；后面还有手就改掉那一手，它后面的手跟着去掉（那一手和别的变化共用，就只有这条变化换过去）。
 */
export function playNode(roots: readonly TreeNode[], line: readonly number[], n: number, node: TreeNode): { tree: TreeNode[]; line: number[] } {
  const here = line.slice(0, n);
  const old = kidsAt(roots, here).findIndex((k) => k.at === node.at);
  if (old >= 0) return { tree: [...roots], line: old === line[n] ? [...line] : toLeaf(roots, [...here, old]) };
  if (n < line.length && ownFrom(roots, line) <= n) {
    return { tree: withKids(roots, here, (list) => list.map((k, i) => (i === line[n] ? node : k))), line: line.slice(0, n + 1) };
  }
  const tree = n < line.length ? cutLine(roots, line) : [...roots];
  return { tree: withKids(tree, here, (list) => [...list, node]), line: [...here, kidsAt(tree, here).length] };
}

/** 去掉批改的标记；出题人补的节点留下，变成普通节点（做题人照着补交） */
export function stripMarks(roots: readonly TreeNode[]): TreeNode[] {
  return roots.map((n) => ({ at: n.at, ...(n.kids?.length ? { kids: stripMarks(n.kids) } : {}) }));
}

/** 批改结果：第一手（有几种就是全部）错就是错；别处有错是「有分支错」；没错但出题人补了是「缺分支」；都没有是全对 */
export function treeVerdict(roots: readonly TreeNode[]): Exclude<PuzzleVerdict, ''> {
  if (roots.length && roots.every((r) => r.mark === 'bad')) return 'wrong';
  const has = (m: TreeMark, list: readonly TreeNode[]): boolean => list.some((n) => n.mark === m || has(m, n.kids ?? []));
  if (has('bad', roots)) return 'mixed';
  if (has('add', roots)) return 'partial';
  return 'ok';
}

/**
 * 检查、整理一棵答案树（网络上收到的）。返回整理好的树，或者中文原因。
 * marks：批改时可以带标记；作答时带了就去掉。
 */
export function checkAnswerTree(raw: unknown, pos: PuzzlePosition, opts: { marks: boolean; maxNodes?: number }): TreeNode[] | string {
  const max = opts.maxNodes ?? TREE_MAX_NODES;
  const taken = new Set([...pos.black, ...pos.white].map((p) => toCoord(p)));
  let count = 0;
  const walk = (list: unknown, depth: number, path: Set<string>): TreeNode[] | string => {
    if (!Array.isArray(list)) return '答案格式不对';
    const out: TreeNode[] = [];
    const here = new Set<string>();
    for (const item of list) {
      if (++count > max) return `最多 ${max} 手`;
      const o = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const p = typeof o.at === 'string' ? parseCoord(o.at) : null;
      if (!p) return '落子坐标不对';
      const at = toCoord(p).toLowerCase();
      if (taken.has(toCoord(p)) || path.has(at)) return `${toCoord(p)} 已经有子了`;
      if (here.has(at)) return `${toCoord(p)} 重复了`;
      here.add(at);
      const node: TreeNode = { at };
      if (opts.marks && (o.mark === 'ok' || o.mark === 'bad' || o.mark === 'add')) node.mark = o.mark;
      if (o.kids !== undefined) {
        const kids = walk(o.kids, depth + 1, new Set([...path, at]));
        if (typeof kids === 'string') return kids;
        if (kids.length) node.kids = kids;
      }
      out.push(node);
    }
    return out;
  };
  const roots = walk(raw, 0, new Set());
  if (typeof roots === 'string') return roots;
  if (!roots.length) return '先在棋盘上下第一手';
  return roots;
}

/** 批改的树只能在答案上加节点、打标记：答案里的每个节点都还在 */
export function keepsAnswer(answer: readonly TreeNode[], review: readonly TreeNode[]): boolean {
  return answer.every((a) => {
    const r = review.find((x) => x.at === a.at);
    return !!r && r.mark !== 'add' && keepsAnswer(a.kids ?? [], r.kids ?? []);
  });
}

/** 出题人补的节点下面也都是补的 */
export function addsAreLeaves(review: readonly TreeNode[], inAdd = false): boolean {
  return review.every((n) => (!inAdd || n.mark === 'add') && addsAreLeaves(n.kids ?? [], inAdd || n.mark === 'add'));
}

/** VCF 题能不能走这一手：能走返回 null，不能就返回原因 */
function refuseFour(judge: VcfJudge, side: Stone, p: Point): string | null {
  if (!judge.board.isEmpty(p.x, p.y)) return '这里已经有子了';
  if (side === 'black' && judge.rule.forbidden(judge.board, p.x, p.y, side)) return '是禁手';
  if (!judge.isFourMove(p, side)) return '不是冲四';
  if (judge.reply(p, side).defenderWon) return '对方已经有四，要先挡';
  return null;
}

/**
 * 把先手方的手按顺序回放：每手都要冲四，对方挡唯一的挡点；成五、活四、四四、抓禁就赢了。
 * 赢了以后只能再补成五的那一手。bad 是走不通的那一手和原因；won 是赢法，还没赢是空的。judge 会停在最后的局面。
 */
export function replayVcf(judge: VcfJudge, side: Stone, moves: readonly Point[]): { won: string; bad?: { index: number; why: string } } {
  let won = '';
  for (const [index, p] of moves.entries()) {
    if (won) {
      if (index === moves.length - 1 && judge.winsAt(p.x, p.y, side)) break;
      return { won: '', bad: { index, why: '已经赢了，这一手多余' } };
    }
    const why = refuseFour(judge, side, p);
    if (why) return { won: '', bad: { index, why } };
    const r = judge.reply(p, side);
    judge.board.place(p.x, p.y, side);
    if (r.attackerWon) won = r.reason ?? '赢了';
    else judge.board.place(r.block!.x, r.block!.y, otherStone(side));
  }
  return { won };
}

/** VCF 题自动判：返回对错和原因 */
export function judgeVcf(pos: PuzzlePosition, rule: PuzzleRule, side: Stone, moves: readonly Point[]): { ok: boolean; reason: string } {
  if (!moves.length) return { ok: false, reason: '没有落子' };
  const { won, bad } = replayVcf(vcfJudgeOf(pos, rule), side, moves);
  if (bad) return { ok: false, reason: `第 ${bad.index + 1} 手 ${toCoord(moves[bad.index]!)}：${bad.why}` };
  return won ? { ok: true, reason: won } : { ok: false, reason: '冲完还没赢' };
}
