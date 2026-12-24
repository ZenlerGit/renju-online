import { useState } from 'preact/hooks';
import { endsInFive, leafPaths, nodeStone, nodesOnPath, parseCoord, positionCode, toCoord, type CustomPuzzle, type Point, type TreeMark, type TreeNode } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { copyText } from '../components/Invite.tsx';
import { puzzleStones, stoneName } from './parts.tsx';

/**
 * VCT 答案树的棋盘：题目局面是真棋子，当前这条路上的手是悬浮的序号块（黑白两色），
 * 下一手的几种走法用字母圈标在棋盘上，点字母进那一支，点空点加一支。
 * mode：answer 做题人摆；review 出题人批（新加的都算补的，只能删自己补的，能给每手打对错）；view 只看。
 */

export type TreeMode = 'answer' | 'review' | 'view';
export const MARK_ICON: Record<TreeMark, string> = { ok: '✓', bad: '✗', add: '＋' };
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const pointOf = (n: TreeNode): Point => parseCoord(n.at)!;
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
export const pathKey = (path: readonly number[]) => path.join('.');

/** 换掉 path 指的那个节点的子节点列表（path 为空是根） */
function withKids(roots: readonly TreeNode[], path: readonly number[], f: (kids: TreeNode[]) => TreeNode[]): TreeNode[] {
  if (!path.length) return f([...roots]);
  return roots.map((n, i) => (i === path[0] ? { ...n, kids: withKids(n.kids ?? [], path.slice(1), f) } : n));
}

/** 一条路线上的手：画在棋盘上的样子 */
export function pathSteps(roots: readonly TreeNode[], path: readonly number[], side: CustomPuzzle['side']) {
  return nodesOnPath(roots, path).map((n, i) => ({ ...pointOf(n), stone: nodeStone(i, side), label: String(i + 1) }));
}

/** 局面代码：题目的子加上这条路上的手 */
export function pathCode(puzzle: CustomPuzzle, roots: readonly TreeNode[], path: readonly number[]): string {
  const all = [...puzzleStones(puzzle), ...pathSteps(roots, path, puzzle.side)];
  return positionCode({ black: all.filter((s) => s.stone === 'black'), white: all.filter((s) => s.stone === 'white') });
}

export function TreeBoard({
  puzzle,
  tree,
  mode,
  onChange,
  ai,
  copy: canCopy = false,
}: {
  puzzle: CustomPuzzle;
  tree: TreeNode[];
  mode: TreeMode;
  onChange?: (t: TreeNode[]) => void;
  /** AI 扫过的结果：按路线（pathKey）放 AI 提的点和一句话 */
  ai?: Map<string, { points: Point[]; text: string }>;
  /** 出题人才有「复制局面代码」 */
  copy?: boolean;
}) {
  const [path, setPath] = useState<number[]>([]);
  const [msg, setMsg] = useState('');
  const side = puzzle.side;
  const nodes = nodesOnPath(tree, path);
  const here = nodes.length === path.length ? path : path.slice(0, nodes.length);
  const cur = nodes[nodes.length - 1];
  const kids = cur ? (cur.kids ?? []) : tree;
  const toMove = nodeStone(here.length, side);
  const attacking = here.length % 2 === 0;
  const base = puzzleStones(puzzle);
  const steps = pathSteps(tree, here, side);
  const edit = mode !== 'view' && !!onChange;
  const aiHere = ai?.get(pathKey(here));
  const ended = endsInFive({ black: base.filter((s) => s.stone === 'black'), white: base.filter((s) => s.stone === 'white') }, side, nodes);

  const go = (p: number[]) => {
    setMsg('');
    setPath(p);
  };
  const pick = (p: Point) => {
    setMsg('');
    const onPath = steps.findIndex((s) => same(s, p));
    if (onPath >= 0) return go(here.slice(0, onPath + 1));
    if (base.some((s) => same(s, p))) return;
    const k = kids.findIndex((n) => same(pointOf(n), p));
    if (k >= 0) return go([...here, k]);
    if (!edit || ended) return;
    if (attacking && kids.length) return setMsg(`这里已经下了 ${kids[0]!.at.toUpperCase()}，要换先点它再「删掉这手」`);
    const node: TreeNode = { at: toCoord(p).toLowerCase(), ...(mode === 'review' ? { mark: 'add' as const } : {}) };
    onChange!(withKids(tree, here, (list) => [...list, node]));
    go([...here, kids.length]);
  };
  const canDelete = edit && !!cur && (mode === 'answer' || cur.mark === 'add');
  const remove = () => {
    const parent = here.slice(0, -1);
    const i = here[here.length - 1]!;
    onChange!(withKids(tree, parent, (list) => list.filter((_, j) => j !== i)));
    go(parent);
  };
  const setMark = (m: 'ok' | 'bad') => {
    const parent = here.slice(0, -1);
    const i = here[here.length - 1]!;
    onChange!(withKids(tree, parent, (list) => list.map((n, j) => (j === i ? { ...n, mark: n.mark === m ? undefined : m } : n))));
  };
  const copy = async () => {
    const code = pathCode(puzzle, tree, here);
    setMsg((await copyText(code)) ? `局面代码已复制：${code}` : code);
  };

  const hints = [
    ...kids.map((n, i) => ({ ...pointOf(n), rank: 1, text: attacking ? '▶' : LETTERS[i] ?? '?' })),
    ...(aiHere?.points.filter((p) => !kids.some((n) => same(pointOf(n), p))).map((p) => ({ ...p, rank: 2, text: 'AI' })) ?? []),
  ];
  const who = stoneName(toMove);
  const tip = ended
    ? `${stoneName(nodeStone(here.length - 1, side))}连五，这一支到头了`
    : !edit
    ? kids.length
      ? attacking
        ? `点 ▶ 看${who}下一手`
        : `${who}有 ${kids.length} 种防法，点字母看`
      : '这一支到头了'
    : attacking
      ? kids.length
        ? `${who}这里下 ${kids[0]!.at.toUpperCase()}，点 ▶ 接着看`
        : `轮到${who}：点一个点下这一手`
      : `${who}怎么防：每种防法点一个点，一种一种往下摆（已有 ${kids.length} 种）`;

  return (
    <div class="stack" style={{ gap: '8px' }}>
      <Board stones={base} onPick={pick} aiLine={steps} hints={hints} hideLastMark />
      <div class="pz-note" aria-live="polite">
        {msg || tip}
        {aiHere ? <div class="small">AI：{aiHere.text}</div> : null}
      </div>
      <div class="pz-row pz-wrap">
        <button type="button" class="btn" disabled={!here.length} onClick={() => go(here.slice(0, -1))}>‹ 退一手</button>
        <button type="button" class="btn" disabled={!here.length} onClick={() => go([])}>回到开头</button>
        {canDelete ? <button type="button" class="btn" onClick={remove}>删掉这手</button> : null}
        {mode === 'review' && cur && cur.mark !== 'add' ? (
          <>
            <button type="button" class={`btn pz-verdict ok${cur.mark === 'ok' ? ' on' : ''}`} aria-pressed={cur.mark === 'ok'} onClick={() => setMark('ok')}>✓ 这手对</button>
            <button type="button" class={`btn pz-verdict bad${cur.mark === 'bad' ? ' on' : ''}`} aria-pressed={cur.mark === 'bad'} onClick={() => setMark('bad')}>✗ 这手错</button>
          </>
        ) : null}
        {canCopy ? <button type="button" class="btn" onClick={() => void copy()}>复制局面代码</button> : null}
      </div>
      <TreeOutline tree={tree} side={side} path={here} onGo={go} />
    </div>
  );
}

/** 所有分支一行一条：点一行就跳到那一支的最后一手 */
export function TreeOutline({ tree, side, path, onGo }: { tree: TreeNode[]; side: CustomPuzzle['side']; path: readonly number[]; onGo: (p: number[]) => void }) {
  const lines = leafPaths(tree);
  if (!lines.length) return null;
  const at = pathKey(path);
  return (
    <div class="card pz-tree" role="list" aria-label="所有分支">
      <div class="tiny muted">共 {lines.length} 支</div>
      {lines.map((p) => {
        const ns = nodesOnPath(tree, p);
        const k = pathKey(p);
        return (
          <button key={k} type="button" role="listitem" class={`pz-tree-line${k.startsWith(at) && at ? ' on' : ''}`} onClick={() => onGo(p)}>
            {ns.map((n, i) => (
              <span key={i} class={`pz-tree-step ${nodeStone(i, side)}${n.mark ? ` ${n.mark}` : ''}`}>
                {i + 1}{n.at.toUpperCase()}
                {n.mark ? <b>{MARK_ICON[n.mark]}</b> : null}
              </span>
            ))}
          </button>
        );
      })}
    </div>
  );
}
