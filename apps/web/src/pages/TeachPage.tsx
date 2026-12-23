import { useMemo, useState } from 'preact/hooks';
import { FORBIDDEN_NAMES, makeTeachPuzzle, samePoints, TEACH_LESSONS, type Point, type TeachCount, type TeachKind } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { go, goBack, useSearch } from '../nav.ts';

const COURSES: { k: 'lessons' | TeachKind; title: string; sub: string }[] = [
  { k: 'lessons', title: '看懂棋形', sub: '活二 活三 眠三 冲四 活四 禁手' },
  { k: 'live3', title: '找活三点', sub: '给一个活二，点出所有成活三的点' },
  { k: 'four', title: '找冲四点', sub: '给一个三，点出所有冲四的点' },
  { k: 'open4', title: '找活四点', sub: '给一个活三，点出所有成活四的点' },
  { k: 'forbid', title: '找禁手点', sub: '点出黑棋所有不能下的点' },
  { k: 'count', title: '数一数', sub: '各有几个活二、活三，当心假的' },
];

const ASK: Record<TeachKind, string> = {
  live3: '黑下哪里成活三？',
  four: '黑下哪里冲四？',
  open4: '黑下哪里成活四？',
  forbid: '哪里是黑的禁手？',
  count: '数一数',
};

function BackBar({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div class="topbar">
      <button type="button" class="bold" onClick={onBack}>‹ 返回</button>
      <span class="grow bold">{title}</span>
    </div>
  );
}

export function TeachPage() {
  const k = new URLSearchParams(useSearch()).get('k');
  if (k === 'lessons') return <Lessons />;
  if (k === 'live3' || k === 'four' || k === 'open4' || k === 'forbid') return <FindPoints kind={k} />;
  if (k === 'count') return <Count />;
  return (
    <div class="page">
      <BackBar title="基础教学" onBack={() => goBack('/practice')} />
      <div class="stack" style={{ padding: '12px', gap: '10px' }}>
        {COURSES.map((c) => (
          <button key={c.k} type="button" class="card stack" style={{ gap: '2px', padding: '14px', textAlign: 'left' }} onClick={() => go(`/teach?k=${c.k}`)}>
            <span class="bold">{c.title}</span>
            <span class="small muted">{c.sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Lessons() {
  const [i, setI] = useState(0);
  const l = TEACH_LESSONS[i]!;
  return (
    <div class="page">
      <BackBar title="看懂棋形" onBack={() => goBack('/teach')} />
      <div class="stack" style={{ padding: '12px', gap: '10px' }}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <b style={{ fontSize: '20px' }}>{l.title}</b>
          <span class="small muted">{i + 1} / {TEACH_LESSONS.length}</span>
        </div>
        <Board
          stones={l.stones}
          hideLastMark
          showCoords={false}
          hints={l.dots.map((p) => ({ ...p, rank: 0, text: '' }))}
          marks={l.crosses}
        />
        <div>{l.line}</div>
        <div class="row" style={{ gap: '10px' }}>
          <button type="button" class="btn grow" disabled={i === 0} onClick={() => setI(i - 1)}>‹</button>
          {i < TEACH_LESSONS.length - 1 ? (
            <button type="button" class="btn btn-primary grow" onClick={() => setI(i + 1)}>›</button>
          ) : (
            <button type="button" class="btn btn-primary grow" onClick={() => go('/teach')}>练习</button>
          )}
        </div>
      </div>
    </div>
  );
}

const newSeed = () => Math.floor(Math.random() * 1e9);

function FindPoints({ kind }: { kind: 'live3' | 'four' | 'open4' | 'forbid' }) {
  const [seed, setSeed] = useState(newSeed);
  const [picked, setPicked] = useState<Point[]>([]);
  const [done, setDone] = useState<boolean | null>(null);
  const p = useMemo(() => makeTeachPuzzle(kind, seed), [kind, seed]);
  const toggle = (q: Point) => {
    if (done !== null) return;
    if (p.stones.some((s) => s.x === q.x && s.y === q.y)) return;
    setPicked((a) => (a.some((t) => t.x === q.x && t.y === q.y) ? a.filter((t) => t.x !== q.x || t.y !== q.y) : [...a, q]));
  };
  const next = () => {
    setSeed(newSeed());
    setPicked([]);
    setDone(null);
  };
  const ok = (q: Point) => p.answer.some((a) => a.x === q.x && a.y === q.y);
  const label = (q: Point) => {
    const i = p.answer.findIndex((a) => a.x === q.x && a.y === q.y);
    return kind === 'forbid' && i >= 0 ? FORBIDDEN_NAMES[p.forbidKinds![i]!] : '✓';
  };
  return (
    <div class="page">
      <BackBar title={ASK[kind]} onBack={() => goBack('/teach')} />
      <div class="stack" style={{ padding: '12px', gap: '10px' }}>
        <Board
          stones={p.stones}
          showNumbers={false}
          hideLastMark
          showCoords={false}
          onPick={toggle}
          ghosts={done === null ? picked.map((q) => ({ ...q, stone: null })) : picked.filter((q) => !ok(q)).map((q) => ({ ...q, stone: null, label: '✗' }))}
          hints={done === null ? [] : p.answer.map((q) => ({ ...q, rank: 0, text: label(q) }))}
        />
        {done === null ? (
          <button type="button" class="btn btn-primary btn-block" disabled={picked.length === 0} onClick={() => setDone(samePoints(picked, p.answer))}>
            确定
          </button>
        ) : (
          <>
            <div class="bold" style={{ color: done ? 'var(--ok)' : '#c2272d' }}>{done ? '✓ 全对' : '✗ 绿色是答案'}</div>
            <button type="button" class="btn btn-primary btn-block" onClick={next}>下一题</button>
          </>
        )}
      </div>
    </div>
  );
}

const COUNT_ROWS: { key: keyof TeachCount; label: string }[] = [
  { key: 'blackTwo', label: '● 活二' },
  { key: 'whiteTwo', label: '○ 活二' },
  { key: 'blackThree', label: '● 活三' },
  { key: 'whiteThree', label: '○ 活三' },
];

function Count() {
  const [seed, setSeed] = useState(newSeed);
  const [ans, setAns] = useState<Partial<TeachCount>>({});
  const [done, setDone] = useState(false);
  const p = useMemo(() => makeTeachPuzzle('count', seed), [seed]);
  const counts = p.counts!;
  const all = COUNT_ROWS.every((r) => ans[r.key] !== undefined);
  const right = COUNT_ROWS.every((r) => ans[r.key] === counts[r.key]);
  const next = () => {
    setSeed(newSeed());
    setAns({});
    setDone(false);
  };
  return (
    <div class="page">
      <BackBar title="数一数" onBack={() => goBack('/teach')} />
      <div class="stack" style={{ padding: '12px', gap: '10px' }}>
        <Board stones={p.stones} showNumbers={false} hideLastMark showCoords={false} />
        {COUNT_ROWS.map((r) => (
          <div key={r.key} class="row" style={{ gap: '6px' }}>
            <span style={{ width: '64px' }}>{r.label}</span>
            {[0, 1, 2, 3, 4].map((n) => {
              const on = ans[r.key] === n;
              const bad = done && on && n !== counts[r.key];
              return (
                <button
                  key={n}
                  type="button"
                  class={`btn btn-sm grow ${on ? 'btn-primary' : ''}`}
                  style={bad ? { background: '#c2272d', borderColor: '#c2272d' } : undefined}
                  onClick={() => !done && setAns({ ...ans, [r.key]: n })}
                >
                  {n}
                </button>
              );
            })}
            {done && ans[r.key] !== counts[r.key] ? <b style={{ color: 'var(--ok)' }}>{counts[r.key]}</b> : null}
          </div>
        ))}
        {done ? (
          <>
            <div class="bold" style={{ color: right ? 'var(--ok)' : '#c2272d' }}>{right ? '✓ 全对' : '✗ 绿字是答案'}</div>
            <button type="button" class="btn btn-primary btn-block" onClick={next}>下一题</button>
          </>
        ) : (
          <button type="button" class="btn btn-primary btn-block" disabled={!all} onClick={() => setDone(true)}>确定</button>
        )}
      </div>
    </div>
  );
}
