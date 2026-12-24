import { useEffect, useState } from 'preact/hooks';
import { movesFromString, type CustomPuzzle, type PuzzleAnswer } from '@renju/core';
import { Link } from 'wouter-preact';
import { Board } from '../components/Board.tsx';
import { markPuzzleSolved, putInWrongBook, updatePuzzleProgress } from '../endgame/progress.ts';
import { goBack } from '../nav.ts';
import { getAnswer, markSeen, rememberDone } from './api.ts';
import { VctResult } from './VctPages.tsx';
import { bookInfo, Empty, LikeButton, lineStones, ownSteps, PageHead, puzzleStones, TagView, timeText, VERDICT_TAG } from './parts.tsx';

/** 一份答案和它的批改：做题人和出题人都能看 */
export function ResultPage({ id, aid }: { id: string; aid: string }) {
  const [data, setData] = useState<{ puzzle: CustomPuzzle; answer: PuzzleAnswer } | null>(null);
  const [view, setView] = useState<'own' | 'line'>('own');
  const [at, setAt] = useState(0);
  const [err, setErr] = useState('');

  useEffect(() => {
    document.title = '答案 · 五子棋多人混战';
    getAnswer(aid).then(
      (d) => {
        const a = d.answer;
        setData(d);
        if (a.line && d.puzzle.kind === 'vcf') {
          setView('line');
          setAt(movesFromString(a.line).length);
        }
        if (!a.mine) return;
        rememberDone(id, a.verdict);
        if (!a.verdict || a.seen) return;
        void markSeen(a.id).catch(() => {});
        // 第一次看到批改结果：没全对的进错题本，全对的标「已解开」
        void updatePuzzleProgress((p) => (a.verdict !== 'ok' ? putInWrongBook(p, bookInfo(d.puzzle), {}) : markPuzzleSolved(p, `p:${id}`)));
      },
      (e: Error) => setErr(e.message),
    );
  }, [aid]);

  const mine = data?.answer.mine ?? true;
  const back = () => goBack(mine ? '/me/puzzles?tab=sent' : `/p/${id}/answers`);
  if (!data) {
    return (
      <div class="page">
        <PageHead title="答案" onBack={back} />
        <Empty text={err || '加载中…'} />
      </div>
    );
  }
  const { puzzle, answer } = data;
  const vct = puzzle.kind === 'vct';
  const base = puzzleStones(puzzle);
  const line = vct ? [] : lineStones(answer.line, puzzle.side);
  const showLine = view === 'line';
  return (
    <div class="page">
      <PageHead title={mine ? '我的答案' : `${answer.nickname}的答案`} onBack={back}>
        <TagView tag={VERDICT_TAG[answer.verdict]} />
      </PageHead>
      <div class="pz-body">
        <div class="pz-note">
          <b>{puzzle.title}</b> · {answer.reviewedAt ? (answer.reviewedAt === answer.createdAt ? '系统判于 ' + timeText(answer.createdAt) : `${mine ? puzzle.author : '你'}批改于 ${timeText(answer.reviewedAt)}`) : `${timeText(answer.createdAt)}提交`}
        </div>
        {answer.note ? <div class="pz-note">{answer.note}</div> : null}
        {vct ? <VctResult puzzle={puzzle} answer={answer} /> : <Board
          stones={showLine ? [...base, ...line.slice(0, at)] : base}
          showNumbers={showLine}
          numberFrom={base.length}
          aiLine={showLine ? undefined : ownSteps(movesFromString(answer.moves), puzzle.side)}
          hideLastMark={!showLine || at === 0}
        />}
        {line.length ? (
          <div class="pz-row pz-wrap">
            <button type="button" class={`chip${showLine ? '' : ' on'}`} aria-pressed={!showLine} onClick={() => setView('own')}>{mine ? '我的答案' : 'TA 的答案'}</button>
            <button type="button" class={`chip${showLine ? ' on' : ''}`} aria-pressed={showLine} onClick={() => setView('line')}>{mine ? '出题人的变化' : '我的变化'}</button>
            <span class="grow" />
            {showLine ? (
              <>
                <button type="button" class="chip" aria-label="上一手" disabled={at === 0} onClick={() => setAt(at - 1)}>‹</button>
                <span class="small num">{at} / {line.length}</span>
                <button type="button" class="chip" aria-label="下一手" disabled={at === line.length} onClick={() => setAt(at + 1)}>›</button>
              </>
            ) : null}
          </div>
        ) : null}
        {mine ? (
          <div class="pz-row pz-end">
            {answer.verdict && answer.verdict !== 'ok' ? <Link href={`/p/${id}`} class="btn">再答一次</Link> : null}
            {puzzle.status === 'open' ? <LikeButton p={puzzle} block /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
