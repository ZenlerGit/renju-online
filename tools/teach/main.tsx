import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { BOARD_SIZE, otherStone, parseCoord, toCoord, type Point, type Stone } from '@renju/core';
import { Board, type BoardStone } from '../../apps/web/src/components/Board.tsx';
import { playStone, unlockAudio } from '../../apps/web/src/sound.ts';
import { hush, speak } from './speech.ts';
import type { Beat, Color, Live, Marks, Note, TeachState } from './types.ts';
import './teach.css';

const COLORS: Record<Color, string> = { red: '#d92d20', green: '#1f9d55', blue: '#2563eb', yellow: '#e8a400' };
const KINDS: [Note['kind'], string][] = [
  ['look', '数材料'],
  ['trap', '有哪些陷阱'],
  ['answer', '正解'],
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

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** 这一段讲到第几句时棋盘的样子：没写的沿用前面的句子 */
function beatView(note: Note, beat: number): { moves: string[]; marks: Marks } {
  const upTo = note.beats.slice(0, beat + 1);
  const last = <K extends keyof Beat>(key: K) => upTo.findLast((b) => b[key] !== undefined)?.[key];
  return { moves: last('moves') ?? [], marks: last('marks') ?? {} };
}

/** 盖在棋盘上的标注：形状、箭头、圈 */
function MarkLayer({ marks }: { marks: Marks }) {
  return (
    <svg class="marks" viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <defs>
        {(Object.keys(COLORS) as Color[]).map((c) => (
          <marker key={c} id={`head-${c}`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto">
            <path d="M0 0L10 5L0 10z" fill={COLORS[c]} />
          </marker>
        ))}
      </defs>
      {marks.shapes?.map((s, i) => (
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
      {marks.arrows?.map((a, i) => {
        const from = xy(a.from);
        const to = xy(a.to);
        return from && to ? (
          <line key={`a${i}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={COLORS[a.color ?? 'green']} stroke-width="3.5" marker-end={`url(#head-${a.color ?? 'green'})`} />
        ) : null;
      })}
      {marks.circles?.map((c, i) => {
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
  const [playing, setPlaying] = useState(false);
  /** 每次开始或停止都换一个号，旧的那次播放看到号变了就停下 */
  const run = useRef(0);
  const live = useRef<Live | null>(null);
  /** 刚从头到尾讲完：再点讲解就从头开始 */
  const finished = useRef(false);
  useEffect(() => {
    speechSynthesis.getVoices();
    import.meta.hot!.on('teach:state', (s: TeachState) => {
      live.current = s.live;
      setState(s);
    });
    import.meta.hot!.send('teach:hello');
    return hush;
  }, []);
  if (!state) return null;

  const { queue, puzzle, lesson } = state;
  const setLive = (patch: Partial<Live>) => {
    const next = { ...live.current!, ...patch };
    live.current = next;
    setState((s) => s && { ...s, live: next });
    import.meta.hot!.send('teach:live', next);
  };
  const stop = () => {
    run.current++;
    finished.current = false;
    hush();
    setPlaying(false);
  };
  const order = KINDS.flatMap(([kind]) => lesson.notes.flatMap((n, i) => (n.kind === kind ? [i] : [])));

  /** 边念边摆：一句的语音和这句新下的子同时开始，都完了再讲下一句 */
  const play = async (fromNote: number, fromBeat: number) => {
    stop();
    unlockAudio();
    const id = run.current;
    setPlaying(true);
    for (const n of order.slice(order.indexOf(fromNote))) {
      const note = lesson.notes[n]!;
      for (let b = n === fromNote ? fromBeat : 0; b < note.beats.length; b++) {
        const { moves } = beatView(note, b);
        const now = live.current!.moves;
        let kept = 0;
        while (kept < now.length && now[kept] === moves[kept]) kept++;
        setLive({ note: n, beat: b, moves: moves.slice(0, kept) });
        const said = speak(note.beats[b]!.say);
        for (let k = kept + 1; k <= moves.length; k++) {
          await wait(700);
          if (run.current !== id) return;
          setLive({ moves: moves.slice(0, k) });
          playStone();
        }
        await said;
        await wait(350);
        if (run.current !== id) return;
      }
    }
    finished.current = true;
    setPlaying(false);
  };

  const shown = state.live;
  const note = shown.note === null ? undefined : lesson.notes[shown.note];
  const base = [...toStones(puzzle.black, () => 'black'), ...toStones(puzzle.white, () => 'white')];
  const turn = (i: number) => (i % 2 === 0 ? puzzle.side : otherStone(puzzle.side));
  const stones = [...base, ...toStones(shown.moves, turn)];
  const pick = (p: Point) => {
    if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
    stop();
    setLive({ moves: [...shown.moves, toCoord(p)] });
  };
  const at = queue.findIndex((p) => p.id === puzzle.id);
  const go = (i: number) => {
    stop();
    setLive({ id: queue[i]!.id, note: null, beat: 0, moves: [] });
  };

  return (
    <main>
      <section class="left">
        <header>
          <button disabled={at <= 0} onClick={() => go(at - 1)}>上一题</button>
          <h1>{puzzle.set} 第 {puzzle.no} 题 <b>{puzzle.side === 'black' ? '黑先' : '白先'}</b></h1>
          <button disabled={at === queue.length - 1} onClick={() => go(at + 1)}>下一题</button>
        </header>
        <div class="stage">
          <Board stones={stones} onPick={pick} showNumbers numberFrom={base.length} hideLastMark={shown.moves.length === 0} />
          {note ? <MarkLayer marks={beatView(note, shown.beat).marks} /> : null}
        </div>
        <div class="caption">{note?.beats[shown.beat]?.say}</div>
        <footer>
          <button class="play" disabled={!order.length} onClick={() => (playing ? stop() : shown.note === null || finished.current ? play(order[0]!, 0) : play(shown.note, shown.beat))}>
            {playing ? '⏸ 暂停' : '▶ 讲解'}
          </button>
          <span>{shown.moves.map((m, i) => `${i + 1}. ${m}`).join('　')}</span>
          <button disabled={!shown.moves.length} onClick={() => { stop(); setLive({ moves: shown.moves.slice(0, -1) }); }}>退一步</button>
          <button disabled={!shown.moves.length && !note} onClick={() => { stop(); setLive({ note: null, beat: 0, moves: [] }); }}>回到题目</button>
        </footer>
      </section>
      <aside>
        {KINDS.map(([kind, title]) => (
          <section key={kind}>
            <h2>{title}</h2>
            {lesson.notes.map((n, i) => n.kind === kind ? (
              <p key={i} class={`note${shown.note === i ? ' on' : ''}`}>
                {n.beats.map((b, k) => (
                  <span
                    key={k}
                    class={`beat${shown.note === i && shown.beat === k ? ' on' : ''}`}
                    onClick={() => { stop(); setLive({ note: i, beat: k, moves: beatView(n, k).moves }); }}
                  >
                    {b.say}
                  </span>
                ))}
                <small class={n.confirmed ? 'ok' : ''}>{n.confirmed ? '✓' : '待确认'}</small>
              </p>
            ) : null)}
          </section>
        ))}
      </aside>
    </main>
  );
}

render(<App />, document.getElementById('app')!);
