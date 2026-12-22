import { useEffect, useState } from 'preact/hooks';
import { Board as RuleBoard, getRule, otherStone, parseCoord, type Point, type Stone } from '@renju/core';
import { Board, type BoardStone } from '../components/Board.tsx';
import { playStone } from '../sound.ts';

/** 三手胜题（/sanshou/all.json 里的一道，字段同服务端 SanshouPuzzle） */
export interface SanshouPuzzle {
  id: string;
  set: string;
  no: number;
  source: string;
  book: string;
  author: string;
  goal: string;
  winIn: number | null;
  difficulty: string;
  stars: number | null;
  side: Stone;
  black: string[];
  white: string[];
  tags: string[];
  answer: string[];
  explain: string;
  note: string;
  link: string;
  alsoIn: string[];
}

interface SanshouSet {
  name: string;
  count: number;
  black: number;
  white: number;
  goals: string[];
  difficulties: string[];
  sources: string[];
  books: string[];
  authors: string[];
  withAnswer: number;
}

let cache: Promise<{ sets: SanshouSet[]; puzzles: SanshouPuzzle[] }> | null = null;
function loadAll() {
  cache ??= fetch('/sanshou/all.json', { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<{ sets: SanshouSet[]; puzzles: SanshouPuzzle[] }>;
  });
  cache.catch(() => (cache = null));
  return cache;
}

function initialStones(p: SanshouPuzzle): BoardStone[] {
  const out: BoardStone[] = [];
  for (const [list, stone] of [[p.black, 'black'], [p.white, 'white']] as const) {
    for (const c of list) {
      const pt = parseCoord(c);
      if (pt) out.push({ ...pt, stone });
    }
  }
  return out;
}

const sideName = (s: Stone) => (s === 'black' ? '黑先' : '白先');

/** 残局页的「三手胜」tab：题集 → 题目列表 → 做题 */
export function SanshouView() {
  const [data, setData] = useState<{ sets: SanshouSet[]; puzzles: SanshouPuzzle[] } | null>(null);
  const [err, setErr] = useState(false);
  const [setName, setSetName] = useState<string | null>(null);
  const [idx, setIdx] = useState<number | null>(null);

  useEffect(() => {
    loadAll().then(setData, () => setErr(true));
  }, []);

  if (err) return <p class="muted center" style={{ padding: '40px 16px' }}>题库读不到，稍后再试</p>;
  if (!data) return <p class="muted center" style={{ padding: '40px 16px' }}>题库加载中…</p>;
  if (data.sets.length === 0) return <p class="muted center" style={{ padding: '40px 16px' }}>还没有题</p>;

  const list = setName ? data.puzzles.filter((p) => p.set === setName) : [];
  if (setName && idx !== null && list[idx]) {
    return <SanshouPlay key={list[idx].id} puzzle={list[idx]} index={idx} total={list.length} onBack={() => setIdx(null)} onGo={setIdx} />;
  }
  if (setName) {
    return (
      <div class="ss-wrap">
        <button type="button" class="ss-back" onClick={() => setSetName(null)}>‹ {setName}</button>
        <div class="ss-grid">
          {list.map((p, i) => (
            <button type="button" class="ss-cell" key={p.id} onClick={() => setIdx(i)}>
              <div class="ss-thumb"><Board stones={initialStones(p)} showCoords={false} hideLastMark /></div>
              <span class="ss-cell-no num">{p.no}</span>
              <span class={`ss-side ${p.side}`} aria-label={sideName(p.side)} />
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div class="ss-wrap">
      {data.sets.map((s) => (
        <button type="button" class="ss-set" key={s.name} onClick={() => setSetName(s.name)}>
          <div class="ss-set-top">
            <span class="ss-set-name">{s.name}</span>
            <span class="ss-set-count num">{s.count} 题</span>
          </div>
          <div class="ss-chips">
            {[...s.goals, ...s.difficulties].map((t) => <span class="ss-chip" key={t}>{t}</span>)}
            {s.black ? <span class="ss-chip">黑先 {s.black}</span> : null}
            {s.white ? <span class="ss-chip">白先 {s.white}</span> : null}
          </div>
          {s.books.length || s.authors.length ? <div class="tiny muted">{[...s.books, ...s.authors].join(' · ')}</div> : null}
        </button>
      ))}
    </div>
  );
}

function SanshouPlay({ puzzle, index, total, onBack, onGo }: { puzzle: SanshouPuzzle; index: number; total: number; onBack: () => void; onGo: (i: number) => void }) {
  const base = initialStones(puzzle);
  const [moves, setMoves] = useState<BoardStone[]>([]);
  const [showAnswer, setShowAnswer] = useState(false);
  const [tip, setTip] = useState('');
  const toMove: Stone = moves.length % 2 === 0 ? puzzle.side : otherStone(puzzle.side);

  const pick = (p: Point) => {
    if (showAnswer) return;
    const all = [...base, ...moves];
    if (all.some((s) => s.x === p.x && s.y === p.y)) return;
    if (toMove === 'black') {
      const b = new RuleBoard();
      for (const s of all) b.place(s.x, s.y, s.stone);
      const f = getRule('renju').forbidden(b, p.x, p.y, 'black');
      if (f) {
        setTip('黑棋禁手');
        return;
      }
    }
    setTip('');
    playStone();
    setMoves([...moves, { ...p, stone: toMove }]);
  };

  const answerStones: BoardStone[] = puzzle.answer
    .map((c, i) => {
      const pt = parseCoord(c);
      return pt ? { ...pt, stone: i % 2 === 0 ? puzzle.side : otherStone(puzzle.side) } : null;
    })
    .filter((s): s is BoardStone => !!s);
  const shown = showAnswer ? [...base, ...answerStones] : [...base, ...moves];
  const info = [
    puzzle.source && `出处：${puzzle.source}`,
    puzzle.book && `原书：${puzzle.book}`,
    puzzle.author && `作者：${puzzle.author}`,
    puzzle.tags.length > 0 && `题型：${puzzle.tags.join('、')}`,
  ].filter(Boolean);

  return (
    <div class="ss-wrap">
      <div class="ss-play-head">
        <button type="button" class="ss-back" onClick={onBack}>‹ {puzzle.set}</button>
        <span class="tiny muted num">{index + 1} / {total}</span>
      </div>
      <div class="ss-chips" style={{ margin: '0 0 8px' }}>
        <span class={`ss-chip strong ${puzzle.side}`}>{sideName(puzzle.side)}{puzzle.goal || '胜'}</span>
        {puzzle.difficulty ? <span class="ss-chip">{puzzle.difficulty}</span> : null}
        {puzzle.stars ? <span class="ss-chip">{'★'.repeat(puzzle.stars)}</span> : null}
        <span class="ss-chip">第 {puzzle.no} 题</span>
      </div>
      <div class="ss-board">
        <Board stones={shown} onPick={pick} showNumbers numberFrom={base.length} hideLastMark={shown.length === base.length} />
      </div>
      <div class="ss-turn tiny">
        {showAnswer ? '答案' : tip || `轮到${toMove === 'black' ? '黑' : '白'}`}
      </div>
      <div class="ss-bar">
        <button type="button" class="btn" disabled={index === 0} onClick={() => onGo(index - 1)} aria-label="上一题">‹</button>
        <button type="button" class="btn" disabled={showAnswer || moves.length === 0} onClick={() => setMoves(moves.slice(0, -1))} aria-label="悔棋">↶</button>
        <button type="button" class="btn" disabled={showAnswer || moves.length === 0} onClick={() => setMoves([])} aria-label="重来">⟲</button>
        <button type="button" class="btn" disabled={answerStones.length === 0} onClick={() => setShowAnswer(!showAnswer)}>
          {answerStones.length === 0 ? '答案待补' : showAnswer ? '收起答案' : '答案'}
        </button>
        <button type="button" class="btn" disabled={index >= total - 1} onClick={() => onGo(index + 1)} aria-label="下一题">›</button>
      </div>
      {showAnswer && puzzle.explain ? <p class="ss-explain">{puzzle.explain}</p> : null}
      {info.length ? <div class="tiny muted ss-info">{info.join(' · ')}</div> : null}
    </div>
  );
}
