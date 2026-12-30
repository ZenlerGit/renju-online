import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { cutLine, endsInFive, kidsAt, leafPaths, nodeStone, nodesOnPath, otherStone, ownFrom, parseCoord, playNode, positionCode, toCoord, toLeaf, withKids, type CustomPuzzle, type Point, type TreeMark, type TreeNode } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { IconAction, TrashIcon } from '../components/Study.tsx';
import { CodeButton } from './CodeButton.tsx';
import { puzzleStones, stoneName } from './parts.tsx';
import { useTip } from './Tip.tsx';

/**
 * VCT 答案树的棋盘：一次只看一个分支（从第一手到最后一手），分支里的手是带序号的棋子，题目的子没有序号。
 * 黑白轮流点着下，前进后退到哪一手都能改；看到哪一手，「＋ 白 N 新防点」就从哪一手另开一支；「＋ 新分支」从题目局面重新摆。
 * mode：answer 做题人摆；review 出题人批（新加的都算补的，只能改、删自己补的，能给每手打对错）；view 只看。
 */

export type TreeMode = 'answer' | 'review' | 'view';
const MARK_ICON: Record<TreeMark, string> = { ok: '✓', bad: '✗', add: '＋' };

const pointOf = (n: TreeNode): Point => parseCoord(n.at)!;
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
export const pathKey = (path: readonly number[]) => path.join('.');

/** line 是正在看的分支，n 是看到第几手；line 停在还有下一手的地方，就是正在加新防点或新分支（fresh） */
interface At {
  line: number[];
  n: number;
  fresh?: boolean;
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
  /** 出题人才有「局面代码」，只能复制 */
  copy?: boolean;
}) {
  const [{ line, n, fresh: restart }, setAt] = useState<At>(() => {
    const first = toLeaf(tree, []);
    return { line: first, n: mode === 'answer' ? first.length : 0 };
  });
  const [undo, setUndo] = useState<{ tree: TreeNode[]; at: At }[]>([]);
  const [msg, setMsg] = useState('');
  const [refused, showRefused] = useTip();
  const side = puzzle.side;
  const foe = otherStone(side);
  const edit = mode !== 'view' && !!onChange;
  const here = line.slice(0, n);
  const nodes = nodesOnPath(tree, line);
  const played = nodes.slice(0, n);
  const cur = played[n - 1];
  const next = nodes[n];
  const adding = kidsAt(tree, line).length > 0;
  const fresh = adding && !!restart;
  const base = puzzleStones(puzzle);
  const steps = played.map((x, i) => ({ ...pointOf(x), stone: nodeStone(i, side) }));
  const all = [...base, ...steps];
  const code = positionCode({ black: all.filter((s) => s.stone === 'black'), white: all.filter((s) => s.stone === 'white') });
  const ended = endsInFive({ black: base.filter((s) => s.stone === 'black'), white: base.filter((s) => s.stone === 'white') }, side, played);
  const aiHere = ai?.get(pathKey(here));
  /** 批改时答案里原有的手不能动 */
  const mine = (x: TreeNode | undefined) => mode === 'answer' || x?.mark === 'add';

  const show = (at: At) => {
    setMsg('');
    setAt(at);
  };
  const step = (to: number) => show(fresh ? { line: line.slice(0, to), n: to, fresh } : { line: adding ? toLeaf(tree, line) : line, n: to });
  const change = (t: TreeNode[], at: At, text = '') => {
    setUndo([...undo, { tree, at: { line, n, fresh: restart } }]);
    onChange!(t);
    setAt(at);
    setMsg(text);
  };
  const moveName = (i: number) => `${stoneName(nodeStone(i, side))} ${i + 1}`;

  const pick = (p: Point) => {
    const on = steps.findIndex((s) => same(s, p));
    if (on >= 0) return step(on + 1);
    if (base.some((s) => same(s, p))) return;
    const at = toCoord(p).toLowerCase();
    const known = kidsAt(tree, here).some((k) => k.at === at);
    if (!known && (!edit || ended)) return;
    if (!known && next && !mine(next)) return showRefused(n % 2 ? { title: '这手不能改', text: `要补防法，先点「＋ ${moveName(n)} 新防点」` } : { title: '这手不能改', text: `${moveName(n)} 是答案里的` });
    if (known && fresh) return show({ line: [...here, kidsAt(tree, here).findIndex((k) => k.at === at)], n: n + 1, fresh });
    const r = playNode(tree, line, n, { at, ...(mode === 'review' ? { mark: 'add' as const } : {}) });
    if (known) return show({ line: r.line, n: n + 1 });
    change(r.tree, { line: r.line, n: n + 1 }, next ? `${moveName(n)} 改到 ${at.toUpperCase()}，后面的手去掉了` : '');
  };

  // 加新防点的那一手：轮到防守方且后面有手就是下一手，否则是最近下过的防守手
  const target = n % 2 ? (next || adding ? n : n - 2) : n - 1;
  const canCutHere = edit && !!cur && mine(cur) && !adding && ownFrom(tree, line) <= n - 1;
  const setMark = (m: 'ok' | 'bad') =>
    change(withKids(tree, here.slice(0, -1), (list) => list.map((x, j) => (j === here[n - 1] ? { ...x, mark: x.mark === m ? undefined : m } : x))), { line, n });

  const removeLine = (p: number[], i: number) => {
    const t = cutLine(tree, p, mode === 'answer' ? 0 : nodesOnPath(tree, p).findIndex((x) => x.mark === 'add'));
    const left = leafPaths(t);
    const to = left[Math.min(i, left.length - 1)] ?? [];
    change(t, { line: to, n: to.length });
  };

  const hints = [
    ...(adding && !fresh ? kidsAt(tree, line).map((k) => ({ ...pointOf(k), rank: 1, text: '已' })) : []),
    ...(aiHere?.points.filter((p) => !(next && same(pointOf(next), p)) && !adding).map((p) => ({ ...p, rank: 2, text: 'AI' })) ?? []),
  ];
  const tip = adding && !fresh
    ? `点 ${moveName(n)} 的新防点`
    : ended
      ? `${stoneName(nodeStone(n - 1, side))}连五，这个分支摆完了`
      : next
        ? edit && mine(next)
          ? `▶ 看下一手；点棋盘可以改 ${moveName(n)}`
          : '▶ 看下一手'
        : edit
          ? `轮到 ${moveName(n)}`
          : '这个分支到头了';

  return (
    <div class="stack" style={{ gap: '8px' }}>
      <Board stones={all} onPick={pick} onBack={n ? () => step(n - 1) : undefined} showNumbers numberFrom={base.length} hints={hints} hideLastMark={!steps.length} />
      {refused}
      <div class="pz-note" aria-live="polite">
        {msg || tip}
        {aiHere ? <div class="small">AI：{aiHere.text}</div> : null}
      </div>
      <div class="study-nav has-tools pz-tree-nav">
        <button type="button" class="btn" aria-label="回到开头" disabled={!n} onClick={() => step(0)}>⏮</button>
        <button type="button" class="btn big" aria-label="上一手" disabled={!n} onClick={() => step(n - 1)}>◀</button>
        <button type="button" class="btn big" aria-label="下一手" disabled={!next} onClick={() => step(n + 1)}>▶</button>
        <button type="button" class="btn" aria-label="到最后一手" disabled={!next} onClick={() => step(line.length)}>⏭</button>
        {edit ? (
          <button
            type="button"
            class="btn"
            aria-label="撤销"
            disabled={!undo.length}
            onClick={() => {
              const last = undo[undo.length - 1]!;
              setUndo(undo.slice(0, -1));
              onChange!(last.tree);
              show(last.at);
            }}
          >
            ↶
          </button>
        ) : null}
        {edit ? <IconAction label="删这手" title="删掉这手和它后面的" disabled={!canCutHere} onClick={() => change(cutLine(tree, line, n - 1), { line: line.slice(0, n - 1), n: n - 1 })} icon={<TrashIcon />} /> : null}
        {canCopy ? <CodeButton key={code} code={code} /> : null}
      </div>
      {mode === 'review' && cur && cur.mark !== 'add' ? (
        <div class="pz-row">
          <button type="button" class={`btn pz-verdict ok${cur.mark === 'ok' ? ' on' : ''}`} aria-pressed={cur.mark === 'ok'} onClick={() => setMark('ok')}>✓ 这手对</button>
          <button type="button" class={`btn pz-verdict bad${cur.mark === 'bad' ? ' on' : ''}`} aria-pressed={cur.mark === 'bad'} onClick={() => setMark('bad')}>✗ 这手错</button>
        </div>
      ) : null}
      {edit ? (
        <div class="pz-row">
          <button type="button" class="btn" disabled={target < 1 || adding} onClick={() => show({ line: line.slice(0, target), n: target })}>
            ＋ {target < 1 ? stoneName(foe) : moveName(target)} 新防点
          </button>
          <button type="button" class="btn" disabled={!tree.length || (fresh && !n)} onClick={() => show({ line: [], n: 0, fresh: true })}>＋ 新分支</button>
        </div>
      ) : null}
      <Lines tree={tree} side={side} at={{ line, n }} adding={adding} onGo={(p, to) => show({ line: p, n: to })} canRemove={(p) => edit && nodesOnPath(tree, p).some(mine)} onRemove={removeLine} onCancel={() => show({ line: toLeaf(tree, line), n })} />
    </div>
  );
}

/** 一个分支一行：点名字看到最后一手，点哪一手就停在哪一手，× 删掉它。和上一行一样的手颜色淡 */
function Lines({ tree, side, at, adding, onGo, canRemove, onRemove, onCancel }: {
  tree: TreeNode[];
  side: CustomPuzzle['side'];
  at: At;
  adding: boolean;
  onGo: (p: number[], n: number) => void;
  canRemove: (p: number[]) => boolean;
  onRemove: (p: number[], i: number) => void;
  onCancel: () => void;
}) {
  const lines = leafPaths(tree);
  if (!lines.length) return null;
  const now = pathKey(at.line);
  /** 正在加的分支排在同一个分岔的最后 */
  const slot = adding ? lines.map((p) => at.line.every((x, i) => p[i] === x)).lastIndexOf(true) : -1;
  const stepClass = (x: TreeNode, d: number) => `pz-tree-step ${nodeStone(d, side)}${x.mark ? ` ${x.mark}` : ''}`;
  const text = (x: TreeNode, d: number) => (
    <>
      <i>{d + 1}</i>{x.at.toUpperCase()}
      {x.mark ? <b>{MARK_ICON[x.mark]}</b> : null}
    </>
  );
  return (
    <div class="card pz-tree" role="list" aria-label="所有分支">
      {lines.map((p, i) => {
        const prev = lines[i - 1];
        const from = prev ? p.findIndex((x, d) => prev[d] !== x) : 0;
        const on = !adding && pathKey(p) === now;
        return (
          <Fragment key={pathKey(p)}>
            <div role="listitem" class={`pz-tree-row${on ? ' on' : ''}`}>
              <div class="pz-tree-line">
                <button type="button" class="pz-tree-name" aria-pressed={on} onClick={() => onGo(p, p.length)}>分支 {adding && i > slot ? i + 2 : i + 1}</button>
                {nodesOnPath(tree, p).map((x, d) => (
                  <button key={d} type="button" class={`${stepClass(x, d)}${d < from ? ' same' : ''}${on && d === at.n - 1 ? ' now' : ''}`} onClick={() => onGo(p, d + 1)}>{text(x, d)}</button>
                ))}
              </div>
              {canRemove(p) ? <button type="button" class="pz-tree-x" aria-label={`删掉分支 ${i + 1}`} onClick={() => onRemove(p, i)}>×</button> : null}
            </div>
            {i === slot ? (
              <div role="listitem" class="pz-tree-row on">
                <div class="pz-tree-line">
                  <b class="pz-tree-name">分支 {i + 2}</b>
                  {nodesOnPath(tree, at.line).map((x, d) => <span key={d} class={`${stepClass(x, d)} same`}>{text(x, d)}</span>)}
                  <span class={`pz-tree-step ${nodeStone(at.n, side)}`}><i>{at.n + 1}</i>？</span>
                </div>
                <button type="button" class="pz-tree-x" aria-label="不加了" onClick={onCancel}>×</button>
              </div>
            ) : null}
          </Fragment>
        );
      })}
    </div>
  );
}
