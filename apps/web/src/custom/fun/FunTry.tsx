import { useState } from 'preact/hooks';
import { funJudge, funSolved, otherStone, type FunPosition, type Point, type PuzzleRule, type Stone } from '@renju/core';
import { Board, type AnswerStep } from '../../components/Board.tsx';
import { Presence } from '../../components/Presence.tsx';
import { stoneName } from '../parts.tsx';
import { useTip } from '../Tip.tsx';
import { solveFun } from './maker.ts';
import { ZoomBoard } from './ZoomBoard.tsx';

interface Props {
  pos: FunPosition;
  side?: Stone;
  rule?: PuzzleRule;
  /** 不给看答案（复盘推演里导入的局面） */
  noAnswer?: boolean;
  /** 没看过答案、自己摆出了正解 */
  onSolved?: () => void;
}

/** 趣味 VCF 的棋盘：黑白都由玩家自己轮流摆，能进能退。点一下是预览，再点一下落子。
 * 答案藏在底下的小字里，确认后才算出来，画成半透明带序号的子，不动玩家摆的棋 */
export function FunTry({ pos, side = 'black', rule = 'renju', noAnswer, onSolved }: Props) {
  /** line 是摆过的每一手，at 是现在停在第几手 */
  const [{ line, at }, setHist] = useState<{ line: Point[]; at: number }>({ line: [], at: 0 });
  const [aim, setAim] = useState<Point | null>(null);
  const [answer, setAnswer] = useState<Point[] | null>(null);
  /** 正在看答案 */
  const [peek, setPeek] = useState(false);
  const [asking, setAsking] = useState(false);
  const [tip, showTip] = useTip();

  const moves = line.slice(0, at);
  const colorOf = (i: number) => (i % 2 ? otherStone(side) : side);
  const next = colorOf(at);
  const last = moves[at - 1];
  const five = !!last && funJudge(pos, rule, side, moves.slice(0, -1)).winsAt(last.x, last.y, colorOf(at - 1));
  const solved = funSolved(pos, rule, side, moves);

  const jump = (to: number) => {
    setHist({ line, at: to });
    setAim(null);
  };
  const pick = (p: Point) => {
    if (peek) return;
    const { board, rule: rules } = funJudge(pos, rule, side, moves);
    if (!board.isEmpty(p.x, p.y)) return;
    if (aim?.x !== p.x || aim.y !== p.y) return setAim(p);
    setAim(null);
    if (next === 'black' && rules.forbidden(board, p.x, p.y, 'black')) return showTip({ title: '这里是禁手' });
    const now = [...moves, p];
    setHist({ line: now, at: now.length });
    if (!answer && funSolved(pos, rule, side, now)) onSolved?.();
  };
  const showAnswer = () => {
    setAsking(false);
    const found = answer ?? solveFun(pos);
    if (!found) return showTip({ title: '没找到 VCF', text: '没有连续冲四的杀法' });
    setAnswer(found);
    setPeek(true);
    setAim(null);
  };
  const steps: AnswerStep[] | undefined = peek && answer ? answer.map((p, i) => ({ ...p, stone: colorOf(i), step: i + 1, isEnd: i === answer.length - 1 })) : undefined;

  const base = [...pos.black.map((p) => ({ ...p, stone: 'black' as const })), ...pos.white.map((p) => ({ ...p, stone: 'white' as const }))];
  const count = Math.ceil(at / 2);
  return (
    <>
      <ZoomBoard size={pos.size}>
        <Board
          size={pos.size}
          stones={peek ? base : [...base, ...moves.map((p, i) => ({ ...p, stone: colorOf(i) }))]}
          onPick={peek || solved || five ? undefined : pick}
          onBack={peek || !at ? undefined : () => jump(at - 1)}
          preview={aim ? { ...aim, stone: next } : null}
          showNumbers={!peek && at > 0}
          numberFrom={base.length}
          hideLastMark={peek || !at}
          answerSteps={steps}
        />
      </ZoomBoard>
      {tip}
      <div class="pz-note" aria-live="polite">
        {peek && answer ? <b>答案：黑棋 {Math.ceil(answer.length / 2)} 手连五</b> : solved ? <b>解对了！共 {count} 手</b> : five ? <b>{stoneName(colorOf(at - 1))}棋连五</b> : `轮到${stoneName(next)}棋`}
      </div>
      <div class="pz-row">
        {peek ? (
          <button type="button" class="btn grow" onClick={() => setPeek(false)}>隐藏答案</button>
        ) : (
          <>
            <button type="button" class="btn" aria-label="重来" disabled={!at} onClick={() => jump(0)}>⏮</button>
            <button type="button" class="btn" aria-label="退一步" disabled={!at} onClick={() => jump(at - 1)}>‹</button>
            <button type="button" class="btn" aria-label="进一步" disabled={at === line.length} onClick={() => jump(at + 1)}>›</button>
          </>
        )}
      </div>
      {!noAnswer && !peek && side === 'black' && rule === 'renju' ? (
        <button type="button" class="pz-peek" onClick={() => (answer ? setPeek(true) : setAsking(true))}>看答案</button>
      ) : null}
      <Presence show={asking}>
        {() => (
          <div class="overlay" onClick={() => setAsking(false)}>
            <div class="sheet" role="dialog" aria-modal="true" aria-label="确认看答案" onClick={(e) => e.stopPropagation()}>
              <span class="bold" style={{ fontSize: '16px' }}>确定要看答案吗？</span>
              <p class="small muted" style={{ margin: '6px 0 12px' }}>建议先自己试试哦</p>
              <div class="row" style={{ gap: '8px' }}>
                <button type="button" class="btn btn-primary grow" onClick={() => setAsking(false)}>再想想</button>
                <button type="button" class="btn grow" onClick={showAnswer}>看答案</button>
              </div>
            </div>
          </div>
        )}
      </Presence>
    </>
  );
}
