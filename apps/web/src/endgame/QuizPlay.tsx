import { useEffect, useState } from 'preact/hooks';
import { Board as RuleBoard, FORBIDDEN_NAMES, getRule, otherStone, parseCoord, QUIZ_JUDGES, toCoord, type Point, type QuizJudge, type SanshouQuiz } from '@renju/core';
import { Board, type BoardStone } from '../components/Board.tsx';
import { playBlocked, playResult, playStone } from '../sound.ts';
import { track } from '../track.ts';
import { initialStones, sideName, type SanshouPuzzle } from './SanshouView.tsx';

const LETTERS = 'ABCDEFGH';

/** 做棋题：先判断该杀、该守还是该做棋，再下一手；下完说为什么，可以看变化 */
export function QuizPlay({ puzzle, quiz, index, total, onSolved, onBack, onGo }: { puzzle: SanshouPuzzle; quiz: SanshouQuiz; index: number; total: number; onSolved: () => void; onBack: () => void; onGo: (i: number) => void }) {
  const me = puzzle.side;
  const best = puzzle.answer[0]!;
  // 对方的子排在最后：最后一颗上带红色标记，一眼看出轮到谁下
  const base = initialStones(puzzle).sort((a, b) => Number(a.stone !== me) - Number(b.stone !== me));
  const [judge, setJudge] = useState<QuizJudge | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState('');
  /** 正在看的变化和放到第几手 */
  const [line, setLine] = useState<{ i: number; n: number } | null>(null);
  const right = picked === best;
  const moves = line ? quiz.lines[line.i]!.moves : [];

  useEffect(() => {
    if (!line || line.n >= moves.length) return;
    const t = window.setTimeout(() => {
      if (moves[line.n] !== '-') playStone();
      setLine({ i: line.i, n: line.n + 1 });
    }, 800);
    return () => window.clearTimeout(t);
  }, [line]);

  const stoneAt = (c: string, stone = me): BoardStone => ({ ...parseCoord(c)!, stone });
  const shown = line
    ? [...base, ...moves.slice(0, line.n).flatMap((c, i) => (c === '-' ? [] : [stoneAt(c, i % 2 ? otherStone(me) : me)]))]
    : picked
      ? [...base, stoneAt(picked)]
      : open
        ? [...base, stoneAt(best)]
        : base;
  const taken = new Set(shown.map((s) => toCoord(s)));
  const labels = line || !judge ? [] : quiz.options.filter((o) => !taken.has(o.at)).map((o) => ({ ...parseCoord(o.at)!, text: open ? String(o.score) : LETTERS[quiz.options.indexOf(o)], tone: 'plain' as const }));

  const pick = (p: Point) => {
    if (picked || open) return;
    if (!judge) return setTip('先选该杀、该守还是该做棋');
    const at = toCoord(p);
    if (taken.has(at) || (quiz.options.length > 0 && !quiz.options.some((o) => o.at === at))) return;
    const board = new RuleBoard();
    for (const s of base) board.place(s.x, s.y, s.stone);
    const forbidden = me === 'black' ? getRule('renju').forbidden(board, p.x, p.y, 'black') : null;
    if (forbidden) {
      setTip(`${FORBIDDEN_NAMES[forbidden] ?? ''}禁手，不能下`);
      playBlocked();
      return;
    }
    setTip('');
    setPicked(at);
    playStone();
    playResult(at === best ? 'win' : 'lose');
    if (at === best) {
      setOpen(true);
      onSolved();
    }
  };
  const reset = () => {
    setJudge(null);
    setPicked(null);
    setOpen(false);
    setLine(null);
    setTip('');
  };
  const showAnswer = () => {
    setPicked(null);
    setOpen(true);
    track('answer_view');
  };

  const judged = judge && (judge === quiz.judge ? `判断对了，${QUIZ_JUDGES[quiz.judge]}` : `这里${QUIZ_JUDGES[quiz.judge]}`);
  const status = line
    ? quiz.lines[line.i]!.title
    : right
      ? `对，就是 ${best}`
      : picked
        ? quiz.bad.find((b) => b.at === picked)?.text || `${picked} 不是最好的点`
        : open
          ? `正解 ${best}`
          : tip || (judged ? `${judged}。下在哪？` : `${me === 'black' ? '黑' : '白'}先，这里该怎么下？`);

  return (
    <div class="ss-wrap">
      <div class="ss-play-head">
        <button type="button" class="ss-back" onClick={onBack}>‹ {puzzle.set}</button>
        <span class="tiny muted num">{index + 1} / {total}</span>
      </div>
      <div class="ss-chips">
        <span class={`ss-chip strong ${me}`}>{sideName(me)}</span>
        {puzzle.difficulty ? <span class="ss-chip">{puzzle.difficulty}</span> : null}
        <span class="ss-chip">第 {puzzle.no} 题</span>
        {judge ? <span class="ss-chip">我选：{QUIZ_JUDGES[judge]}</span> : null}
      </div>
      <div class="ss-board">
        <Board stones={shown} onPick={pick} showNumbers numberFrom={base.length} labels={labels} />
      </div>
      <div class={`ss-turn${line ? '' : right ? ' win' : picked ? ' lose' : ''}`}>{status}</div>
      {!judge && !open ? (
        <div class="ss-bar three">
          {(Object.keys(QUIZ_JUDGES) as QuizJudge[]).map((j) => (
            <button type="button" class="btn btn-primary" key={j} onClick={() => { setJudge(j); setTip(''); }}>{QUIZ_JUDGES[j]}</button>
          ))}
        </div>
      ) : null}
      {open && puzzle.explain ? <p class="ss-explain">{puzzle.explain}</p> : null}
      {open && quiz.lines.length > 0 ? (
        <div class="ss-lines">
          {quiz.lines.map((l, i) => (
            <button type="button" class={`btn btn-sm${line?.i === i ? ' on' : ''}`} key={i} onClick={() => setLine(line?.i === i ? null : { i, n: 0 })}>{l.title}</button>
          ))}
        </div>
      ) : null}
      <div class="ss-bar">
        <button type="button" class="btn" disabled={index === 0} onClick={() => onGo(index - 1)}>上一题</button>
        {picked && !open ? (
          <button type="button" class="btn" onClick={() => setPicked(null)}>悔棋</button>
        ) : (
          <button type="button" class="btn" disabled={!judge && !open} onClick={reset}>重来</button>
        )}
        <button type="button" class="btn" disabled={open} onClick={showAnswer}>看答案</button>
        <button type="button" class="btn" disabled={index >= total - 1} onClick={() => onGo(index + 1)}>下一题</button>
      </div>
    </div>
  );
}
