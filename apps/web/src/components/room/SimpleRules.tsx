import { useState } from 'preact/hooks';
import { versusLabel, type ConfigPatch, type GameConfig } from '@renju/core';
import { useSite } from '../../site.ts';
import { simpleRules, simpleSettings } from './simple.ts';
import './simple.css';

/**
 * 简易模式的「更换规则」：人数（只有房主能改）、规则、每方时间。步时不限、不加时。
 * 房主保存直接生效；其他人提交后座位上的人投票。
 */
export function SimpleRulesSheet({ config, host, onClose, onSave }: { config: GameConfig; host: boolean; onClose: () => void; onSave: (p: ConfigPatch) => void }) {
  const site = useSite();
  const s = simpleSettings(site);
  const rules = simpleRules(site, s);
  const [size, setSize] = useState(config.teamSizes[0] === config.teamSizes[1] ? config.teamSizes[0] : 0);
  const [ruleKey, setRuleKey] = useState(rules.find((r) => r.rule === config.rule && r.opening === config.opening)?.key ?? '');
  const curMin = config.clock.moveSeconds === 0 && config.clock.incrementSeconds === 0 ? config.clock.gameSeconds / 60 : 0;
  const [minutes, setMinutes] = useState(s.minutes.includes(curMin) ? curMin : 0);
  const rule = rules.find((r) => r.key === ruleKey);
  const sizeOk = !host || size > 0;
  const ready = !!rule && minutes > 0 && sizeOk;
  const unchanged = !!rule && rule.rule === config.rule && rule.opening === config.opening && minutes === curMin && (!host || (config.teamSizes[0] === size && config.teamSizes[1] === size));
  const submit = () => {
    if (!rule || !ready) return;
    const clock = { gameSeconds: minutes * 60, moveSeconds: 0, incrementSeconds: 0 };
    onSave(host ? { teamSizes: [size, size] as [number, number], rule: rule.rule, opening: rule.opening, clock } : { rule: rule.rule, opening: rule.opening, clock });
    onClose();
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog s-sheet" role="dialog" aria-label="更换规则" onClick={(e) => e.stopPropagation()}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>更换规则</span>
          <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={onClose}>取消</button>
        </div>
        <span class="tiny muted">{host ? '你是房主，确定后立即生效，所有人重新准备。' : '提交后座位上的人投票，都同意才更改。'}</span>
        {host ? (
          <div class="s-tabs" role="tablist" aria-label="人数">
            {s.tabs.map((t) => (
              <button key={t.teamSize} role="tab" aria-selected={size === t.teamSize} class={size === t.teamSize ? 'on' : ''} onClick={() => setSize(t.teamSize)}>
                {t.teamSize} v {t.teamSize}
              </button>
            ))}
          </div>
        ) : (
          <span class="small">人数 {versusLabel(config)} · 只有房主能改</span>
        )}
        <div class="stack" style={{ gap: '6px' }}>
          <span class="tiny muted">规则</span>
          <div class="s-chips">
            {rules.map((r) => (
              <button key={r.key} class={ruleKey === r.key ? 'on' : ''} aria-pressed={ruleKey === r.key} onClick={() => setRuleKey(r.key)}>
                {r.name}
              </button>
            ))}
          </div>
          {rule ? <span class="tiny muted">{rule.desc}</span> : null}
        </div>
        <div class="stack" style={{ gap: '6px' }}>
          <span class="tiny muted">整局时间（每方）</span>
          <div class="s-chips">
            {s.minutes.map((m) => (
              <button key={m} class={minutes === m ? 'on' : ''} aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                {m} 分钟
              </button>
            ))}
          </div>
          <span class="tiny muted">每一步不限时，用完自己的时间判负。</span>
        </div>
        <button class="btn btn-accent" style={{ minHeight: '50px' }} disabled={!ready || unchanged} onClick={submit}>
          {host ? '确定' : '发起更改'}
        </button>
      </div>
    </div>
  );
}
