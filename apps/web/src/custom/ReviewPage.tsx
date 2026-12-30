import { useEffect, useState } from 'preact/hooks';
import { movesFromString, movesToString, type CustomPuzzle, type Point, type PuzzleAnswer } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { go, up } from '../nav.ts';
import { useSite } from '../site.ts';
import { getAnswer, loadBadges, PuzzleError, reviewAnswer } from './api.ts';
import { useTip } from './Tip.tsx';
import { VctReview } from './VctPages.tsx';
import { Empty, lineStones, ownSteps, PageHead, puzzleStones, stoneName } from './parts.tsx';

/** 批改：VCT 题在答案树上打标记、补分支；以前没判的 VCF 答案判对或错，从题目局面摆一条变化（黑白自动交替），一起发给做题人 */
export function ReviewPage({ id, aid }: { id: string; aid: string }) {
  const max = useSite().customPuzzle.maxMoves;
  const [data, setData] = useState<{ puzzle: CustomPuzzle; answer: PuzzleAnswer } | null>(null);
  const [line, setLine] = useState<Point[]>([]);
  const [verdict, setVerdict] = useState<'ok' | 'wrong' | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [tip, showTip] = useTip();
  const [busy, setBusy] = useState(false);
  const list = `/p/${id}/answers`;
  const back = () => up(list);

  useEffect(() => {
    document.title = '批改 · 群弈五子棋';
    getAnswer(aid).then(
      (d) => {
        // 批过的、不是自己出的题，都去看结果
        if (d.answer.verdict || !d.puzzle.mine) go(`/p/${id}/result/${aid}`, true);
        else setData(d);
      },
      (e: Error) => setLoadErr(e.message),
    );
  }, [aid]);

  if (!data) {
    return (
      <div class="page">
        <PageHead title="批改" onBack={back} />
        <Empty text={loadErr || '加载中…'} />
      </div>
    );
  }
  const { puzzle, answer } = data;
  if (puzzle.kind === 'vct') {
    return (
      <div class="page">
        <PageHead title={`批改 · ${answer.nickname}的答案`} onBack={back} />
        <div class="pz-body">
          <VctReview puzzle={puzzle} answer={answer} onSent={() => (void loadBadges(), back())} />
        </div>
      </div>
    );
  }
  const base = puzzleStones(puzzle);
  const placed = lineStones(line, puzzle.side);
  const own = ownSteps(movesFromString(answer.moves), puzzle.side);
  const next = line.length % 2 === 0 ? puzzle.side : puzzle.side === 'black' ? 'white' : 'black';

  const pick = (p: Point) => {
    if (line.length >= max || [...base, ...line].some((s) => s.x === p.x && s.y === p.y)) return;
    setLine([...line, p]);
  };
  const send = async () => {
    if (!verdict) return;
    setBusy(true);
    try {
      await reviewAnswer(answer.id, verdict, movesToString(line));
      void loadBadges();
      back();
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
      showTip({ title: e.message });
      setBusy(false);
    }
  };

  return (
    <div class="page">
      <PageHead title={`批改 · ${answer.nickname}的答案`} onBack={back} />
      <div class="pz-body">
        <div class="pz-note">
          {answer.nickname}的答案：{stoneName(puzzle.side)} <b>{own.map((x) => x.label).join(' → ')}</b>
        </div>
        <Board stones={[...base, ...placed]} onPick={pick} onBack={line.length ? () => setLine(line.slice(0, -1)) : undefined} showNumbers numberFrom={base.length} aiLine={own.filter((o) => !line.some((p) => p.x === o.x && p.y === o.y))} hideLastMark={!line.length} />
        <div class="pz-row">
          <button type="button" class="btn" disabled={!line.length} onClick={() => setLine(line.slice(0, -1))}>‹ 撤一步</button>
          <button type="button" class="btn" disabled={!line.length} onClick={() => setLine([])}>清空</button>
          <span class="pz-note">摆变化，下一手 <b>{stoneName(next)}</b></span>
        </div>
        <div class="pz-row" role="group" aria-label="对还是错">
          <button type="button" class={`btn pz-verdict ok${verdict === 'ok' ? ' on' : ''}`} aria-pressed={verdict === 'ok'} onClick={() => setVerdict('ok')}>✓ 对</button>
          <button type="button" class={`btn pz-verdict bad${verdict === 'wrong' ? ' on' : ''}`} aria-pressed={verdict === 'wrong'} onClick={() => setVerdict('wrong')}>✗ 错</button>
        </div>
        {tip}
        <button type="button" class="btn btn-accent btn-block" disabled={!verdict || busy} onClick={() => void send()}>
          {busy ? '正在发送…' : `发给${answer.nickname}`}
        </button>
      </div>
    </div>
  );
}
