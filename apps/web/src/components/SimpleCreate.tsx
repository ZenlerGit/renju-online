import { useEffect, useState } from 'preact/hooks';
import type { ConfigPatch } from '@renju/core';
import { useSite } from '../site.ts';
import { SimpleRuleFields, firstTeamFor, type SimpleRuleValue } from './room/SimpleRuleFields.tsx';
import './room/simple.css';

/**
 * 简易模式的建房弹层：上面页签选人数（1v1、2v2…），再选每方局时、每步时间、房主执子。规则一律无禁手、不加时；
 * 悔棋次数、聊天模式、开局倒计时、投票时限用后台「简易模式」的默认值。
 */
export function SimpleCreate({ creating, onClose, onCreate }: { creating: boolean; onClose: () => void; onCreate: (c: ConfigPatch) => void }) {
  const site = useSite();
  const s = site.simple;
  const [tab, setTab] = useState(0);
  const cur = s.tabs[tab] ?? s.tabs[0];
  const init = (): SimpleRuleValue => ({ minutes: cur?.minutes ?? s.minutes[0] ?? 10, moveSeconds: s.defaults.moveSeconds, hostColor: s.defaults.hostColor });
  const [v, setV] = useState(init);
  // 换页签、站点配置晚到时，回到这个页签的默认时间
  useEffect(() => setV((o) => ({ ...o, minutes: cur?.minutes ?? o.minutes })), [tab, s]);
  const size = cur?.teamSize ?? 1;
  const submit = () =>
    onCreate({
      name: '',
      teamSizes: [size, size],
      rule: 'freestyle',
      opening: 'none',
      firstTeam: firstTeamFor(v.hostColor, 0),
      hostColor: v.hostColor,
      clock: { gameSeconds: v.minutes * 60, moveSeconds: v.moveSeconds, incrementSeconds: 0 },
      autoStart: site.defaults.autoStartInvite,
      undoLimit: s.defaults.undoLimit,
      chatMode: s.defaults.chatMode,
      simple: true,
    });
  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet s-sheet" role="dialog" aria-modal="true" aria-label="创建房间" onClick={(e) => e.stopPropagation()}>
        <div class="s-head">
          <span class="s-title">创建房间</span>
          <button class="s-x" aria-label="关闭" onClick={onClose}>×</button>
        </div>
        <div class="s-tabs" role="tablist" aria-label="人数">
          {s.tabs.map((t, i) => (
            <button key={t.teamSize} role="tab" aria-selected={i === tab} class={i === tab ? 'on' : ''} onClick={() => setTab(i)}>
              {t.teamSize}v{t.teamSize}
            </button>
          ))}
        </div>
        <SimpleRuleFields value={v} onChange={setV} hostColor />
        <button class="s-ok" disabled={creating} onClick={submit}>
          {creating ? '正在创建…' : '创建房间'}
        </button>
      </div>
    </div>
  );
}
