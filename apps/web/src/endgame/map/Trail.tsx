import type { Stone } from '@renju/core';
import { useState } from 'preact/hooks';
import { hutX, trailArt, trailHeight, trailSegment, trailSpots } from './art.ts';
import { Scene, Seal } from './Scene.tsx';
import { chaptersOf, countSolved, resumeAt, takeJustLit, type PuzzleSet } from './trail.ts';

/** 困难模式才有：题号写在先走那方颜色的棋子上，做对了旁边写几手 */
export type HardInfo = Map<string, { side: Stone; moves: number }>;

/** 里面：一章一条爬山的路，做对的题点亮灯笼，路接到下一题 */
export function Trail({ seal, name, moves, sets, solved, last, seed, hard, onOpen }: { seal: string; name: string; moves: string; sets: PuzzleSet[]; solved: ReadonlySet<string>; last?: string; seed: number; hard?: HardInfo; onOpen: (set: PuzzleSet, index: number) => void }) {
  const chapters = chaptersOf(sets);
  const current = resumeAt(sets.flatMap((s) => s.ids), solved, last);
  const [lit] = useState(takeJustLit);
  const [at, setAt] = useState(() => {
    const has = (id: string | null | undefined) => (id ? chapters.findIndex((c) => c.ids.includes(id)) : -1);
    // 刚做对一章最后一题时先停在这一章，看着灯笼点亮，再从路牌去下一章
    const i = has(lit);
    return Math.max(0, i >= 0 ? i : has(current ?? last));
  });
  const [picking, setPicking] = useState(false);
  const ch = chapters[at]!;
  const n = ch.ids.length;
  const next = chapters[at + 1];
  const done = countSolved(ch.ids, solved);
  const title = (c: typeof ch) => `第 ${c.no} 章`;
  const cur = ch.ids.indexOf(current ?? '');
  const open = (i: number) => {
    setAt(i);
    setPicking(false);
  };

  return (
    <>
      <Scene
        kind={hard ? 'night' : 'day'}
        deps={[at]}
        layout={(screenH) => {
          const height = trailHeight(n, screenH);
          const spots = trailSpots(n, height);
          const focus = cur >= 0 ? cur : lit ? ch.ids.indexOf(lit) : 0;
          return { height, svg: trailArt(spots, height, seed + at, !!hard), focusY: spots[Math.max(0, focus)]![1] };
        }}
        head={
          <>
            <Seal text={seal} />
            <span class="em-info">
              <span class="em-line"><b>{name}</b><span>{moves}</span></span>
              <span class="em-line">
                <button type="button" class="em-pick" onClick={() => setPicking(true)}><span>{ch.set.name}</span> {title(ch)} ▾</button>
                <span class="num">{done} / {n}</span>
              </span>
              <span class="em-bar"><u style={{ width: `${(done / n) * 100}%` }} /></span>
            </span>
          </>
        }
      >
        {(height) => {
          const spots = trailSpots(n, height);
          const end = spots[n]!;
          return (
            <>
              <svg class="em-lit" width="375" height={height} aria-hidden="true">
                {ch.ids.map((id, i) => (solved.has(id) ? <path key={id} class={id === lit ? 'now' : ''} d={trailSegment(spots, i)} pathLength={1} /> : null))}
              </svg>
              {ch.ids.map((id, i) => {
                const [x, y] = spots[i]!;
                const ok = solved.has(id);
                const info = hard?.get(id);
                return (
                  <div key={id}>
                    <button type="button" data-fade aria-label={`第 ${ch.from + i + 1} 题${ok ? '，做对了' : ''}`} class={`em-node${ok ? ' ok' : info ? ` ${info.side}` : ''}${i === cur ? ' cur' : ''}${id === lit ? ' now' : ''}`} style={{ left: `${x}px`, top: `${y}px` }} onClick={() => onOpen(ch.set, ch.from + i)}>
                      {ok ? '✓' : ch.from + i + 1}
                    </button>
                    {i === cur ? <button type="button" data-fade class="em-start" style={{ left: `${x}px`, top: `${y + 56}px` }} onClick={() => onOpen(ch.set, ch.from + i)}>开始</button> : null}
                    {ok && info ? <span data-fade class="em-moves" style={{ top: `${y}px`, ...(x > 187 ? { right: `${375 - x + 36}px` } : { left: `${x + 36}px` }) }}>{info.moves} 手</span> : null}
                  </div>
                );
              })}
              {next ? (
                <button type="button" data-fade class="em-next" style={{ left: `${hutX(end[0])}px`, top: `${end[1] + 2}px` }} onClick={() => open(at + 1)}>
                  {next.set === ch.set ? title(next) : next.set.name}
                </button>
              ) : null}
            </>
          );
        }}
      </Scene>
      {picking ? (
        <div class="overlay" onClick={() => setPicking(false)}>
          <div class="sheet em-sheet" onClick={(e) => e.stopPropagation()}>
            {sets.filter((s) => s.ids.length).map((s) => (
              <section key={s.key}>
                {s.name ? <div class="em-sheet-name">{s.name}</div> : null}
                <div class="em-chapters">
                  {chapters.map((c, i) => {
                    if (c.set !== s) return null;
                    const k = countSolved(c.ids, solved);
                    return (
                      <button type="button" key={i} class={`${i === at ? 'on' : ''}${k === c.ids.length ? ' ok' : ''}`} ref={i === at ? (el) => el?.scrollIntoView({ block: 'center' }) : undefined} onClick={() => open(i)}>
                        <b>{c.no}</b>
                        <small class="num">{k === c.ids.length ? '✓' : `${k} / ${c.ids.length}`}</small>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
