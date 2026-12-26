import { useState } from 'preact/hooks';
import { otherStone, stripMarks, treeVerdict, type CustomPuzzle, type PuzzleAnswer, type TreeNode } from '@renju/core';
import { Link } from 'wouter-preact';
import { NickDialog } from '../components/NicknameGate.tsx';
import { hasChosenNickname } from '../identity.ts';
import { editAnswer, getLocal, PuzzleError, rememberDone, reviewTree, saveDraft, sendAnswer } from './api.ts';
import { AiScan, type AiResult } from './AiScan.tsx';
import { TreeBoard } from './TreeBoard.tsx';
import { ruleName, sideName, stoneName, TagView, VERDICT_TAG } from './parts.tsx';

/** 答案、批改存的是 JSON 的树；读坏了当空树 */
export function readTree(text: string): TreeNode[] {
  try {
    const t = JSON.parse(text) as unknown;
    return Array.isArray(t) ? (t as TreeNode[]) : [];
  } catch {
    return [];
  }
}

const RESULT_TEXT: Record<Exclude<PuzzleAnswer['verdict'], ''>, string> = {
  ok: '全对',
  partial: '对，但少了分支（出题人补的标 ＋）',
  mixed: '有的分支错了（标 ✗ 的）',
  wrong: '第一手就错了',
};

/** 做 VCT 题：自己摆进攻方的每一手和对方的每种防法，交一整棵树；出题人点开之前都能改 */
export function VctPlay({ puzzle, answers, tries, onDone }: { puzzle: CustomPuzzle; answers: PuzzleAnswer[]; tries: number; onDone: () => Promise<unknown> }) {
  const last = answers[0];
  /** 草稿只接着同一份答案的同一个状态用 */
  const from = last ? `${last.id}:${last.verdict}` : '';
  const [tree, setTree] = useState<TreeNode[] | null>(() => {
    const d = getLocal().drafts[puzzle.id];
    return d?.from === from ? d.tree : null;
  });
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  const me = stoneName(puzzle.side);

  const closed = puzzle.mine
    ? '这是你出的题'
    : last?.verdict === ''
      ? last.opened
        ? '出题人已查看，等批改'
        : '已提交，等出题人批改；出题人点开之前还能改'
      : last?.verdict === 'ok'
        ? '已经全对了'
        : puzzle.status !== 'open'
          ? '这道题已下架，不能再作答'
          : answers.length >= tries
            ? `已经交了 ${answers.length} 次，不能再交了`
            : '';
  const working = editing || !closed;
  // 再答一次从出题人批过的树开始（补的分支变成自己的，标记去掉）
  const start = (): TreeNode[] => (last?.verdict && last.line ? stripMarks(readTree(last.line)) : []);
  const shown = working ? (tree ?? start()) : last ? readTree(last.verdict ? last.line || last.moves : last.moves) : [];

  const put = (t: TreeNode[] | null) => {
    setTree(t);
    saveDraft(puzzle.id, from, t);
  };

  const submit = async () => {
    if (!hasChosenNickname()) return setNaming(true);
    setBusy(true);
    setErr('');
    try {
      if (editing && last) await editAnswer(last.id, shown);
      else await sendAnswer(puzzle.id, { tree: shown });
      rememberDone(puzzle.id, '');
      put(null);
      setEditing(false);
      await onDone();
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
      setErr(e.message);
    }
    setBusy(false);
  };

  return (
    <>
      <div class="pz-note">
        出题人 <b>{puzzle.author}</b> · <b>VCT</b> · <b>{sideName(puzzle.side)}</b> · <b>{ruleName(puzzle.rule)}</b>
        {puzzle.note ? <div>{puzzle.note}</div> : null}
        {working ? <div class="small muted">黑白轮流下，下到{me}连五是一个变化；{stoneName(otherStone(puzzle.side))}还能防别处，就加新防点再摆。</div> : null}
      </div>
      <TreeBoard key={working ? 'edit' : 'view'} puzzle={puzzle} tree={shown} mode={working ? 'answer' : 'view'} onChange={put} copy={puzzle.mine} />
      {closed && !editing ? <div class="pz-note"><b>{closed}</b>{last?.verdict ? <> · <TagView tag={VERDICT_TAG[last.verdict]} /></> : null}</div> : null}
      {err ? <div class="pz-err" role="alert">{err}</div> : null}
      <div class="pz-row">
        {last?.verdict === '' && !last.opened && !editing && !puzzle.mine ? (
          <button type="button" class="btn" onClick={() => (put(tree ?? readTree(last.moves)), setEditing(true))}>修改答案</button>
        ) : null}
        {editing ? <button type="button" class="btn" onClick={() => (put(null), setEditing(false))}>不改了</button> : null}
        {last?.verdict ? <Link href={`/p/${puzzle.id}/result/${last.id}`} class={`btn${closed ? ' btn-accent' : ''}`}>看批改</Link> : null}
        {working ? (
          <button type="button" class="btn btn-accent" disabled={!shown.length || busy} onClick={() => void submit()}>
            {busy ? '正在提交…' : editing ? '提交修改' : '提交答案'}
          </button>
        ) : null}
      </div>
      {naming ? (
        <NickDialog
          onDone={() => {
            setNaming(false);
            void submit();
          }}
        />
      ) : null}
    </>
  );
}

/** 批 VCT 答案：每手可以打 ✓ ✗，少的防法直接补上（标 ＋）；结果按标记定。AI 扫描只在点了才用本机算 */
export function VctReview({ puzzle, answer, onSent }: { puzzle: CustomPuzzle; answer: PuzzleAnswer; onSent: () => void }) {
  const [tree, setTree] = useState<TreeNode[]>(() => readTree(answer.moves));
  const [ai, setAi] = useState<Map<string, AiResult>>(new Map());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const verdict = treeVerdict(tree);
  const send = async () => {
    setBusy(true);
    try {
      await reviewTree(answer.id, tree);
      onSent();
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
      setErr(e.message);
      setBusy(false);
    }
  };
  return (
    <>
      <div class="pz-note">
        哪手不对就点「✗ 这手错」；少了防法，就加新防点补上。
      </div>
      <TreeBoard puzzle={puzzle} tree={tree} mode="review" onChange={setTree} ai={ai} copy />
      <AiScan puzzle={puzzle} tree={tree} onResult={setAi} />
      <div class="pz-note">
        结果：<TagView tag={VERDICT_TAG[verdict]} /> <span class="small muted">（按标记自动定：第一手错是错，别处有 ✗ 是有分支错，补了分支是缺分支）</span>
      </div>
      {err ? <div class="pz-err" role="alert">{err}</div> : null}
      <button type="button" class="btn btn-accent btn-block" disabled={busy} onClick={() => void send()}>
        {busy ? '正在发送…' : `发给${answer.nickname}`}
      </button>
    </>
  );
}

/** 看 VCT 批改结果：批过的树，✓ ✗ ＋ 都在分支列表里 */
export function VctResult({ puzzle, answer }: { puzzle: CustomPuzzle; answer: PuzzleAnswer }) {
  const tree = readTree(answer.verdict ? answer.line || answer.moves : answer.moves);
  return (
    <>
      {answer.verdict ? <div class="pz-note"><b>{RESULT_TEXT[answer.verdict]}</b></div> : <div class="pz-note">{answer.opened ? '出题人看过了，还没批完' : '还没批改'}</div>}
      <TreeBoard puzzle={puzzle} tree={tree} mode="view" copy={puzzle.mine} />
    </>
  );
}
