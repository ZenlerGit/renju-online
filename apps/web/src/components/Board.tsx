import { useMemo } from 'preact/hooks';
import { BOARD_SIZE, canUnban, columnName, type BoardSize, type DuoBanView, type DuoMark, type Point, type Stone } from '@renju/core';
import { debugNote } from '../engine/debug.ts';
import { twoFingerTap } from '../twoFingerTap.ts';

export interface BoardStone extends Point {
  stone: Stone;
}

export interface AnswerStep extends Point {
  stone: Stone;
  step: number;
  isEnd?: boolean;
}

interface Props {
  /** 鼠标右键、手机双指点一下：退一步；不能退时不传 */
  onBack?: () => void;
  /** 棋盘宽高，默认 15 路；只有趣味 VCF 会不一样 */
  size?: BoardSize;
  stones: readonly BoardStone[];
  /** 可落子时传入：点击交叉点 */
  onPick?: (p: Point) => void;
  /** 待确认的预览棋子 */
  preview?: (Point & { stone: Stone }) | null;
  /** 显示手数 */
  showNumbers?: boolean;
  /** 禁手点提示 */
  marks?: readonly Point[];
  /** 强制着法（反向五子棋）：只能下这些点，画绿色小圈 */
  allowed?: readonly Point[];
  /** 开局阶段：待确认的子（半透明）或打点（stone 为 null 时画空心圈），label 为圈里的字 */
  ghosts?: readonly (Point & { stone: Stone | null; label?: string })[];
  /** 整盘分析的 AI 变化：半透明、蓝边、带序号的子，叠在实战上 */
  aiLine?: readonly (Point & { stone: Stone; label: string })[];
  /** 整盘分析：实战落点画红色虚线圈 */
  ring?: Point | null;
  /** 局面分析的候选点：rank 0 为最佳点（醒目），text 为圈里的字（胜率） */
  hints?: readonly (Point & { rank: number; text: string })[];
  /** 复盘的变化：从第几颗子（下标）起是变化，手数用醒目的颜色标出 */
  altFrom?: number;
  /** 从第几颗子（下标）起才标序号、并从 1 开始数（图片识谱没认出手序时，自己摆的从 1 开始） */
  numberFrom?: number;
  /** 显示边上的坐标（默认显示） */
  showCoords?: boolean;
  /** 终局：连成五子的那几颗（画金圈 + 金线） */
  winLine?: readonly Point[];
  /** 终局：判负的那一手（禁手），画红叉 */
  badMove?: Point | null;
  /** 隐藏最后一手的红三角/红圈标记（用于残局初始摆盘，避免误导先手方） */
  hideLastMark?: boolean;
  /** 练习看答案覆盖层：不污染 stones，黑白用不同颜色序号区分 */
  answerSteps?: readonly AnswerStep[];
  /** 打谱：空点上的字（谱里的棋盘文字），没有字就画一个小圆点（下一步可走的点）；tone 决定颜色 */
  labels?: readonly (Point & { text?: string; tone?: 'good' | 'bad' | 'plain'; /** 写在这种颜色的圆底上 */ fill?: string })[];
  /** 搅局：? 待猜、好点、干扰点、♥ 猜中 */
  duoMarks?: readonly DuoMark[];
  /** 搅局的禁点：红色禁止圈，中间是不能下的颜色（双方都不能下就没有），角上是还剩几回合 */
  bans?: readonly DuoBanView[];
  /** 正在挑一个禁点消除：禁点闪动 */
  bansPick?: boolean;
}

/** 这种底色上用黑字还是白字看得清 */
export function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#1c1b19' : '#fff';
}

const LABEL_COLOR = { good: '#15803d', bad: '#c2272d', plain: '#1d4ed8' } as const;
const DUO_MARK = { q: ['?', '#2f5d4a', '#fff'], star: ['✓', '#f2b84b', '#3a2a06'], fake: ['✕', '#c8343c', '#fff'], heart: ['♥', '#2f5d4a', '#fff'] } as const;

const M = 22; // 边距（放坐标）
const G = 24; // 格距
const FULL: BoardSize = { w: BOARD_SIZE, h: BOARD_SIZE };
const at = (i: number) => M + i * G;
/** 盖在棋盘上的图层用：画布边长、第 i 路的位置 */
export const BOARD_VIEW = M * 2 + G * (BOARD_SIZE - 1);
export { at as boardAt };
const STARS: [number, number][] = [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]];

/**
 * 棋盘：纯展示 + 点击。用 SVG 绘制，按容器宽度缩放。
 * 复盘、AI 对战、残局都复用它。
 */
export function Board({ size = FULL, stones, onPick, onBack, preview, showNumbers, marks, allowed, ghosts, aiLine, ring, hints, altFrom, numberFrom, showCoords = true, winLine, badMove, hideLastMark, answerSteps, duoMarks, bans, bansPick, labels }: Props) {
  const { w, h } = size;
  const width = M * 2 + G * (w - 1);
  const height = M * 2 + G * (h - 1);
  const tap = useMemo(twoFingerTap, []);
  const handleClick = (e: MouseEvent) => {
    if (!onPick) return;
    const svg = e.currentTarget as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    const scale = width / rect.width;
    const x = Math.round(((e.clientX - rect.left) * scale - M) / G);
    const y = Math.round(((e.clientY - rect.top) * scale - M) / G);
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    onPick({ x, y });
  };

  let grid = '';
  for (let i = 0; i < h; i++) grid += `M${M} ${at(i)}H${at(w - 1)}`;
  for (let i = 0; i < w; i++) grid += `M${at(i)} ${M}V${at(h - 1)}`;
  const last = stones[stones.length - 1];
  const lastNumbered = showNumbers && (numberFrom === undefined || stones.length - 1 >= numberFrom);

  return (
    <svg
      class="board"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`棋盘，已下 ${stones.length} 手`}
      onClick={handleClick}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        tap.down(e);
        if (e.pointerType === 'mouse' && e.button === 2) onBack?.();
      }}
      onPointerMove={tap.move}
      onPointerUp={(e) => {
        if (!tap.up(e)) return;
        debugNote('input', `双指点一下${onBack ? '，退一步' : '，这里不能退'}`);
        onBack?.();
      }}
      onPointerCancel={tap.cancel}
      style={{ cursor: onPick ? 'pointer' : 'default' }}
    >
      <defs>
        <linearGradient id="g-board" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="var(--board-hi, #f1d29c)" />
          <stop offset="100%" stop-color="var(--board-fill, #e6c08a)" />
        </linearGradient>
        <radialGradient id="g-black" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stop-color="var(--stone-b-hi, #5a5650)" />
          <stop offset="100%" stop-color="var(--stone-b, #141311)" />
        </radialGradient>
        <radialGradient id="g-white" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stop-color="var(--stone-w-hi, #ffffff)" />
          <stop offset="100%" stop-color="var(--stone-w, #dad5cb)" />
        </radialGradient>
      </defs>
      <rect class="board-surface" width={width} height={height} fill="url(#g-board)" />
      <path class="board-lines" d={grid} stroke="#7a5428" stroke-width="1" fill="none" />
      {/* 坐标四边都有：字母在上下，数字在左右（水印不放棋盘上，放在棋盘正下方） */}
      {w === BOARD_SIZE && h === BOARD_SIZE && STARS.map(([x, y]) => (
        <circle class="board-star" key={`s${x}${y}`} cx={at(x)} cy={at(y)} r="3" fill="#7a5428" />
      ))}
      {showCoords && Array.from({ length: w }, (_, i) => columnName(i)).flatMap((ch, i) => [
        <text class="board-coord" key={`c${i}`} x={at(i)} y={height - 6} font-size="9" text-anchor="middle" fill="#6e4a1e">
          {ch}
        </text>,
        <text class="board-coord" key={`ct${i}`} x={at(i)} y={12} font-size="9" text-anchor="middle" fill="#6e4a1e">
          {ch}
        </text>,
      ])}
      {showCoords && Array.from({ length: h }, (_, i) => [
        <text class="board-coord" key={`r${i}`} x={8} y={at(i) + 3} font-size="9" text-anchor="middle" fill="#6e4a1e">
          {h - i}
        </text>,
        <text class="board-coord" key={`rr${i}`} x={width - 8} y={at(i) + 3} font-size="9" text-anchor="middle" fill="#6e4a1e">
          {h - i}
        </text>,
      ])}
      {allowed?.map((p) => (
        <circle key={`a${p.x}-${p.y}`} cx={at(p.x)} cy={at(p.y)} r={7} fill="rgba(31,157,85,0.18)" stroke="#1f9d55" stroke-width={1.6} />
      ))}
      {marks?.map((p) => (
        <text key={`m${p.x}-${p.y}`} x={at(p.x)} y={at(p.y) + 6} font-size="18" font-weight="700" text-anchor="middle" fill="#c2272d">
          ×
        </text>
      ))}
      {labels?.map((l) => {
        const color = LABEL_COLOR[l.tone ?? 'plain'];
        return l.text ? (
          <g key={`l${l.x}-${l.y}`} style={{ pointerEvents: 'none' }}>
            <circle cx={at(l.x)} cy={at(l.y)} r={9} fill={l.fill ?? 'url(#g-board)'} stroke={l.fill ? '#1c1b19' : 'none'} stroke-width={0.7} />
            <text x={at(l.x)} y={at(l.y) + 4} font-size={l.text.length > 2 ? 8 : 11} font-weight="800" text-anchor="middle" fill={l.fill ? inkOn(l.fill) : color}>
              {l.text.slice(0, 4)}
            </text>
          </g>
        ) : (
          <circle key={`l${l.x}-${l.y}`} cx={at(l.x)} cy={at(l.y)} r={4} fill={color} opacity={0.75} style={{ pointerEvents: 'none' }} />
        );
      })}
      {stones.map((s, i) => {
        // 复盘里自己摆的子（推演）：外面一圈橙色，手数也用橙色，和实战的子一眼分开
        const alt = altFrom !== undefined && i >= altFrom;
        return (
        <g key={`${s.x}-${s.y}`} class={i === stones.length - 1 ? 'stone-new' : undefined}>
          <circle
            cx={at(s.x)}
            cy={at(s.y)}
            r={10.5}
            fill={s.stone === 'black' ? 'url(#g-black)' : 'url(#g-white)'}
            stroke={alt ? '#f08c00' : s.stone === 'white' ? '#8f887b' : 'none'}
            stroke-width={alt ? 2.2 : 0.8}
          />
          {showNumbers && (numberFrom === undefined || i >= numberFrom) ? (
            <text x={at(s.x)} y={at(s.y) + 3.5} font-size="10" font-weight="700" text-anchor="middle" fill={alt ? (s.stone === 'black' ? '#ffb347' : '#d4570f') : s.stone === 'black' ? '#fff' : '#1c1b19'} font-style={alt ? 'italic' : undefined}>
              {i + 1 - (numberFrom ?? 0)}
            </text>
          ) : null}
        </g>
        );
      })}
      {ghosts?.map((g) => (
        <g key={`g${g.x}-${g.y}`}>
          <circle
            cx={at(g.x)}
            cy={at(g.y)}
            r={10.5}
            fill={g.stone === 'black' ? '#1c1b19' : g.stone === 'white' ? '#ffffff' : 'rgba(255,255,255,0.35)'}
            stroke={g.stone === null ? '#c2272d' : '#1c1b19'}
            stroke-width={g.stone === null ? 1.6 : 1}
            stroke-dasharray={g.stone === null ? '3 2' : undefined}
            opacity={g.stone === null ? 1 : 0.55}
          />
          {g.label ? (
            <text x={at(g.x)} y={at(g.y) + 3.5} font-size="10" font-weight="700" text-anchor="middle" fill={g.stone === 'black' ? '#fff' : '#c2272d'}>
              {g.label}
            </text>
          ) : null}
        </g>
      ))}
      {aiLine?.map((g) => (
        <g key={`ai${g.x}-${g.y}`} style={{ pointerEvents: 'none' }}>
          <circle cx={at(g.x)} cy={at(g.y)} r={10.5} fill={g.stone === 'black' ? 'rgba(28,27,25,0.62)' : 'rgba(255,255,255,0.72)'} stroke="#2563eb" stroke-width={1.8} />
          <text x={at(g.x)} y={at(g.y) + 3.5} font-size="10" font-weight="800" text-anchor="middle" fill={g.stone === 'black' ? '#dbe7ff' : '#1d4ed8'}>
            {g.label}
          </text>
        </g>
      ))}
      {ring ? <circle cx={at(ring.x)} cy={at(ring.y)} r={12.5} fill="none" stroke="#e5242b" stroke-width="2" stroke-dasharray="3.5 2.5" style={{ pointerEvents: 'none' }} /> : null}
      {hints?.map((h) => (
        <g key={`h${h.x}-${h.y}`}>
          <circle
            cx={at(h.x)}
            cy={at(h.y)}
            r={10.5}
            fill={h.rank === 0 ? '#1a6440' : 'rgba(255,255,255,0.85)'}
            stroke={h.rank === 0 ? '#ffffff' : '#1a6440'}
            stroke-width={h.rank === 0 ? 1.6 : 1.4}
          />
          <text x={at(h.x)} y={at(h.y) + 3.2} font-size="8.5" font-weight="700" text-anchor="middle" fill={h.rank === 0 ? '#ffffff' : '#1a6440'}>
            {h.text}
          </text>
        </g>
      ))}
      {answerSteps?.map((a) => (
        <g key={`ans-${a.step}-${a.x}-${a.y}`} style={{ pointerEvents: 'none' }}>
          <circle
            cx={at(a.x)}
            cy={at(a.y)}
            r={a.isEnd ? 11 : 10.5}
            fill={a.stone === 'black' ? 'rgba(28, 27, 25, 0.92)' : 'rgba(255, 255, 255, 0.95)'}
            stroke={a.isEnd ? '#e5242b' : a.stone === 'black' ? '#f08c00' : '#2563eb'}
            stroke-width={a.isEnd ? 2.4 : 1.8}
          />
          <text
            x={at(a.x)}
            y={at(a.y) + 3.6}
            font-size={a.step >= 10 ? '9.2' : '10.5'}
            font-weight="800"
            text-anchor="middle"
            fill={a.stone === 'black' ? '#ffd166' : '#1d4ed8'}
          >
            {a.step}
          </text>
        </g>
      ))}
      {/* 最后一手：红色小三角；显示手数时数字占了中间，改成红圈 */}
      {last && !lastNumbered && !hideLastMark ? <path d={`M${at(last.x)} ${at(last.y) - 5.5}L${at(last.x) + 5} ${at(last.y) + 3.5}L${at(last.x) - 5} ${at(last.y) + 3.5}Z`} fill="#e5242b" stroke={last.stone === 'black' ? 'none' : '#fff'} stroke-width="0.6" style={{ pointerEvents: 'none' }} /> : null}
      {last && lastNumbered && !hideLastMark ? <circle cx={at(last.x)} cy={at(last.y)} r={11.5} fill="none" stroke="#e5242b" stroke-width="2" style={{ pointerEvents: 'none' }} /> : null}
      {winLine && winLine.length >= 2 ? (
        <g class="win-line" style={{ pointerEvents: 'none' }}>
          <line
            class="win-stroke"
            x1={at(winLine[0]!.x)}
            y1={at(winLine[0]!.y)}
            x2={at(winLine[winLine.length - 1]!.x)}
            y2={at(winLine[winLine.length - 1]!.y)}
            pathLength={1}
          />
          {winLine.map((p, i) => (
            <circle key={`w${p.x}-${p.y}`} class="win-ring" style={{ animationDelay: `${0.1 + i * 0.07}s` }} cx={at(p.x)} cy={at(p.y)} r={12.2} />
          ))}
        </g>
      ) : null}
      {badMove ? (
        <g class="bad-move" style={{ pointerEvents: 'none' }}>
          <circle cx={at(badMove.x)} cy={at(badMove.y)} r={12.5} fill="none" stroke="#d92d20" stroke-width="2.2" />
          <path d={`M${at(badMove.x) - 6} ${at(badMove.y) - 6}L${at(badMove.x) + 6} ${at(badMove.y) + 6}M${at(badMove.x) + 6} ${at(badMove.y) - 6}L${at(badMove.x) - 6} ${at(badMove.y) + 6}`} stroke="#d92d20" stroke-width="2.6" stroke-linecap="round" />
        </g>
      ) : null}
      {bans?.map((b) => (
        <g key={`b${b.x}-${b.y}${b.opening ? 'o' : ''}`} class={`duo-pop${b.opening ? ' duo-ban-open' : bansPick && canUnban(b) ? ' duo-ban-pick' : ''}`} style={{ pointerEvents: 'none' }}>
          <circle cx={at(b.x)} cy={at(b.y)} r={9} fill="#fff" opacity={0.8} />
          <circle cx={at(b.x)} cy={at(b.y)} r={9} fill="none" stroke="#d92d20" stroke-width="2.4" />
          <path d={`M${at(b.x) - 6.4} ${at(b.y) - 6.4}l12.8 12.8`} stroke="#d92d20" stroke-width="2.4" />
          {b.stone !== 'both' ? <circle cx={at(b.x)} cy={at(b.y)} r={4.6} fill={b.stone === 'black' ? '#111' : '#fff'} stroke="#111" stroke-width="1" /> : null}
          {b.left ? <text x={at(b.x) + 9} y={at(b.y) - 5} font-size="11" font-weight="800" text-anchor="middle" fill="#d92d20" stroke="#fff" stroke-width="2.5" paint-order="stroke">{b.left}</text> : null}
        </g>
      ))}
      {duoMarks?.map((m) => (
        <g key={`d${m.kind}${m.x}-${m.y}${m.soft ? 's' : ''}`} class={`duo-pop${m.soft ? ' duo-soft' : ''}`} style={{ pointerEvents: 'none' }}>
          <circle cx={at(m.x)} cy={at(m.y)} r={11} fill={DUO_MARK[m.kind][1]} stroke="#fff" stroke-width="1.6" />
          <text x={at(m.x)} y={at(m.y) + 5} font-size="14" font-weight="800" text-anchor="middle" fill={DUO_MARK[m.kind][2]}>
            {DUO_MARK[m.kind][0]}
          </text>
        </g>
      ))}
      {preview ? (
        <g key={`p${preview.x}-${preview.y}`} class="board-preview">
          {/* 预览：一个转动的虚线小圈，颜色跟要下的棋子；圈不超过半格，不压旁边的子；再点同一处落子 */}
          <circle class={`board-preview-ring ${preview.stone === 'black' ? 'bk' : 'wh'}`} cx={at(preview.x)} cy={at(preview.y)} r={9.5} fill="none" stroke-width="2.2" stroke-dasharray="4.2 3.26" stroke-linecap="round" />
        </g>
      ) : null}
    </svg>
  );
}
