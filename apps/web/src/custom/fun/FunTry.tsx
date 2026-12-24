import { useState } from 'preact/hooks';
import { funJudge, funSolved, otherStone, type FunPosition, type Point, type PuzzleRule, type Stone } from '@renju/core';
import { Board } from '../../components/Board.tsx';
import { stoneName } from '../parts.tsx';
import { solveFun } from './maker.ts';
import { ZoomBoard } from './ZoomBoard.tsx';

interface Props {
  pos: FunPosition;
  side?: Stone;
  rule?: PuzzleRule;
  /** 没看答案、自己摆出了正解 */
  onSolved?: () => void;
}

/** 趣味 VCF 的棋盘：黑白都由玩家自己轮流摆，能进能退，能看答案。点一下是预览，再点一下落子 */
export function FunTry({ pos, side = 'black', rule = 'renju', onSolved }: Props) {
  /** line 是摆过的每一手，at 是现在停在第几手 */
  const [{ line, at }, setHist] = useState<{ line: Point[]; at: number }>({ line: [], at: 0 });
  const [aim, setAim] = useState<Point | null>(null);
  const [answer, setAnswer] = useState<Point[] | null>(null);
  const [msg, setMsg] = useState('');

  const moves = line.slice(0, at);
  const colorOf = (i: number) => (i % 2 ? otherStone(side) : side);
  const next = colorOf(at);
  const last = moves[at - 1];
  const five = !!last && funJudge(pos, rule, side, moves.slice(0, -1)).winsAt(last.x, last.y, colorOf(at - 1));
  const solved = funSolved(pos, rule, side, moves);

  const jump = (to: number) => {
    setHist({ line, at: to });
    setAim(null);
    setMsg('');
  };
  const pick = (p: Point) => {
    const { board, rule: rules } = funJudge(pos, rule, side, moves);
    if (!board.isEmpty(p.x, p.y)) return;
    setMsg('');
    if (aim?.x !== p.x || aim.y !== p.y) return setAim(p);
    setAim(null);
    if (next === 'black' && rules.forbidden(board, p.x, p.y, 'black')) return setMsg('这里是禁手');
    const now = [...moves, p];
    setHist({ line: now, at: now.length });
    if (!answer && funSolved(pos, rule, side, now)) onSolved?.();
  };
  const showAnswer = () => {
    const found = answer ?? solveFun(pos);
    if (!found) return setMsg('没找到连续冲四的杀法');
    setAnswer(found);
    setHist({ line: found, at: found.length });
    setAim(null);
    setMsg('');
  };

  const base = [...pos.black.map((p) => ({ ...p, stone: 'black' as const })), ...pos.white.map((p) => ({ ...p, stone: 'white' as const }))];
  const count = Math.ceil(at / 2);
  return (
    <>
      <ZoomBoard size={pos.size}>
        <Board
          size={pos.size}
          stones={[...base, ...moves.map((p, i) => ({ ...p, stone: colorOf(i) }))]}
          onPick={solved || five ? undefined : pick}
          preview={aim ? { ...aim, stone: next } : null}
          showNumbers={at > 0}
          numberFrom={base.length}
          hideLastMark={!at}
        />
      </ZoomBoard>
      <div class="pz-note" aria-live="polite">
        {msg || (answer && line === answer ? <b>答案 {at}/{line.length}</b> : solved ? <b>解对了！共 {count} 手</b> : five ? <b>{stoneName(colorOf(at - 1))}棋连五</b> : `轮到${stoneName(next)}棋`)}
      </div>
      <div class="pz-row">
        <button type="button" class="btn" aria-label="重来" disabled={!at} onClick={() => jump(0)}>⏮</button>
        <button type="button" class="btn" aria-label="退一步" disabled={!at} onClick={() => jump(at - 1)}>‹</button>
        <button type="button" class="btn" aria-label="进一步" disabled={at === line.length} onClick={() => jump(at + 1)}>›</button>
        {side === 'black' && rule === 'renju' ? <button type="button" class="btn" onClick={showAnswer}>答案</button> : null}
      </div>
    </>
  );
}
