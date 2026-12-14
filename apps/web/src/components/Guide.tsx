import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

/**
 * 新手引导：把页面上某个元素圈亮（其余变暗），旁边一张说明卡片，可以上一步 / 下一步 / 跳过。
 * 目标用 data-guide="名字" 标记；找不到目标时卡片居中显示（比如对局中重看引导）。
 * target 为 'wechat-menu' 时圈住页面右上角外面（微信自己的 ··· 按钮），箭头朝上。
 */
export interface GuideStep {
  /** data-guide 的值；给数组时用第一个找得到的（union 时圈住所有找得到的） */
  target?: string | string[];
  union?: boolean;
  chapter: string;
  title: string;
  body: ComponentChildren;
  /** 卡片里的示意图 */
  art?: ComponentChildren;
  /** 进入这一步前要做的事：打开分享弹窗、展开复盘位等 */
  onEnter?: () => void;
}

type Rect = { left: number; top: number; width: number; height: number };

const KEY = (name: string) => `renju.guide.${name}.v1`;
export const guideSeen = (name: string) => {
  try {
    return localStorage.getItem(KEY(name)) === '1';
  } catch {
    return true; // 无痕模式等存不了：不自动弹，免得每次都出现
  }
};
export const markGuideSeen = (name: string) => {
  try {
    localStorage.setItem(KEY(name), '1');
  } catch {
    /* 忽略 */
  }
};

function findTargets(target: GuideStep['target']): Element[] {
  if (!target) return [];
  const found: Element[] = [];
  for (const t of Array.isArray(target) ? target : [target]) {
    const el = document.querySelector(`[data-guide="${t}"]`);
    if (el && (el as HTMLElement).offsetParent !== null) found.push(el);
  }
  return found;
}

export function Guide({ name, steps, chapters, finishLabel, onClose }: { name: string; steps: GuideStep[]; chapters: string[]; finishLabel: string; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardH, setCardH] = useState(200);
  const cardRef = useRef<HTMLDivElement>(null);
  const step = steps[i]!;
  const last = i === steps.length - 1;

  const close = () => {
    markGuideSeen(name);
    onClose();
  };

  // 进入一步：先做准备动作，等页面画好再找目标、滚到中间
  useEffect(() => {
    step.onEnter?.();
    setRect(null);
    let scrolled = false;
    const measure = () => {
      if (step.target === 'wechat-menu') return setRect({ left: window.innerWidth - 60, top: -8, width: 56, height: 12 });
      const els = findTargets(step.target).slice(0, step.union ? undefined : 1);
      if (!els.length) return setRect(null);
      if (!scrolled) {
        scrolled = true;
        els[0]!.scrollIntoView({ block: 'center', behavior: 'auto' });
      }
      const rs = els.map((e) => e.getBoundingClientRect());
      const l = Math.min(...rs.map((x) => x.left));
      const t = Math.min(...rs.map((x) => x.top));
      const r = { left: l, top: t, width: Math.max(...rs.map((x) => x.right)) - l, height: Math.max(...rs.map((x) => x.bottom)) - t };
      setRect((old) => (old && old.left === r.left && old.top === r.top && old.width === r.width && old.height === r.height ? old : { left: r.left, top: r.top, width: r.width, height: r.height }));
    };
    const t0 = setTimeout(measure, 60);
    // 弹窗有动画、内容会变：持续跟一下
    const t1 = setInterval(measure, 250);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      clearTimeout(t0);
      clearInterval(t1);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [i]);

  useLayoutEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.offsetHeight);
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowRight') next();
      if (e.key === 'ArrowLeft' && i > 0) setI(i - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const next = () => (last ? close() : setI(i + 1));

  // 卡片放在目标下面，放不下就放上面；没有目标时居中
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 14;
  const P = 4; // 高亮框比目标大一圈
  let cardTop: number;
  let arrow: { x: number; up: boolean } | null = null;
  if (rect) {
    const below = rect.top + rect.height + P + gap;
    const above = rect.top - P - gap - cardH;
    if (below + cardH <= vh - 8 || above < 8) {
      cardTop = Math.min(Math.max(8, below), vh - cardH - 8);
      arrow = { x: rect.left + rect.width / 2, up: true };
    } else {
      cardTop = above;
      arrow = { x: rect.left + rect.width / 2, up: false };
    }
  } else {
    cardTop = Math.max(8, (vh - cardH) / 2);
  }
  const cardW = Math.min(420, vw - 24);
  const cardLeft = (vw - cardW) / 2;
  const arrowX = arrow ? Math.min(Math.max(arrow.x - cardLeft, 22), cardW - 22) : 0;

  return (
    <div class="guide" role="dialog" aria-modal="true" aria-label={`新手引导：${step.title}`}>
      {rect ? (
        <div class="guide-spot" style={{ left: `${rect.left - P}px`, top: `${rect.top - P}px`, width: `${rect.width + P * 2}px`, height: `${rect.height + P * 2}px` }} />
      ) : (
        <div class="guide-dim" />
      )}
      <div ref={cardRef} class="guide-card" style={{ top: `${cardTop}px`, left: `${cardLeft}px`, width: `${cardW}px` }}>
        {arrow ? <span class={`guide-arrow ${arrow.up ? 'up' : 'down'}`} style={{ left: `${arrowX - 7}px` }} /> : null}
        <div class="row" style={{ gap: '2px' }}>
          <span class="row grow" style={{ gap: '2px' }}>
            {chapters.map((c) => (
              <span key={c} class={`guide-tab${c === step.chapter ? ' on' : ''}`}>
                {c}
              </span>
            ))}
          </span>
          <span class="tiny muted num">
            {i + 1}/{steps.length}
          </span>
        </div>
        <b class="guide-title">{step.title}</b>
        <div class="guide-body">{step.body}</div>
        {step.art}
        <div class="row" style={{ gap: '8px', marginTop: '12px' }}>
          <span class="grow">
            {last ? null : (
              <button class="guide-skip" onClick={close}>
                跳过
              </button>
            )}
          </span>
          {i > 0 ? (
            <button class="btn btn-sm" style={{ minHeight: '36px' }} onClick={() => setI(i - 1)}>
              上一步
            </button>
          ) : null}
          <button class="btn btn-sm btn-ok" style={{ minHeight: '36px' }} onClick={next}>
            {last ? finishLabel : '下一步'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 房主专属说明：金色底 */
export function HostNote({ children }: { children: ComponentChildren }) {
  return (
    <div class="guide-host">
      <span class="guide-host-badge" aria-hidden="true">
        主
      </span>
      <b>房主专属</b>：{children}
    </div>
  );
}

/** 微信点 ··· 后的菜单示意，圈出要点的那一项 */
export function WeChatMenuArt({ pick }: { pick: 'send' | 'float' }) {
  const items: [string, string, boolean][] = [
    ['➤', '发送给朋友', pick === 'send'],
    ['◎', '分享到朋友圈', false],
    ['☆', '收藏', false],
    ['◐', '浮窗', pick === 'float'],
  ];
  return (
    <div class="guide-art wechat-art" aria-hidden="true">
      <div class="row" style={{ justifyContent: 'space-around' }}>
        {items.map(([icon, label, on]) => (
          <span key={label} class={`wechat-item${on ? ' on' : ''}`}>
            <span class="wechat-icon">{icon}</span>
            <span>{label}</span>
          </span>
        ))}
      </div>
      <div class="tiny muted" style={{ textAlign: 'center', marginTop: '6px' }}>
        （点 ··· 后弹出的微信菜单，示意）
      </div>
    </div>
  );
}

/** AI 分析示意：小棋盘上标出最佳点和胜率 */
export function AnalysisArt() {
  const n = 9;
  const pad = 10;
  const size = 128;
  const cell = (size - pad * 2) / (n - 1);
  const P = (v: number) => pad + (v + 4) * cell;
  const stones: [number, number, boolean, number][] = [
    [0, 0, true, 1],
    [1, -1, false, 2],
    [-1, 1, true, 3],
    [1, 1, false, 4],
    [-1, -1, true, 5],
    [1, 0, false, 6],
  ];
  const hints: [number, number, string, boolean][] = [
    [-1, 0, '胜', true],
    [2, 2, '62', false],
    [-2, -2, '48', false],
  ];
  const r = cell * 0.44;
  return (
    <div class="guide-art row" style={{ gap: '10px', alignItems: 'center' }} aria-hidden="true">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flex: 'none' }}>
        <rect width={size} height={size} rx="6" fill="#e6c08a" />
        {Array.from({ length: n }, (_, k) => (
          <path key={k} d={`M${pad} ${pad + k * cell}H${size - pad}M${pad + k * cell} ${pad}V${size - pad}`} stroke="#7a5428" stroke-width="0.8" />
        ))}
        {stones.map(([x, y, black, k]) => (
          <g key={k}>
            <circle cx={P(x)} cy={P(y)} r={r} fill={black ? '#1c1b19' : '#fff'} stroke="#1c1b19" stroke-width={black ? 0 : 1} />
            <text x={P(x)} y={P(y) + r * 0.42} text-anchor="middle" font-size={r * 1.15} font-weight="700" fill={black ? '#fff' : '#1c1b19'}>
              {k}
            </text>
          </g>
        ))}
        {hints.map(([x, y, t, best]) => (
          <g key={t}>
            <circle cx={P(x)} cy={P(y)} r={r + 1} fill={best ? '#1a7f4b' : 'rgba(255,255,255,0.85)'} stroke={best ? '#fff' : '#1a7f4b'} stroke-width="1.5" />
            <text x={P(x)} y={P(y) + r * 0.42} text-anchor="middle" font-size={r * (best ? 1.1 : 0.95)} font-weight="700" fill={best ? '#fff' : '#1a7f4b'}>
              {t}
            </text>
          </g>
        ))}
      </svg>
      <span class="small" style={{ lineHeight: 1.6 }}>
        <b style={{ color: '#1a7f4b' }}>最佳：黑必胜（3 手内）</b>
        <br />
        <span class="muted">其他点：62% · 48%</span>
      </span>
    </div>
  );
}
