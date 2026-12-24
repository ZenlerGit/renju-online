import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { funJudge, otherStone, parseFunCode, type BoardSize, type CustomPuzzle, type Point } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { copyText } from '../components/Invite.tsx';
import { rememberDone } from './api.ts';
import { LikeButton, PageHead, puzzleCode, puzzleStones, ruleName, sideName, stoneName } from './parts.tsx';

/** 每格至少 17 像素，棋盘比屏幕宽就左右滑 */
export function FunScroll({ size, children }: { size?: BoardSize; children: ComponentChildren }) {
  return <div class="pz-scroll"><div style={{ minWidth: size ? `${(size.w + 1) * 17}px` : undefined }}>{children}</div></div>;
}

/** 做趣味 VCF：每一手都要冲四，对方自动挡，赢了就算对。点一下是预览，再点一下落子 */
export function FunPlay({ puzzle, onBack }: { puzzle: CustomPuzzle; onBack: () => void }) {
  const pos = parseFunCode(puzzleCode(puzzle))!;
  const { side, rule } = puzzle;
  const foe = otherStone(side);
  const [moves, setMoves] = useState<Point[]>([]);
  const [aim, setAim] = useState<Point | null>(null);
  const [won, setWon] = useState(false);
  const [msg, setMsg] = useState('');

  const pick = (p: Point) => {
    const judge = funJudge(pos, rule, side, moves);
    if (won || !judge.board.isEmpty(p.x, p.y)) return;
    if (aim?.x !== p.x || aim.y !== p.y) {
      setMsg('');
      return setAim(p);
    }
    setAim(null);
    if (side === 'black' && judge.rule.forbidden(judge.board, p.x, p.y, side)) return setMsg('这里是禁手');
    if (!judge.isFourMove(p, side)) return setMsg('这一手不是冲四');
    const r = judge.reply(p, side);
    if (r.defenderWon) return setMsg(`${stoneName(foe)}棋有四，要先挡住`);
    setMoves(r.block && !r.attackerWon ? [...moves, p, r.block] : [...moves, p]);
    setMsg('');
    if (r.attackerWon) {
      setWon(true);
      rememberDone(puzzle.id, 'ok');
    }
  };
  const step = (all: boolean) => {
    setMoves(all ? [] : moves.slice(0, moves.length - (moves.length % 2 || 2)));
    setAim(null);
    setWon(false);
    setMsg('');
  };
  const copy = async () => {
    const code = puzzleCode(puzzle);
    setMsg((await copyText(code)) ? '局面代码已复制' : code);
  };
  const base = puzzleStones(puzzle);
  const played = moves.map((p, i) => ({ ...p, stone: i % 2 ? foe : side }));
  return (
    <div class="page">
      <PageHead title={puzzle.title} onBack={onBack}>
        <LikeButton p={puzzle} />
      </PageHead>
      <div class="pz-body">
        <div class="pz-note">
          出题人 <b>{puzzle.author}</b> · <b>{sideName(side)}</b> · <b>{ruleName(rule)}</b> · 每一手都要冲四
          {puzzle.note ? <div>{puzzle.note}</div> : null}
        </div>
        <FunScroll size={pos.size}>
          <Board size={pos.size} stones={[...base, ...played]} onPick={won ? undefined : pick} preview={aim ? { ...aim, stone: side } : null} showNumbers={moves.length > 0} numberFrom={base.length} hideLastMark={!moves.length} />
        </FunScroll>
        <div class="pz-note" aria-live="polite">{msg || (won ? <b>赢了！共 {Math.ceil(moves.length / 2)} 手</b> : `已冲 ${moves.length / 2} 手`)}</div>
        <div class="pz-row">
          <button type="button" class="btn" disabled={!moves.length} onClick={() => step(false)}>‹ 撤回</button>
          <button type="button" class="btn" disabled={!moves.length} onClick={() => step(true)}>重来</button>
          {puzzle.mine ? <button type="button" class="btn" onClick={() => void copy()}>局面代码</button> : null}
        </div>
      </div>
    </div>
  );
}
