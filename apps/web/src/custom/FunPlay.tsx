import { parseFunCode, type CustomPuzzle } from '@renju/core';
import { rememberDone } from './api.ts';
import { CodeButton } from './CodeButton.tsx';
import { FunTry } from './fun/FunTry.tsx';
import { LikeButton, PageHead, puzzleCode, ruleName, sideName } from './parts.tsx';

/** 做趣味 VCF：黑白自己摆着试，能看答案，摆出正解就算做对 */
export function FunPlay({ puzzle, onBack }: { puzzle: CustomPuzzle; onBack: () => void }) {
  const code = puzzleCode(puzzle);
  return (
    <div class="page">
      <PageHead title={puzzle.title} kind={puzzle.kind} onBack={onBack}>
        <LikeButton p={puzzle} />
      </PageHead>
      <div class="pz-body">
        <div class="pz-note">
          出题人 <b>{puzzle.author}</b> · <b>{sideName(puzzle.side)}</b> · <b>{ruleName(puzzle.rule)}</b> · 连续冲四取胜
          {puzzle.note ? <div>{puzzle.note}</div> : null}
        </div>
        <FunTry pos={parseFunCode(code)!} side={puzzle.side} rule={puzzle.rule} onSolved={() => rememberDone(puzzle.id, 'ok')} />
        {puzzle.mine ? <div class="study-acts"><CodeButton code={code} /></div> : null}
      </div>
    </div>
  );
}
