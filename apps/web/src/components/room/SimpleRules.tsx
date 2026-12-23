import { useState } from 'preact/hooks';
import { versusLabel, type ConfigPatch, type GameConfig, type TeamId } from '@renju/core';
import { useSite } from '../../site.ts';
import { track } from '../../track.ts';
import { SimpleRuleFields, firstTeamFor, type SimpleRuleValue } from './SimpleRuleFields.tsx';
import './simple.css';

/**
 * 简易模式的「更换规则」弹窗（屏幕中间，和建房一样）：人数（只有房主能改）、局时、步时、我方执黑执白（只有房主能选）。规则一律无禁手。
 * 房主确定直接生效；其他人提交后座位上的人投票。hostTeam：房主坐的队（没坐按 0 队）
 */
export function SimpleRulesSheet({ config, host, hostTeam, onClose, onSave }: { config: GameConfig; host: boolean; hostTeam: TeamId; onClose: () => void; onSave: (p: ConfigPatch) => void }) {
  const s = useSite().simple;
  const [size, setSize] = useState(config.teamSizes[0] === config.teamSizes[1] ? config.teamSizes[0] : 0);
  const [v, setV] = useState<SimpleRuleValue>({ minutes: Math.round(config.clock.gameSeconds / 60), moveSeconds: config.clock.moveSeconds, hostColor: config.hostColor === 'white' ? 'white' : 'black' });
  const clock = { gameSeconds: v.minutes * 60, moveSeconds: v.moveSeconds, incrementSeconds: 0 };
  const sameClock = JSON.stringify(clock) === JSON.stringify(config.clock) && config.rule === 'freestyle' && config.opening === 'none';
  const submit = () => {
    const rule = { rule: 'freestyle', opening: 'none', clock } as const;
    track('rule_change');
    onSave(host ? { ...rule, teamSizes: [size, size], hostColor: v.hostColor, firstTeam: firstTeamFor(v.hostColor, hostTeam) } : rule);
    onClose();
  };
  return (
    <div class="overlay s-center-overlay" onClick={onClose}>
      <div class="s-dialog" role="dialog" aria-modal="true" aria-label="更换规则" onClick={(e) => e.stopPropagation()}>
        <div class="s-head">
          <span class="s-title">更换规则</span>
          <button class="s-x" aria-label="关闭" onClick={onClose}>×</button>
        </div>
        <div class="s-body">
          {host ? (
            <div class="s-tabs" role="tablist" aria-label="人数">
              {s.tabs.map((t) => (
                <button key={t.teamSize} role="tab" aria-selected={size === t.teamSize} class={size === t.teamSize ? 'on' : ''} onClick={() => setSize(t.teamSize)}>
                  {t.name}
                </button>
              ))}
            </div>
          ) : (
            <span class="s-note">人数 {versusLabel(config)} · 只有房主能改</span>
          )}
          <SimpleRuleFields value={v} onChange={setV} hostColor={host} />
        </div>
        <span class="s-note s-center">{host ? '你是房主，确定后马上生效；别人改会发起投票' : '座位上的人都同意才更改'}</span>
        <div class="s-btns">
          <button class="s-cancel" onClick={onClose}>取消</button>
          <button class="s-ok" disabled={host ? size <= 0 : sameClock} onClick={submit}>
            {host ? '确定' : '发起更改'}
          </button>
        </div>
      </div>
    </div>
  );
}
