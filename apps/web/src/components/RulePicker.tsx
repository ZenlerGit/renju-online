/**
 * 选规则（建房弹窗、房间里改规则共用）：三层。
 * 第一层分组（有禁 / 无禁 / 趣味），第二层开局方式，同一方式下不止一条规则时第三层再选（AI 随机的手数、比赛规则、双人成棋的模式）。
 * 规则按 key 选：双人成棋的几条规则和无禁手是同一个规则 + 开局，只靠 key 区分。
 * 边角显示一块小棋盘标出黑第一手能下的点；指定可以打开面板勾选 26 种开局。
 */
import { createPortal } from 'preact/compat';
import { useState } from 'preact/hooks';
import { PICK_IDS, STANDARD_OPENING_LABELS, groupedRules, ruleMethodKey, ruleMethods, ruleOptionName, type Point, type SiteConfig, type SiteRule } from '@renju/core';
import { Pick } from './Pick.tsx';
import { RuleHelpButton } from './RuleHelp.tsx';

/** value 是选中规则的 key；picks 是指定开局勾选的（没有就是全选） */
export function RulePicker({ site, rules, value, picks: rawPicks, onPick, onPicks }: { site: SiteConfig; rules: SiteRule[]; value: string; picks?: string[]; onPick: (r: SiteRule) => void; onPicks: (p: string[]) => void }) {
  const [sheet, setSheet] = useState(false);
  const groups = groupedRules(site, rules);
  const choice = rules.find((r) => r.key === value) ?? rules[0];
  if (!choice) return null;
  const group = groups.find((g) => g.key === choice.group) ?? groups[0]!;
  const methods = ruleMethods(group.rules, site.openingMethods);
  const method = methods.find((m) => m.key === ruleMethodKey(choice)) ?? methods[0]!;
  const pickRule = (r: SiteRule | undefined) => r && onPick(r);
  const picks = rawPicks?.length ? rawPicks : PICK_IDS;
  const edge = choice.opening === 'edge' ? site.edgePoints[choice.rule === 'renju' ? 'renju' : 'freestyle'] : null;
  return (
    <>
      <div class="cs-row" data-guide="create-rules">
        <span class="cs-label">规则</span>
        <Pick label="规则分类" value={group.key} options={groups.map((g) => [g.key, g.name])} onChange={(k) => pickRule(groups.find((g) => g.key === k)?.rules[0])} wide />
        <Pick label="开局方式" value={method.key} options={methods.map((m) => [m.key, m.name])} onChange={(k) => pickRule(methods.find((m) => m.key === k)?.rules[0])} wide />
        {choice.duo ? null : <RuleHelpButton ruleKey={choice.key} />}
      </div>
      {method.third ? (
        <div class="cs-row">
          <span class="cs-label">{method.sub}</span>
          <Pick label={method.sub} value={choice.key} options={method.rules.map((r) => [r.key, ruleOptionName(r)])} onChange={(k) => pickRule(method.rules.find((r) => r.key === k))} wide />
        </div>
      ) : null}
      {choice.opening === 'pick' ? (
        <div class="cs-row">
          <span class="cs-label">局面</span>
          <button class="input grow rp-pick-btn" onClick={() => setSheet(true)}>
            <span class="bold">已选 {picks.length} / {PICK_IDS.length}</span>
            <span class="rp-link">编辑 ›</span>
          </button>
        </div>
      ) : null}
      {edge ? (
        <div class="rp-edge">
          <EdgeBoard points={edge} size={96} />
          <span class="small muted">黑第一手只能下在绿点，之后随便下。</span>
        </div>
      ) : null}
      {sheet ? <PickSheet picks={picks} onClose={() => setSheet(false)} onChange={onPicks} /> : null}
    </>
  );
}

/** 15 路小棋盘，绿点是边角开局黑第一手能下的点 */
export function EdgeBoard({ points, size }: { points: readonly Point[]; size: number }) {
  let grid = '';
  for (let i = 0; i < 15; i++) grid += `M0 ${i}H14M${i} 0V14`;
  return (
    <svg class="rp-edge-board" width={size} height={size} viewBox="-0.8 -0.8 15.6 15.6" role="img" aria-label={`能下的点 ${points.length} 个`}>
      <rect x="-0.8" y="-0.8" width="15.6" height="15.6" rx="0.4" fill="#e6c08a" />
      <path d={grid} stroke="#7a5428" stroke-width="0.07" fill="none" />
      {points.map((p) => <circle key={`${p.x},${p.y}`} cx={p.x} cy={p.y} r="0.42" fill="#1a6440" />)}
    </svg>
  );
}

const DIRECT = STANDARD_OPENING_LABELS.filter((x) => x.id.startsWith('direct-'));
const INDIRECT = STANDARD_OPENING_LABELS.filter((x) => x.id.startsWith('indirect-'));

/** 房间里规则旁边的「开局列表」：看房主选了哪些开局，不能改 */
export function PickListButton({ picks }: { picks?: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button class="rp-list-btn" onClick={() => setOpen(true)}>开局列表</button>
      {open ? <PickSheet picks={picks?.length ? picks : PICK_IDS} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/**
 * 指定开局的列表：直指、斜指各一列。
 * 有 onChange 时可以勾选，各列有全选，右上角管 26 种、旁边是完成；一种都没选时不能点完成，点外面关掉就不改。
 * 没有 onChange 时只能看，右上角是关闭。
 */
function PickSheet({ picks, onChange, onClose }: { picks: string[]; onChange?: (p: string[]) => void; onClose: () => void }) {
  const [on, setOn] = useState(() => new Set(picks));
  const set = (ids: string[], val: boolean) => {
    const next = new Set(on);
    for (const id of ids) (val ? next.add(id) : next.delete(id));
    setOn(next);
  };
  const all = (ids: string[]) => ids.every((id) => on.has(id));
  const toggleAll = (ids: string[]) => set(ids, !all(ids));
  const done = () => {
    onChange?.(PICK_IDS.filter((id) => on.has(id)));
    onClose();
  };
  const column = (title: string, list: typeof DIRECT) => {
    const ids = list.map((x) => x.id);
    return (
      <div class="rp-col">
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold small">{title}</span>
          {onChange ? <button class="rp-link-btn" onClick={() => toggleAll(ids)}>{all(ids) ? '全不选' : '全选'}</button> : null}
        </div>
        {list.map((x) => (
          <button key={x.id} class={`rp-item${on.has(x.id) ? ' on' : ''}`} aria-pressed={on.has(x.id)} disabled={!onChange} onClick={() => set([x.id], !on.has(x.id))}>
            <span aria-hidden="true">{on.has(x.id) ? '☑' : '☐'}</span>
            <OpeningThumb pattern={x.pattern} />
            <span>{x.name}</span>
          </button>
        ))}
      </div>
    );
  };
  return createPortal(
    <div class="overlay rp-overlay" onClick={onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="可以开的局面" onClick={(e) => e.stopPropagation()}>
        <div class="row rp-head">
          <span class="bold" style={{ fontSize: '16px' }}>{onChange ? '可以开的局面' : `开局列表（能开 ${picks.length} / ${PICK_IDS.length}）`}</span>
          {onChange ? <span class="row" style={{ gap: '8px' }}>
            <button class="rp-link-btn" onClick={() => toggleAll(PICK_IDS)}>{all(PICK_IDS) ? '全不选' : '全选'}</button>
            <button class="btn btn-accent btn-sm" disabled={on.size === 0} onClick={done}>{on.size ? `完成（${on.size}）` : '至少选一种'}</button>
          </span> : (
            <button class="rp-close" aria-label="关闭" onClick={onClose}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          )}
        </div>
        <div class="rp-cols">
          {column('直指 13 种', DIRECT)}
          {column('斜指 13 种', INDIRECT)}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 5×5 小棋盘：黑 1 在中间，画出黑 1、白 2、黑 3 */
function OpeningThumb({ pattern }: { pattern: [number, number, 'black' | 'white'][] }) {
  let grid = '';
  for (let i = 0; i < 5; i++) grid += `M0 ${i}H4M${i} 0V4`;
  return (
    <svg class="rp-thumb" viewBox="-0.6 -0.6 5.2 5.2" aria-hidden="true">
      <rect x="-0.6" y="-0.6" width="5.2" height="5.2" rx="0.3" fill="#e6c08a" />
      <path d={grid} stroke="#7a5428" stroke-width="0.06" fill="none" />
      {pattern.map(([x, y, s]) => <circle key={`${x},${y}`} cx={x + 2} cy={y + 2} r="0.42" fill={s === 'black' ? '#1d1d1d' : '#fbfbf8'} stroke={s === 'black' ? 'none' : '#333'} stroke-width="0.12" />)}
    </svg>
  );
}
