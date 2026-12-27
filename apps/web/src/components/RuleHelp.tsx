import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { ComponentChildren } from 'preact';
import { DEFAULT_SITE_CONFIG, siteRuleOf, type OpeningId, type RuleId, type SiteConfig, type SiteRule, type StepBoard } from '@renju/core';
import { useSite } from '../site.ts';
import '../rulehelp.css';

/**
 * 规则说明（问号点开的玩法图解）。
 * - StepBoardSvg：一个小棋盘（中心 n×n），后台编辑页也用它预览。
 * - RuleHelpView：一条规则的完整说明，只依赖 props。
 * - RuleHelpButton：小圆 “?” 按钮，点开弹层；弹层顶部可以切换看别的规则。
 */

const WOOD = '#E6C08A';
const WOOD_LINE = '#7A5428';
const INK = '#1C1B19';
const RED = '#C2272D';

/** 小棋盘 SVG。坐标以天元为 (0,0)，x 向右、y 向下；超出 n×n 的点不画。 */
export function StepBoardSvg({ board, size = 140 }: { board: StepBoard; size?: number }) {
  const n = board.n === 7 ? 7 : 9;
  const half = (n - 1) / 2;
  const pad = size * 0.07;
  const cell = (size - 2 * pad) / (n - 1);
  const mid = size / 2;
  const px = (v: number) => mid + v * cell;
  const inside = (x: number, y: number) => Math.abs(x) <= half && Math.abs(y) <= half;
  const r = cell * 0.44;
  const font = cell * 0.52;
  const lines: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = pad + i * cell;
    lines.push(`M${pad} ${p}H${size - pad}M${p} ${pad}V${size - pad}`);
  }
  // 范围框：大的先画、颜色淡；小的后画、颜色深
  const zones = [...new Set((board.zones ?? []).filter((z) => z >= 0 && z <= half))].sort((a, b) => b - a);
  const label = (x: number, y: number, text: string, fill: string, small = false) => (
    <text x={px(x)} y={px(y) + font * 0.36} text-anchor="middle" font-size={small ? font * 0.92 : text.length > 1 ? font * 0.82 : font} font-weight="700" fill={fill}>
      {text}
    </text>
  );
  return (
    <svg class="rh-board" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="示意棋盘">
      <rect width={size} height={size} rx={size * 0.04} fill={WOOD} />
      {zones.map((z) => (
        <rect
          key={`z${z}`}
          x={mid - (z + 0.5) * cell}
          y={mid - (z + 0.5) * cell}
          width={(2 * z + 1) * cell}
          height={(2 * z + 1) * cell}
          rx={3}
          fill="rgba(47,93,74,0.13)"
          stroke="rgba(47,93,74,0.55)"
          stroke-width="0.8"
        />
      ))}
      <path d={lines.join('')} stroke={WOOD_LINE} stroke-width="0.8" fill="none" />
      <circle cx={mid} cy={mid} r={Math.max(1.6, cell * 0.13)} fill={WOOD_LINE} />
      {(board.stones ?? []).filter(([x, y]) => inside(x, y)).map(([x, y, c, t]) => (
        <g key={`s${x},${y}`}>
          <circle cx={px(x)} cy={px(y)} r={r} fill={c === 'b' ? INK : '#fff'} stroke={INK} stroke-width={c === 'b' ? 0 : 1} />
          {t ? label(x, y, t, c === 'b' ? '#fff' : INK) : null}
        </g>
      ))}
      {(board.ghosts ?? []).filter(([x, y]) => inside(x, y)).map(([x, y, t]) => (
        <g key={`g${x},${y}`}>
          <circle cx={px(x)} cy={px(y)} r={r} fill="#F7E6C8" stroke={INK} stroke-width="1.4" stroke-dasharray="3 2" />
          {t ? label(x, y, t, INK, true) : null}
        </g>
      ))}
      {(board.crosses ?? []).filter(([x, y]) => inside(x, y)).map(([x, y]) => {
        const d = r * 0.85;
        return <path key={`x${x},${y}`} d={`M${px(x) - d} ${px(y) - d}L${px(x) + d} ${px(y) + d}M${px(x) + d} ${px(y) - d}L${px(x) - d} ${px(y) + d}`} stroke={RED} stroke-width="2.4" stroke-linecap="round" />;
      })}
    </svg>
  );
}

/** 把 **加粗** 变成 <b>；换行保留 */
export function RichText({ text }: { text: string }) {
  const parts = text.split('**');
  return <>{parts.map((p, i) => (i % 2 === 1 ? <b key={i}>{p}</b> : p))}</>;
}

/** 黑棋禁手的三张示意图（有禁手规则的说明页页底） */
const FORBIDDEN_DEMOS: { name: string; tip: string; board: StepBoard }[] = [
  {
    name: '三三',
    tip: '一手成两个活三',
    board: { stones: [[-1, 0, 'b'], [1, 0, 'b'], [0, -1, 'b'], [0, 1, 'b']], crosses: [[0, 0]] },
  },
  {
    name: '四四',
    tip: '一手成两个四',
    board: { stones: [[-3, 0, 'b'], [-2, 0, 'b'], [-1, 0, 'b'], [0, -3, 'b'], [0, -2, 'b'], [0, -1, 'b']], crosses: [[0, 0]] },
  },
  {
    name: '长连',
    tip: '连成六个以上',
    board: { stones: [[-3, 0, 'b'], [-2, 0, 'b'], [-1, 0, 'b'], [1, 0, 'b'], [2, 0, 'b']], crosses: [[0, 0]] },
  },
];

/** 一条规则的完整说明（纯展示） */
export function RuleHelpView({ rule, boardSize = 132 }: { rule: SiteRule; boardSize?: number }) {
  const steps = rule.steps ?? [];
  const hasGhosts = steps.some((s) => s.board?.ghosts?.length);
  const hasZones = steps.some((s) => s.board?.zones?.length);
  return (
    <div class="rh-view">
      <div class="rh-head">
        <span class={`rh-group${rule.group === '有禁手' ? ' renju' : ''}`}>{rule.group}</span>
        <h2 class="rh-title">{rule.name}</h2>
      </div>
      {rule.desc ? <p class="rh-desc">{rule.desc}</p> : null}
      {hasGhosts || hasZones ? (
        <div class="rh-legend">
          {hasGhosts ? (
            <span>
              <i class="rh-key-ghost" aria-hidden="true" />
              {rule.rule === 'reverse' ? '虚线圈 = 图里说到的点：✓ 能下，冲 = 冲四，× 下了就输' : '虚线圈 = 打点（候选的第 5 手）'}
            </span>
          ) : null}
          {hasZones ? (
            <span>
              <i class="rh-key-zone" aria-hidden="true" />
              绿框 = 这一手能下的范围
            </span>
          ) : null}
        </div>
      ) : null}
      {steps.length === 0 ? <p class="rh-empty">这条规则还没有图解。</p> : null}
      <ol class="rh-steps">
        {steps.map((s, i) => (
          <li key={i} class="rh-step">
            {s.board ? <StepBoardSvg board={s.board} size={boardSize} /> : null}
            <div class="rh-step-body">
              <div class="rh-step-title">
                <span class="rh-num">{i + 1}</span>
                <b>{s.title}</b>
              </div>
              <p class="rh-step-text">
                <RichText text={s.text} />
              </p>
              {s.swap ? <span class="rh-swap">⇄ 这时对方可以交换颜色</span> : null}
            </div>
          </li>
        ))}
      </ol>
      {rule.showForbidden ? (
        <section class="rh-forbidden">
          <b class="rh-forbidden-title">黑棋禁手</b>
          <p class="rh-step-text">
            黑棋下在红叉处就<b>直接判负</b>（同时正好连成五个除外）；白棋没有禁手。
          </p>
          <div class="rh-forbidden-row">
            {FORBIDDEN_DEMOS.map((d) => (
              <figure key={d.name} class="rh-forbidden-item">
                <StepBoardSvg board={d.board} size={96} />
                <figcaption>
                  <b>{d.name}</b>
                  <span>{d.tip}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** 弹层：顶部横向切换规则，Esc / 点遮罩关闭 */
function RuleHelpSheet({ rules, initialKey, onClose }: { rules: SiteRule[]; initialKey: string; onClose: () => void }) {
  const [key, setKey] = useState(initialKey);
  const rule = rules.find((r) => r.key === key) ?? rules[0];
  const bodyRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prev;
    };
  }, []);
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
    tabsRef.current?.querySelector<HTMLElement>('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [key]);
  if (!rule) return null;
  return createPortal(
    <div
      class="rh-overlay"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="rh-sheet" role="dialog" aria-modal="true" aria-label={`规则说明：${rule.name}`}>
        <div class="rh-bar">
          <b>规则说明</b>
          <button type="button" class="rh-close" aria-label="关闭" onClick={onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {rules.length > 1 ? (
          <div class="rh-tabs" ref={tabsRef} role="tablist">
            {rules.map((r) => (
              <button key={r.key} type="button" role="tab" aria-selected={r.key === rule.key} class={`rh-tab${r.key === rule.key ? ' on' : ''}`} onClick={() => setKey(r.key)}>
                {r.name}
              </button>
            ))}
          </div>
        ) : null}
        <div class="rh-scroll" ref={bodyRef}>
          <RuleHelpView rule={rule} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 按 key 或 规则+开局 找站点规则；后台删掉了的就用出厂内容 */
function findRule(site: SiteConfig, ruleKey?: string, combo?: { rule: RuleId; opening: OpeningId }): SiteRule | undefined {
  for (const s of [site, DEFAULT_SITE_CONFIG]) {
    const r = ruleKey ? s.rules.find((x) => x.key === ruleKey) : combo ? siteRuleOf(s, combo) : undefined;
    if (r) return r;
  }
  return undefined;
}

/**
 * 小圆 “?” 按钮，点开看规则图解。
 * 用法：<RuleHelpButton ruleKey="rif" /> 或 <RuleHelpButton rule={config.rule} opening={config.opening} />
 */
export function RuleHelpButton({
  ruleKey,
  rule,
  opening,
  label,
  class: cls,
  children,
}: {
  ruleKey?: string;
  rule?: RuleId;
  opening?: OpeningId;
  /** 读屏用的按钮名；默认“规则说明：xx” */
  label?: string;
  class?: string;
  /** 自定义按钮内容；默认一个问号 */
  children?: ComponentChildren;
}) {
  const site = useSite();
  const [open, setOpen] = useState(false);
  const current = findRule(site, ruleKey, rule ? { rule, opening: opening ?? 'none' } : undefined);
  const enabled = site.rules.filter((r) => r.enabled);
  const list = current && !enabled.some((r) => r.key === current.key) ? [current, ...enabled] : enabled;
  return (
    <>
      <button
        type="button"
        class={`rh-btn${cls ? ` ${cls}` : ''}`}
        aria-label={label ?? `规则说明${current ? `：${current.name}` : ''}`}
        title="看规则说明"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {children ?? '?'}
      </button>
      {open && list.length ? <RuleHelpSheet rules={list} initialKey={current?.key ?? list[0]!.key} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
