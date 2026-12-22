import { stepLabel, type HostColor, type TeamId } from '@renju/core';
import { useSite } from '../../site.ts';
import './simple.css';

/** 简易模式建房和换规则共用的几行：每方局时、每步时间、房主执子（规则一律无禁手） */
export interface SimpleRuleValue {
  minutes: number;
  moveSeconds: number;
  hostColor: HostColor;
}

const HOST_COLORS: [HostColor, string][] = [
  ['black', '执黑'],
  ['white', '执白'],
  ['random', '随机'],
];

/** 房主执子 → 先手队（执黑的队）；房主坐在 hostTeam 队 */
export function firstTeamFor(color: HostColor, hostTeam: TeamId): TeamId {
  const other: TeamId = hostTeam === 0 ? 1 : 0;
  return color === 'black' ? hostTeam : color === 'white' ? other : Math.random() < 0.5 ? 0 : 1;
}

function Chips<T extends number | string>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div class="s-field">
      <span class="s-field-lb">{label}</span>
      <div class="s-chips" role="group" aria-label={label}>
        {options.map(([v, name]) => (
          <button key={String(v)} type="button" class={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onPick(v)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SimpleRuleFields({ value, onChange, hostColor }: { value: SimpleRuleValue; onChange: (v: SimpleRuleValue) => void; hostColor: boolean }) {
  const s = useSite().simple;
  const withCur = (list: number[], v: number) => (list.includes(v) ? list : [...list, v]);
  return (
    <>
      <Chips label="每方局时" value={value.minutes} options={withCur(s.minutes, value.minutes).map((m) => [m, `${m} 分钟`])} onPick={(minutes) => onChange({ ...value, minutes })} />
      <Chips label="每步时间" value={value.moveSeconds} options={withCur(s.moveSeconds, value.moveSeconds).map((m) => [m, stepLabel(m)])} onPick={(moveSeconds) => onChange({ ...value, moveSeconds })} />
      {hostColor ? <Chips label="我（房主）执子" value={value.hostColor} options={HOST_COLORS} onPick={(c) => onChange({ ...value, hostColor: c })} /> : null}
      <span class="s-note">无禁手 · 每局结束自动换先后手</span>
    </>
  );
}
