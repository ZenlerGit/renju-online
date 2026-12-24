import { learnPoints, type Marks, type Point } from '@renju/core';
import { BOARD_VIEW, boardAt } from '../components/Board.tsx';

const xy = (p: Point) => ({ x: boardAt(p.x), y: boardAt(p.y) });

/** 盖在棋盘上的讲解标注 */
export function MarkLayer({ marks = {}, picked = [], ripple }: { marks?: Marks; picked?: readonly Point[]; ripple?: { p: Point; ok: boolean; n: number } | null }) {
  return (
    <svg class="ln-marks" viewBox={`0 0 ${BOARD_VIEW} ${BOARD_VIEW}`} aria-hidden="true">
      {marks.lines?.map((l) => {
        const ps = learnPoints(l.on).sort((a, b) => a.x - b.x || a.y - b.y).map(xy);
        const a = ps[0]!;
        const b = ps.at(-1)!;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const w = (l.label?.length ?? 0) * 11 + 12;
        const at = a.x === b.x ? { x: a.x + 28, y: (a.y + b.y) / 2 } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 25 };
        return (
          <g key={l.on + l.tone} class={`ln-line ${l.tone ?? 'gold'}`}>
            {l.thin ? (
              <path pathLength={1} d={`M${a.x} ${a.y}L${b.x} ${b.y}`} />
            ) : (
              <rect pathLength={1} x={-13} y={-13} width={len + 26} height="26" rx="13" transform={`translate(${a.x} ${a.y}) rotate(${(Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI})`} />
            )}
            {l.label ? (
              <g class="ln-tag">
                <rect x={at.x - w / 2} y={at.y - 9} width={w} height="18" rx="9" />
                <text x={at.x} y={at.y + 4}>{l.label}</text>
              </g>
            ) : null}
          </g>
        );
      })}
      {marks.arrows?.map((r) => {
        const a = xy(learnPoints(r.from)[0]!);
        const b = xy(learnPoints(r.to)[0]!);
        const t = Math.atan2(b.y - a.y, b.x - a.x);
        const tip = (d: number) => `${b.x - 9 * Math.cos(t + d)} ${b.y - 9 * Math.sin(t + d)}`;
        return <path key={r.from + r.to} class={`ln-arrow ${r.tone ?? 'blue'}`} d={`M${a.x} ${a.y}L${b.x} ${b.y}M${tip(0.5)}L${b.x} ${b.y}L${tip(-0.5)}`} />;
      })}
      {marks.dots?.flatMap((d) =>
        learnPoints(d.at).map((p) => {
          const c = xy(p);
          return (
            <g key={`${d.at}${p.x},${p.y}`} class={`ln-dot ${d.tone ?? 'red'}`}>
              <circle cx={c.x} cy={c.y} r="12.5" />
              {d.label ? <text x={c.x} y={c.y + 4}>{d.label}</text> : null}
            </g>
          );
        }),
      )}
      {learnPoints(marks.crosses).map((p) => {
        const c = xy(p);
        return <path key={`x${c.x},${c.y}`} class="ln-cross" d={`M${c.x - 6} ${c.y - 6}l12 12m0 -12l-12 12`} />;
      })}
      {picked.map((p) => <circle key={`p${p.x},${p.y}`} class="ln-picked" cx={xy(p).x} cy={xy(p).y} r="8" />)}
      {ripple ? <circle key={ripple.n} class={`ln-ripple ${ripple.ok ? 'ok' : 'bad'}`} cx={xy(ripple.p).x} cy={xy(ripple.p).y} r="12" /> : null}
    </svg>
  );
}
