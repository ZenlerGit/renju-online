import { useRef, useState } from 'preact/hooks';
import { SingleTip } from '../components/SingleTip.tsx';
import { endsInFive, nodeStone, parseCoord, toCoord, type CustomPuzzle, type Point, type Position, type TreeNode } from '@renju/core';
import { engineCandidates, engineUsable } from '../engine/analyze.ts';
import { loadSite } from '../site.ts';
import { puzzleStones } from './parts.tsx';
import { pathKey } from './TreeBoard.tsx';

export type AiResult = { points: Point[]; text: string };

/** 每个局面最多算几秒：整棵树要扫很多个局面 */
const SECONDS_EACH = 4;
/** 防守方的局面给 AI 列几个防点 */
const DEFENCES = 5;

/** 题目的子加上这条路上的手；轮到谁按路线长度定 */
function positionAt(puzzle: CustomPuzzle, line: readonly TreeNode[]): Position {
  const stones = [...puzzleStones(puzzle), ...line.map((n, i) => ({ ...parseCoord(n.at)!, stone: nodeStone(i, puzzle.side) }))];
  return { rule: puzzle.rule, stones: stones.map(({ x, y, stone }) => ({ x, y, stone })), toMove: nodeStone(line.length, puzzle.side) };
}

/** 整棵树里每个局面：路线和这个局面之前的手 */
function positions(tree: readonly TreeNode[]): { path: number[]; line: TreeNode[]; kids: readonly TreeNode[] }[] {
  const out: { path: number[]; line: TreeNode[]; kids: readonly TreeNode[] }[] = [{ path: [], line: [], kids: tree }];
  const walk = (list: readonly TreeNode[], path: number[], line: TreeNode[]) =>
    list.forEach((n, i) => {
      const p = [...path, i];
      const l = [...line, n];
      out.push({ path: p, line: l, kids: n.kids ?? [] });
      walk(n.kids ?? [], p, l);
    });
  walk(tree, [], []);
  return out;
}

/**
 * 出题人批改时点了才扫：用出题人自己设备上的引擎（不找服务器代算），一个局面一个局面算。
 * 轮到防守方：列出 AI 看到的防点，没摆的在棋盘上标「AI」；轮到进攻方：说一句还能不能赢
 */
export function AiScan({ puzzle, tree, onResult }: { puzzle: CustomPuzzle; tree: TreeNode[]; onResult: (r: Map<string, AiResult>) => void }) {
  const [state, setState] = useState<{ done: number; total: number; text: string } | null>(null);
  const stop = useRef<AbortController | null>(null);
  const rule = puzzle.rule;

  if (!engineUsable(rule)) return <div class="pz-note small muted">这台设备用不了 AI 引擎，可以复制局面代码到别处分析</div>;

  const run = async () => {
    const ctl = new AbortController();
    stop.current = ctl;
    const all = positions(tree);
    const nodes = (await loadSite()).bots.analysisNodes;
    const found = new Map<string, AiResult>();
    const base = puzzleStones(puzzle);
    const start = { black: base.filter((x) => x.stone === 'black'), white: base.filter((x) => x.stone === 'white') };
    for (let i = 0; i < all.length && !ctl.signal.aborted; i++) {
      setState({ done: i, total: all.length, text: '' });
      const { path, line, kids } = all[i]!;
      // 已经连五的局面不用算
      if (endsInFive(start, puzzle.side, line)) continue;
      const defending = line.length % 2 === 1;
      const cands = await engineCandidates(rule, positionAt(puzzle, line), { nodes, maxSeconds: SECONDS_EACH, nbest: defending ? DEFENCES : 1, signal: ctl.signal, tag: '自己出题·批改扫描', source: 'room' });
      if (ctl.signal.aborted) break;
      const has = (p: Point) => kids.some((n) => n.at === toCoord(p).toLowerCase());
      if (defending) {
        const miss = cands.map((c) => c.move).filter((p) => !has(p));
        const text = !cands.length
          ? '没算出结果'
          : miss.length
            ? `还可以防 ${miss.map((p) => toCoord(p)).join('、')}（棋盘上标 AI 的点）`
            : 'AI 看到的防法都摆了';
        found.set(pathKey(path), { points: miss, text });
      } else {
        const c = cands[0];
        const text = !c ? '没算出结果' : c.mate !== undefined && c.mate > 0 ? `进攻方还能赢，AI 下 ${toCoord(c.move)}` : `AI 没算出进攻方必胜（AI 下 ${toCoord(c.move)}）`;
        found.set(pathKey(path), { points: c && !has(c.move) ? [c.move] : [], text });
      }
      onResult(new Map(found));
    }
    stop.current = null;
    const total = all.length;
    setState({ done: total, total, text: `${ctl.signal.aborted ? '已停止' : '扫完了'}。点到每一手能看 AI 的说法` });
  };

  const running = !!stop.current;
  return (
    <div class="pz-row pz-wrap">
      {running ? (
        <button type="button" class="btn" onClick={() => stop.current?.abort()}>停止扫描</button>
      ) : (
        <button type="button" class="btn" onClick={() => void run()}>AI 扫一遍（用本机算）</button>
      )}
      {state ? <span class="small muted">{state.text || `正在算第 ${state.done + 1} / ${state.total} 个局面…`}</span> : null}
      <SingleTip />
    </div>
  );
}
