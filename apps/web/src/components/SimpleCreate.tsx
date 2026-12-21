import { useEffect, useState } from 'preact/hooks';
import { simpleRules, type ConfigPatch } from '@renju/core';
import { useSite } from '../site.ts';
import './room/simple.css';

/**
 * 简易模式的建房弹窗：上面页签选人数（1v1、2v2…），再选规则和每方时间。
 * 建出来的房间步时不限、不加时；其余（悔棋次数、聊天、约战自动开局）照建房默认值。
 */
export function SimpleCreate({ creating, onClose, onCreate }: { creating: boolean; onClose: () => void; onCreate: (c: ConfigPatch) => void }) {
  const site = useSite();
  const s = site.simple;
  const d = site.defaults;
  const rules = simpleRules(site);
  const [tab, setTab] = useState(0);
  const cur = s.tabs[tab] ?? s.tabs[0];
  const [ruleKey, setRuleKey] = useState(cur?.ruleKey ?? rules[0]?.key ?? '');
  const [minutes, setMinutes] = useState(cur?.minutes ?? s.minutes[0] ?? 10);
  // 换页签、站点配置晚到时，回到这个页签的默认值
  useEffect(() => {
    if (!cur) return;
    setRuleKey(cur.ruleKey);
    setMinutes(cur.minutes);
  }, [tab, s]);
  const rule = rules.find((r) => r.key === ruleKey) ?? rules[0];
  const size = cur?.teamSize ?? 1;
  const submit = () => {
    if (!rule) return;
    const firstTeam = d.hostColor === 'black' ? 0 : d.hostColor === 'white' ? 1 : Math.random() < 0.5 ? 0 : 1;
    onCreate({
      name: '',
      teamSizes: [size, size],
      rule: rule.rule,
      opening: rule.opening,
      firstTeam,
      clock: { gameSeconds: minutes * 60, moveSeconds: 0, incrementSeconds: 0 },
      autoStart: d.autoStartInvite,
      undoLimit: d.undoLimit,
      chatMode: d.chatMode,
    });
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog s-sheet" role="dialog" aria-modal="true" aria-label="创建房间" onClick={(e) => e.stopPropagation()}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>创建房间</span>
          <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={onClose}>取消</button>
        </div>
        <div class="s-tabs" role="tablist" aria-label="人数">
          {s.tabs.map((t, i) => (
            <button key={t.teamSize} role="tab" aria-selected={i === tab} class={i === tab ? 'on' : ''} onClick={() => setTab(i)}>
              {t.teamSize} v {t.teamSize}
            </button>
          ))}
        </div>
        <div class="stack" style={{ gap: '6px' }}>
          <span class="tiny muted">规则</span>
          <div class="s-chips">
            {rules.map((r) => (
              <button key={r.key} class={rule?.key === r.key ? 'on' : ''} aria-pressed={rule?.key === r.key} onClick={() => setRuleKey(r.key)}>
                {r.name}
              </button>
            ))}
          </div>
          {rule ? <span class="tiny muted">{rule.desc}</span> : null}
        </div>
        <div class="stack" style={{ gap: '6px' }}>
          <span class="tiny muted">整局时间（{size > 1 ? '每队' : '每方'}）</span>
          <div class="s-chips">
            {s.minutes.map((m) => (
              <button key={m} class={minutes === m ? 'on' : ''} aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                {m} 分钟
              </button>
            ))}
          </div>
          <span class="tiny muted">{size > 1 ? '每一步不限时，队友轮流下；人不够进房间后可以加机器人。' : '每一步不限时，用完自己的时间判负。'}</span>
        </div>
        <button class="btn btn-accent" style={{ minHeight: '50px' }} disabled={creating || !rule} onClick={submit}>
          {creating ? '正在创建…' : '创建房间'}
        </button>
      </div>
    </div>
  );
}
