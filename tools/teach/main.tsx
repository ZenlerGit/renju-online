import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { BOARD_SIZE, otherStone, parseCoord, toCoord, type Point, type Stone } from '@renju/core';
import { Board, type BoardStone } from '../../apps/web/src/components/Board.tsx';
import type { Color, Live, Note, TeachState } from './types.ts';
import './teach.css';

const COLORS: Record<Color, string> = { red: '#d92d20', green: '#1f9d55', blue: '#2563eb', yellow: '#e8a400' };
const KINDS: [Note['kind'], string][] = [
  ['look', '先看哪里'],
  ['why', '为什么这么下'],
  ['beware', '警惕什么'],
];

// 和 Board 的画法一致：边距 22、格距 24
const M = 22;
const G = 24;
const SIZE = M * 2 + G * (BOARD_SIZE - 1);
const xy = (coord: string) => {
  const p = parseCoord(coord);
  return p ? { x: M + p.x * G, y: M + p.y * G } : null;
};

function toStones(coords: string[], stone: (i: number) => Stone): BoardStone[] {
  return coords.flatMap((c, i) => {
    const p = parseCoord(c);
    return p ? [{ ...p, stone: stone(i) }] : [];
  });
}

/** 盖在棋盘上的标注：形状、箭头、圈 */
function Marks({ note }: { note: Note }) {
  return (
    <svg class="marks" viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <defs>
        {(Object.keys(COLORS) as Color[]).map((c) => (
          <marker key={c} id={`head-${c}`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto">
            <path d="M0 0L10 5L0 10z" fill={COLORS[c]} />
          </marker>
        ))}
      </defs>
      {note.shapes?.map((s, i) => (
        <polyline
          key={`s${i}`}
          points={s.points.map(xy).flatMap((p) => (p ? [`${p.x},${p.y}`] : [])).join(' ')}
          fill="none"
          stroke={COLORS[s.color ?? 'yellow']}
          stroke-width="25"
          stroke-linecap="round"
          stroke-linejoin="round"
          opacity="0.38"
        />
      ))}
      {note.arrows?.map((a, i) => {
        const from = xy(a.from);
        const to = xy(a.to);
        return from && to ? (
          <line key={`a${i}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={COLORS[a.color ?? 'green']} stroke-width="3.5" marker-end={`url(#head-${a.color ?? 'green'})`} />
        ) : null;
      })}
      {note.circles?.map((c, i) => {
        const p = xy(c.at);
        const color = COLORS[c.color ?? 'red'];
        return p ? (
          <g key={`c${i}`}>
            <circle cx={p.x} cy={p.y} r="12" fill="none" stroke={color} stroke-width="2.4" />
            {c.label ? <text x={p.x + 11} y={p.y - 8} fill={color}>{c.label}</text> : null}
          </g>
        ) : null;
      })}
    </svg>
  );
}

function App() {
  const [state, setState] = useState<TeachState | null>(null);
  useEffect(() => {
    import.meta.hot!.on('teach:state', setState);
    import.meta.hot!.send('teach:hello');
  }, []);
  if (!state) return null;

  const { queue, puzzle, lesson, live } = state;
  const setLive = (patch: Partial<Live>) => {
    const next = { ...live, ...patch };
    setState({ ...state, live: next });
    import.meta.hot!.send('teach:live', next);
  };
  const note = live.note === null ? undefined : lesson.notes[live.note];
  const base = [...toStones(puzzle.black, () => 'black'), ...toStones(puzzle.white, () => 'white')];
  const turn = (i: number) => (i % 2 === 0 ? puzzle.side : otherStone(puzzle.side));
  const stones = [...base, ...toStones(live.moves, turn)];
  const pick = (p: Point) => {
    if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
    setLive({ moves: [...live.moves, toCoord(p)] });
  };
  const at = queue.findIndex((p) => p.id === puzzle.id);
  const go = (i: number) => setLive({ id: queue[i]!.id, note: null, moves: [] });

  return (
    <main>
      <section class="left">
        <header>
          <button disabled={at <= 0} onClick={() => go(at - 1)}>上一题</button>
          <h1>{puzzle.set} 第 {puzzle.no} 题 <b>{puzzle.side === 'black' ? '黑先' : '白先'}</b></h1>
          <button disabled={at === queue.length - 1} onClick={() => go(at + 1)}>下一题</button>
        </header>
        <div class="stage">
          <Board stones={stones} onPick={pick} showNumbers numberFrom={base.length} hideLastMark={live.moves.length === 0} />
          {note ? <Marks note={note} /> : null}
        </div>
        <footer>
          <span>{live.moves.map((m, i) => `${i + 1}. ${m}`).join('　')}</span>
          <button disabled={!live.moves.length} onClick={() => setLive({ moves: live.moves.slice(0, -1) })}>退一步</button>
          <button disabled={!live.moves.length && !note} onClick={() => setLive({ note: null, moves: [] })}>回到题目</button>
        </footer>
      </section>
      <aside>
        {KINDS.map(([kind, title]) => (
          <section key={kind}>
            <h2>{title}</h2>
            {lesson.notes.map((n, i) => n.kind === kind ? (
              <button key={i} class={`note${live.note === i ? ' on' : ''}`} onClick={() => setLive({ note: i, moves: n.moves ?? [] })}>
                {n.text}
                <small class={n.confirmed ? 'ok' : ''}>{n.confirmed ? '✓' : '待确认'}</small>
              </button>
            ) : null)}
          </section>
        ))}
      </aside>
    </main>
  );
}

render(<App />, document.getElementById('app')!);
