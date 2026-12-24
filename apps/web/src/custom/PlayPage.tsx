import { useEffect, useState } from 'preact/hooks';
import { movesFromString, movesToString, type CustomPuzzle, type Point, type PuzzleAnswer } from '@renju/core';
import { Link } from 'wouter-preact';
import { Board } from '../components/Board.tsx';
import { NickDialog } from '../components/NicknameGate.tsx';
import { dropFromWrongBook, loadPuzzleProgress, markPuzzleSolved, putInWrongBook, updatePuzzleProgress } from '../endgame/progress.ts';
import { hasChosenNickname } from '../identity.ts';
import { getMode } from '../mode.ts';
import { goBack } from '../nav.ts';
import { useSite } from '../site.ts';
import { getPuzzle, PuzzleError, rememberDone, sendAnswer } from './api.ts';
import { CodeButton } from './CodeButton.tsx';
import { FunPlay } from './FunPlay.tsx';
import { VctPlay } from './VctPages.tsx';
import { bookInfo, Empty, LikeButton, ownSteps, PageHead, puzzleCode, puzzleStones, ruleName, sideName, stoneName } from './parts.tsx';

/** 做题：VCF 题按顺序点自己一方的棋，交上去当场判；VCT 题摆整棵树，等出题人批改 */
export function PlayPage({ id }: { id: string }) {
  const site = useSite();
  const limits = site.customPuzzle;
  const [data, setData] = useState<{ puzzle: CustomPuzzle; answers: PuzzleAnswer[] } | null>(null);
  const [moves, setMoves] = useState<Point[]>([]);
  const [inBook, setInBook] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);

  const load = async () => {
    try {
      const d = await getPuzzle(id);
      setData(d);
      if (d.answers[0]) rememberDone(id, d.answers[0].verdict);
      document.title = `${d.puzzle.title} · 群弈五子棋`;
      return d;
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
      setErr(e.message);
    }
  };
  useEffect(() => {
    setData(null);
    setMoves([]);
    setErr('');
    void load();
    void loadPuzzleProgress().then((p) => setInBook(p.wrong.some((x) => x.id === `p:${id}`)));
  }, [id]);

  const back = () => goBack(getMode(site) === 'simple' ? '/' : '/plaza');
  if (!data) {
    return (
      <div class="page">
        <PageHead title="题目" onBack={back} />
        <Empty text={err || '加载中…'} />
      </div>
    );
  }

  const { puzzle, answers } = data;
  if (puzzle.board) return <FunPlay puzzle={puzzle} onBack={back} />;
  const toggleBook = async () => {
    await updatePuzzleProgress((p) => (inBook ? dropFromWrongBook(p, `p:${id}`) : putInWrongBook(p, bookInfo(puzzle), { added: true })));
    setInBook(!inBook);
  };
  const bookButton = <button type="button" class="btn" aria-pressed={inBook} onClick={() => void toggleBook()}>{inBook ? '✓ 错题本' : '＋ 错题本'}</button>;
  if (puzzle.kind === 'vct') {
    return (
      <div class="page">
        <PageHead title={puzzle.title} onBack={back}>
          <LikeButton p={puzzle} />
        </PageHead>
        <div class="pz-body">
          <VctPlay puzzle={puzzle} answers={answers} tries={limits.triesPerPuzzle} onDone={load} />
          <div class="pz-row">{puzzle.mine ? <Link href={`/p/${id}/answers`} class="btn btn-accent">看答案</Link> : bookButton}</div>
        </div>
      </div>
    );
  }
  const last = answers[0];
  /** 现在为什么不能作答；能作答是空的 */
  const closed = puzzle.mine
    ? '这是你出的题'
    : last?.verdict === ''
      ? '已提交，等出题人批改'
      : last?.verdict === 'ok'
        ? '答对了！'
        : puzzle.status !== 'open'
          ? '这道题已下架，不能再作答'
          : answers.length >= limits.triesPerPuzzle
            ? `已经交了 ${answers.length} 次，不能再交了`
            : '';
  const base = puzzleStones(puzzle);
  const shown = closed && last ? movesFromString(last.moves) : moves;
  const me = stoneName(puzzle.side);

  const pick = (p: Point) => {
    if (moves.length >= limits.maxMoves || [...base, ...moves].some((s) => s.x === p.x && s.y === p.y)) return;
    setErr('');
    setMoves([...moves, p]);
  };
  const submit = async () => {
    if (!hasChosenNickname()) return setNaming(true);
    setBusy(true);
    setErr('');
    try {
      await sendAnswer(id, { moves: movesToString(moves) });
      setMoves([]);
      // VCF 当场判：错了进错题本，对了标「已解开」
      const v = (await load())?.answers[0]?.verdict;
      if (v) await updatePuzzleProgress((p) => (v === 'ok' ? markPuzzleSolved(p, `p:${id}`) : putInWrongBook(p, bookInfo(puzzle), {})));
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
      setErr(e.message);
    }
    setBusy(false);
  };
  return (
    <div class="page">
      <PageHead title={puzzle.title} onBack={back}>
        <LikeButton p={puzzle} />
      </PageHead>
      <div class="pz-body">
        <div class="pz-note">
          出题人 <b>{puzzle.author}</b> · <b>VCF</b> · <b>{sideName(puzzle.side)}</b> · <b>{ruleName(puzzle.rule)}</b>
          {puzzle.note ? <div>{puzzle.note}</div> : null}
        </div>
        <Board stones={base} onPick={closed ? undefined : pick} aiLine={ownSteps(shown, puzzle.side)} hideLastMark />
        <div class="pz-note" aria-live="polite">
          {closed ? <b>{closed}</b> : moves.length ? <>已点 <b>{moves.length} 手</b></> : <>VCF：每手都要冲四。按顺序点{me}棋：{me} 1、{me} 2……对方怎么挡不用摆，系统自动挡</>}
          {last?.verdict === 'wrong' ? <div class="small">上一次没对：{last.note || '错'}</div> : null}
        </div>
        {closed ? null : (
          <div class="pz-row">
            <button type="button" class="btn" disabled={!moves.length} onClick={() => setMoves(moves.slice(0, -1))}>‹ 撤回</button>
            <button type="button" class="btn" disabled={!moves.length} onClick={() => setMoves([])}>清空</button>
          </div>
        )}
        {err ? <div class="pz-err" role="alert">{err}</div> : null}
        <div class="pz-row">
          {puzzle.mine ? <CodeButton code={puzzleCode(puzzle)} /> : null}
          {puzzle.mine ? (
            <Link href={`/p/${id}/answers`} class="btn btn-accent">看答案</Link>
          ) : (
            <>
              {bookButton}
              {last?.verdict ? <Link href={`/p/${id}/result/${last.id}`} class={`btn${closed ? ' btn-accent' : ''}`}>看批改</Link> : null}
              {closed ? null : <button type="button" class="btn btn-accent" disabled={!moves.length || busy} onClick={() => void submit()}>{busy ? '正在提交…' : '提交答案'}</button>}
            </>
          )}
        </div>
      </div>
      {naming ? (
        <NickDialog
          onDone={() => {
            setNaming(false);
            void submit();
          }}
        />
      ) : null}
    </div>
  );
}
