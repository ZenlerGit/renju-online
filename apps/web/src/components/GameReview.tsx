import { useRef } from 'preact/hooks';
import { MOVE_KIND_TEXT, toCoord, type KeyMove, type MoveKind, type Point } from '@renju/core';

/**
 * 整盘分析的两块界面：棋盘下的胜率曲线（换掉拖动条），和关键手的说明框。
 * 都站在中立的角度说：曲线中间是均势，往上黑优、往下白优；说明框只说局面怎么变。
 */

export const KIND_COLOR: Record<MoveKind, string> = { blunder: '#c2272d', mistake: '#e5484d', dubious: '#d99a00', good: '#1f9d55' };
const SIDE = ['黑', '白'] as const;
const pct = (w: number) => `${Math.round(w * 100)}%`;

const W = 300;
const H = 46;
const PAD = 4;

/**
 * 胜率曲线：横轴是第几手，纵轴是黑方胜率。能点、能拖，跳到那一手；关键手打点。
 * 分析中先画算完的部分，后面留空。gray：在推演里，离开了实战线。
 */
export function WinCurve({ curve, keys, depth, onGo, gray }: { curve: readonly number[]; keys: readonly KeyMove[]; depth: number; onGo: (n: number) => void; gray: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const n = Math.max(1, curve.length - 1);
  const x = (k: number) => PAD + (k / n) * (W - PAD * 2);
  const y = (v: number) => PAD + (1 - v) * (H - PAD * 2);
  let path = '';
  let area = '';
  let lastX = 0;
  curve.forEach((v, k) => {
    if (Number.isNaN(v)) return;
    path += `${path ? 'L' : 'M'}${x(k).toFixed(1)} ${y(v).toFixed(1)}`;
    lastX = x(k);
  });
  if (path) area = `${path}L${lastX.toFixed(1)} ${y(0.5)}L${x(0)} ${y(0.5)}Z`;
  const pick = (e: PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    const k = Math.round((((e.clientX - r.left) / r.width) * W - PAD) / ((W - PAD * 2) / n));
    onGo(Math.min(n, Math.max(0, k)));
  };
  return (
    <div class={`wc-wrap${gray ? ' gray' : ''}`}>
    <span class="wc-label top">黑优</span>
    <span class="wc-label bottom">白优</span>
    <svg
      ref={ref}
      class="wc"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="slider"
      aria-label="胜率曲线，点或拖动跳到某一手"
      aria-valuemin={0}
      aria-valuemax={n}
      aria-valuenow={depth}
      onPointerDown={(e) => {
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        pick(e);
      }}
      onPointerMove={(e) => e.buttons && pick(e)}
    >
      <rect class="wc-bg" x="0" y="0" width={W} height={H} rx="6" />
      <line class="wc-mid" x1={PAD} x2={W - PAD} y1={y(0.5)} y2={y(0.5)} />
      {area ? <path class="wc-area" d={area} /> : null}
      {path ? <path class="wc-line" d={path} vector-effect="non-scaling-stroke" /> : null}
      <line class="wc-cursor" x1={x(depth)} x2={x(depth)} y1="0" y2={H} vector-effect="non-scaling-stroke" />
      {keys.map((k) => {
        const v = curve[k.i + 1];
        return v === undefined || Number.isNaN(v) ? null : <circle key={k.i} cx={x(k.i + 1)} cy={y(v)} r="3.2" fill={KIND_COLOR[k.kind]} stroke="#fff" stroke-width="1" vector-effect="non-scaling-stroke" />;
      })}
    </svg>
    </div>
  );
}

export interface KeyBoxProps {
  /** 停在这一手关键手上（棋盘上已经下了这手） */
  km: KeyMove | null;
  /** 这一手下之前、下之后的黑方胜率 */
  curve: readonly number[];
  depth: number;
  move: Point | undefined;
  /** 下这手的人（组队时） */
  who?: string;
  line: Point[] | undefined;
  /** AI 变化摆到第几手；null 表示没在看 */
  lineStep: number | null;
  setLineStep: (n: number | null) => void;
  /** 这一手的变化还没算（门槛改过）：点了现算 */
  fillLine: () => void;
  filling: boolean;
  hasKeys: boolean;
}

/** 关键手的说明框（固定高度，翻手数时不跳动） */
export function KeyMoveBox({ km: k, curve, depth, move, who, line, lineStep, setLineStep, fillLine, filling, hasKeys }: KeyBoxProps) {
  if (!k || !move) {
    const v = curve[depth];
    return (
      <div class="kb">
        <span class="small">
          {depth === 0 ? '开局' : `第 ${depth} 手`}
          {v !== undefined && !Number.isNaN(v) ? ` · 局面 黑 ${pct(v)}` : ''}
        </span>
        <span class="tiny muted">{hasKeys ? '点“‹ 关键”“关键 ›”跳到关键手，曲线上的点也能点' : '这盘没有明显的失误和好手'}</span>
      </div>
    );
  }
  const before = curve[k.i]!;
  const after = curve[k.i + 1]!;
  const ai = line?.[0] ?? k.best;
  if (lineStep !== null && line) {
    return (
      <div class="kb">
        <div class="row" style={{ gap: '6px' }}>
          <span class="small bold grow" style={{ color: '#1d4ed8' }}>AI 变化 {lineStep} / {line.length}</span>
          <button class="btn btn-sm" disabled={lineStep <= 1} aria-label="变化后退一手" onClick={() => setLineStep(lineStep - 1)}>◀</button>
          <button class="btn btn-sm" disabled={lineStep >= line.length} aria-label="变化前进一手" onClick={() => setLineStep(lineStep + 1)}>▶</button>
          <button class="btn btn-sm" disabled={lineStep >= line.length} onClick={() => setLineStep(line.length)}>全部</button>
        </div>
        <div class="row" style={{ gap: '6px' }}>
          <span class="tiny muted grow">从第 {k.i + 1} 手起，AI 认为双方最好的下法；红虚线圈是实战落点</span>
          <button class="btn btn-sm" onClick={() => setLineStep(null)}>收起 AI 变化</button>
        </div>
      </div>
    );
  }
  return (
    <div class="kb">
      <span class="small bold" style={{ color: KIND_COLOR[k.kind] }}>
        第 {k.i + 1} 手 {SIDE[k.side]}
        {who ? `（${who}）` : ''} {MOVE_KIND_TEXT[k.kind]}
      </span>
      <div class="row" style={{ gap: '8px' }}>
        <span class="small grow">
          局面 黑 {pct(before)} → {pct(after)}
          <br />
          <span class="muted">实战 {toCoord(move)} · AI 选 {toCoord(ai)}</span>
        </span>
        {line && line.length ? (
          <button class="btn btn-sm btn-primary" onClick={() => setLineStep(line.length)}>AI 变化</button>
        ) : (
          <button class="btn btn-sm" disabled={filling} onClick={fillLine}>{filling ? '计算中…' : 'AI 变化'}</button>
        )}
      </div>
    </div>
  );
}
