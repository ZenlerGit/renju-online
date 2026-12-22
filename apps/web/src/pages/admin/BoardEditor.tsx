import { useState } from 'preact/hooks';
import { type StepBoard } from '@renju/core';
import { range } from './shared.tsx';

/** 规则说明里的小棋盘编辑器 */

// ---------- 小棋盘编辑器 ----------

export type Tool = 'b' | 'w' | 'ghost' | 'zone' | 'cross' | 'erase';

export const TOOLS: [Tool, string][] = [
  ['b', '黑子'],
  ['w', '白子'],
  ['ghost', '打点'],
  ['zone', '范围框'],
  ['cross', '禁手叉'],
  ['erase', '橡皮'],
];

/** 去掉空数组，免得存一堆 [] */
export function tidy(b: StepBoard): StepBoard {
  const out: StepBoard = {};
  if (b.n && b.n !== 9) out.n = b.n;
  if (b.stones?.length) out.stones = b.stones;
  if (b.ghosts?.length) out.ghosts = b.ghosts;
  if (b.zones?.length) out.zones = [...b.zones].sort((x, y) => x - y);
  if (b.crosses?.length) out.crosses = b.crosses;
  return out;
}

/** 棋子按放的顺序重新编号（只改原来是数字或空的编号，字母保留） */
export function renumber(stones: NonNullable<StepBoard['stones']>): NonNullable<StepBoard['stones']> {
  let n = 0;
  return stones.map(([x, y, c, label]) => {
    n += 1;
    return label === undefined || /^\d+$/.test(label) ? [x, y, c, String(n)] : [x, y, c, label];
  });
}

export function nextLetter(ghosts: NonNullable<StepBoard['ghosts']>): string {
  for (const ch of 'abcdefghijklmnopqrstuvwxyz') if (!ghosts.some((g) => g[2] === ch)) return ch;
  return '';
}

export function BoardEditor({ board, prev, onChange }: { board: StepBoard; prev?: StepBoard; onChange: (b: StepBoard) => void }) {
  const [tool, setTool] = useState<Tool>('b');
  const [letter, setLetter] = useState('');
  const [radius, setRadius] = useState(1);
  const [autoNum, setAutoNum] = useState(true);
  const n = board.n === 7 ? 7 : 9;
  const half = (n - 1) / 2;
  const size = 300;
  const pad = 20;
  const cell = (size - 2 * pad) / (n - 1);
  const px = (v: number) => size / 2 + v * cell;
  const stones = board.stones ?? [];
  const ghosts = board.ghosts ?? [];
  const crosses = board.crosses ?? [];
  const zones = board.zones ?? [];
  const at = <T extends [number, number, ...unknown[]]>(list: T[], x: number, y: number) => list.findIndex((p) => p[0] === x && p[1] === y);
  const suggested = letter || nextLetter(ghosts);

  const click = (x: number, y: number) => {
    const b: StepBoard = structuredClone(board);
    const s = (b.stones ??= []);
    const g = (b.ghosts ??= []);
    const cr = (b.crosses ??= []);
    const rm = () => {
      const i = at(s, x, y);
      if (i >= 0) s.splice(i, 1);
      const j = at(g, x, y);
      if (j >= 0) g.splice(j, 1);
      const k = at(cr, x, y);
      if (k >= 0) cr.splice(k, 1);
      return i >= 0 || j >= 0 || k >= 0;
    };
    if (tool === 'b' || tool === 'w') {
      const i = at(s, x, y);
      if (i >= 0 && s[i]![2] === tool) s.splice(i, 1);
      else {
        rm();
        s.push([x, y, tool]);
      }
      b.stones = autoNum ? renumber(s) : s.map(([x, y, c, l]) => (l === undefined ? [x, y, c] : [x, y, c, l]));
    } else if (tool === 'ghost') {
      if (at(g, x, y) >= 0) g.splice(at(g, x, y), 1);
      else {
        rm();
        g.push(suggested ? [x, y, suggested] : [x, y]);
        if (letter) setLetter('');
      }
      if (autoNum) b.stones = renumber(b.stones!);
    } else if (tool === 'cross') {
      if (at(cr, x, y) >= 0) cr.splice(at(cr, x, y), 1);
      else cr.push([x, y]);
    } else if (tool === 'erase') {
      rm();
      if (autoNum) b.stones = renumber(b.stones!);
    } else return;
    onChange(tidy(b));
  };

  const toggleZone = (r: number) => {
    const z = zones.includes(r) ? zones.filter((v) => v !== r) : [...zones, r];
    onChange(tidy({ ...board, zones: z }));
  };

  const pts = range(-half, half);
  return (
    <div class="adm-board-edit">
      <div class="adm-tools" role="toolbar" aria-label="棋盘工具">
        {TOOLS.map(([t, name]) => (
          <button key={t} class={`adm-tool${tool === t ? ' on' : ''}`} onClick={() => setTool(t)} aria-pressed={tool === t}>
            <ToolIcon t={t} />
            {name}
          </button>
        ))}
      </div>
      <div class="adm-tool-opts">
        {tool === 'b' || tool === 'w' ? (
          <label class="adm-inline">
            <input type="checkbox" checked={autoNum} onChange={(e) => setAutoNum((e.target as HTMLInputElement).checked)} />
            按放的顺序自动编号
          </label>
        ) : null}
        {tool === 'ghost' ? (
          <label class="adm-inline">
            点上写的字母
            <input class="adm-input adm-input-xs" value={letter} placeholder={nextLetter(ghosts) || '无'} maxLength={3} onInput={(e) => setLetter((e.target as HTMLInputElement).value.trim())} />
          </label>
        ) : null}
        {tool === 'zone' ? (
          <span class="adm-inline">
            以天元为中心的范围框（点一下加上 / 去掉）：
            {[1, 2, 3, 4].map((r) => (
              <button key={r} class={`adm-chip${zones.includes(r) ? ' on' : ''}`} onClick={() => toggleZone(r)} onMouseEnter={() => setRadius(r)} aria-pressed={zones.includes(r)}>
                {2 * r + 1}×{2 * r + 1}
              </button>
            ))}
          </span>
        ) : null}
        {tool === 'cross' ? <span class="adm-hint">点一下加红叉，再点一下去掉</span> : null}
        {tool === 'erase' ? <span class="adm-hint">点棋子、打点或红叉把它擦掉</span> : null}
      </div>
      <div class="adm-board-row">
        <svg class="adm-board" viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label="图解小棋盘，点交叉点编辑">
          <rect x="0" y="0" width={size} height={size} rx="10" fill="#E6C08A" />
          {pts.map((v) => (
            <g key={v}>
              <line x1={px(-half)} y1={px(v)} x2={px(half)} y2={px(v)} stroke="#7A5428" stroke-width="1" />
              <line x1={px(v)} y1={px(-half)} x2={px(v)} y2={px(half)} stroke="#7A5428" stroke-width="1" />
            </g>
          ))}
          <circle cx={px(0)} cy={px(0)} r="3" fill="#7A5428" />
          {zones.map((r) => (
            <rect key={r} x={px(-r) - cell * 0.45} y={px(-r) - cell * 0.45} width={2 * r * cell + cell * 0.9} height={2 * r * cell + cell * 0.9} fill="none" stroke="#2F5D4A" stroke-width="2.5" rx="4" />
          ))}
          {tool === 'zone' && !zones.includes(radius) ? (
            <rect x={px(-radius) - cell * 0.45} y={px(-radius) - cell * 0.45} width={2 * radius * cell + cell * 0.9} height={2 * radius * cell + cell * 0.9} fill="none" stroke="#2F5D4A" stroke-width="1.5" stroke-dasharray="4 4" rx="4" opacity="0.6" />
          ) : null}
          {ghosts.map(([x, y, l]) => (
            <g key={`g${x},${y}`}>
              <circle cx={px(x)} cy={px(y)} r={cell * 0.4} fill="rgba(255,255,255,0.35)" stroke="#1C1B19" stroke-width="1.5" stroke-dasharray="3 3" />
              {l ? (
                <text x={px(x)} y={px(y)} text-anchor="middle" dominant-baseline="central" font-size={cell * 0.45} font-weight="700" fill="#1C1B19">
                  {l}
                </text>
              ) : null}
            </g>
          ))}
          {stones.map(([x, y, c, l]) => (
            <g key={`s${x},${y}`}>
              <circle cx={px(x)} cy={px(y)} r={cell * 0.44} fill={c === 'b' ? '#1C1B19' : '#FBF8F1'} stroke="#1C1B19" stroke-width="1.2" />
              {l ? (
                <text x={px(x)} y={px(y)} text-anchor="middle" dominant-baseline="central" font-size={cell * 0.45} font-weight="700" fill={c === 'b' ? '#fff' : '#1C1B19'}>
                  {l}
                </text>
              ) : null}
            </g>
          ))}
          {crosses.map(([x, y]) => (
            <g key={`c${x},${y}`} stroke="#C2272D" stroke-width="3" stroke-linecap="round">
              <line x1={px(x) - cell * 0.28} y1={px(y) - cell * 0.28} x2={px(x) + cell * 0.28} y2={px(y) + cell * 0.28} />
              <line x1={px(x) + cell * 0.28} y1={px(y) - cell * 0.28} x2={px(x) - cell * 0.28} y2={px(y) + cell * 0.28} />
            </g>
          ))}
          {tool !== 'zone'
            ? pts.flatMap((y) =>
                pts.map((x) => (
                  <rect
                    key={`h${x},${y}`}
                    class="adm-hit"
                    x={px(x) - cell / 2}
                    y={px(y) - cell / 2}
                    width={cell}
                    height={cell}
                    onClick={() => click(x, y)}
                    aria-label={`(${x}, ${y})`}
                  />
                )),
              )
            : null}
        </svg>
        <div class="adm-board-side">
          <button class="adm-btn adm-btn-sm" disabled={!prev} onClick={() => prev && onChange(tidy(structuredClone(prev)))}>
            沿用上一步
          </button>
          <button
            class="adm-btn adm-btn-sm"
            onClick={() => {
              if (!stones.length && !ghosts.length && !crosses.length && !zones.length) return;
              if (confirm('清空这一步的棋盘？')) onChange(board.n === 7 ? { n: 7 } : {});
            }}
          >
            清空
          </button>
          <div class="adm-hint">
            {stones.length} 子 · {ghosts.length} 点 · {crosses.length} 叉
          </div>
        </div>
      </div>
    </div>
  );
}

export function ToolIcon({ t }: { t: Tool }) {
  if (t === 'b' || t === 'w') return <i class={`adm-ti stone ${t}`} aria-hidden="true" />;
  if (t === 'ghost') return <i class="adm-ti ghost" aria-hidden="true" />;
  if (t === 'zone') return <i class="adm-ti zone" aria-hidden="true" />;
  if (t === 'cross') return <i class="adm-ti cross" aria-hidden="true" />;
  return <i class="adm-ti erase" aria-hidden="true" />;
}
