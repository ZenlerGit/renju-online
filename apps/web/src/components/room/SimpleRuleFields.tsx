import { duoDesc, DUO_NAMES, stepLabel, type DuoMode, type TeamId } from '@renju/core';
import { useSite } from '../../site.ts';
import './simple.css';

/** 简易模式建房和换规则共用的几行：局时、步时、我方执黑执白（规则一律无禁手） */
export interface SimpleRuleValue {
  minutes: number;
  moveSeconds: number;
  hostColor: 'black' | 'white';
  /** 每局不交换先后手 */
  keepFirstTeam: boolean;
}

/** 房主执子 → 先手队（执黑的队）；房主坐在 hostTeam 队 */
export function firstTeamFor(color: 'black' | 'white', hostTeam: TeamId): TeamId {
  return color === 'black' ? hostTeam : hostTeam === 0 ? 1 : 0;
}

function Row<T extends number | string>({ label, sub, value, options, onPick }: { label: string; sub: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <label class="s-row">
      <span class="s-row-lb">
        <b>{label}：</b>
        <small>{sub}</small>
      </span>
      <span class="s-select">
        <select
          aria-label={label}
          value={String(value)}
          onChange={(e) => {
            const raw = (e.currentTarget as HTMLSelectElement).value;
            onPick((typeof value === 'number' ? Number(raw) : raw) as T);
          }}
        >
          {options.map(([v, text]) => (
            <option key={String(v)} value={String(v)}>
              {text}
            </option>
          ))}
        </select>
        <i aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </i>
      </span>
    </label>
  );
}

/** 普通玩法 / 趣味玩法，和各自的几种：普通玩法选人数，趣味玩法选搅局的模式 */
export function SimpleKind({ size, duo, onSize, onDuo }: { size: number; duo: DuoMode | null; onSize: (size: number) => void; onDuo: (m: DuoMode) => void }) {
  const { simple, duo: fun } = useSite();
  const tab = (key: string | number, on: boolean, name: string, pick: () => void) => (
    <button key={key} role="tab" aria-selected={on} class={on ? 'on' : ''} onClick={pick}>{name}</button>
  );
  return (
    <>
      {fun.modes.length ? (
        <div class="s-tabs s-kind" role="tablist" aria-label="玩法">
          {tab('normal', !duo, '普通玩法', () => duo && onSize(simple.tabs[0]?.teamSize ?? 1))}
          {tab('fun', !!duo, '趣味玩法', () => !duo && onDuo(fun.modes[0]!))}
        </div>
      ) : null}
      <div class="s-tabs" role="tablist" aria-label={duo ? '趣味玩法' : '人数'}>
        {duo ? fun.modes.map((m) => tab(m, m === duo, DUO_NAMES[m], () => onDuo(m))) : simple.tabs.map((t) => tab(t.teamSize, t.teamSize === size, t.name, () => onSize(t.teamSize)))}
      </div>
      {duo ? <span class="s-note">{duoDesc(fun.texts, duo)}</span> : null}
    </>
  );
}

/** duo：搅局的步时是每一步的时间，不能不限 */
export function SimpleRuleFields({ value, onChange, hostColor, duo }: { value: SimpleRuleValue; onChange: (v: SimpleRuleValue) => void; hostColor: boolean; duo: boolean }) {
  const s = useSite().simple;
  const withCur = (list: number[], v: number) => (list.includes(v) ? list : [...list, v]);
  return (
    <div class="s-rows">
      <Row label="局时" sub="棋局可用总时间" value={value.minutes} options={withCur(s.minutes, value.minutes).map((m) => [m, `${m}分钟`])} onPick={(minutes) => onChange({ ...value, minutes })} />
      <Row label="步时" sub={duo ? '选点、猜点每一步' : '局时内每步时间'} value={value.moveSeconds} options={withCur(duo ? s.moveSeconds.filter(Boolean) : s.moveSeconds, value.moveSeconds).map((m) => [m, stepLabel(m)])} onPick={(moveSeconds) => onChange({ ...value, moveSeconds })} />
      {hostColor ? (
        <Row label="我方" sub="设置棋局先后手" value={value.hostColor} options={[['black', '执黑'], ['white', '执白']]} onPick={(c) => onChange({ ...value, hostColor: c })} />
      ) : null}
      {hostColor ? (
        <Row label="每局" sub="结束后先后手" value={value.keepFirstTeam ? 'keep' : 'swap'} options={[['swap', '交换'], ['keep', '不换']]} onPick={(c) => onChange({ ...value, keepFirstTeam: c === 'keep' })} />
      ) : null}
    </div>
  );
}
