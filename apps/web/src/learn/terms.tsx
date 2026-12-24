import { learnStones, type TheoryCard } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { MarkLayer } from './MarkLayer.tsx';

/** 讲解里的名词带虚线，点一下弹出小棋盘和一句解释 */
export function TermText({ text, terms, onPick }: { text: string; terms: readonly TheoryCard[]; onPick: (t: TheoryCard) => void }) {
  const names = new Map(terms.flatMap((t) => [t.name, ...(t.alias ?? [])].map((n) => [n, t] as const)));
  if (!names.size) return <>{text}</>;
  const escaped = [...names.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return (
    <>
      {text.split(new RegExp(`(${escaped.join('|')})`)).map((s, i) => {
        const t = i % 2 ? names.get(s) : undefined;
        return t ? <button key={i} type="button" class="ln-term" onClick={() => onPick(t)}>{s}</button> : s;
      })}
    </>
  );
}

export function TermBody({ term }: { term: TheoryCard }) {
  return (
    <>
      <b>{term.name}</b>
      {term.pos ? (
        <div class="ln-stage">
          <Board stones={learnStones(term.pos)} hideLastMark />
          <MarkLayer marks={term.marks} />
        </div>
      ) : null}
      <p>{term.text}</p>
      {term.when ? <p class="muted">{term.when}</p> : null}
    </>
  );
}

export function TermSheet({ term, onClose }: { term: TheoryCard; onClose: () => void }) {
  return (
    <div class="ln-sheet-back" onClick={onClose}>
      <div class="ln-sheet" role="dialog" aria-label={term.name} onClick={(e) => e.stopPropagation()}>
        <TermBody term={term} />
        <button type="button" class="btn" onClick={onClose}>知道了</button>
      </div>
    </div>
  );
}
