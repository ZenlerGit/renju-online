import { useEffect, useState } from 'preact/hooks';
import type { ConfigPatch, DuoMode } from '@renju/core';
import { useSite } from '../site.ts';
import { SimpleKind, SimpleRuleFields, firstTeamFor, type SimpleRuleValue } from './room/SimpleRuleFields.tsx';
import './room/simple.css';

/**
 * 简易模式的建房弹窗（屏幕中间）：先选普通玩法（几人）还是趣味玩法（搅局的哪一种），再下拉选局时、步时、我方执黑执白。
 * 规则一律无禁手、不加时；悔棋次数、聊天模式、开局倒计时、投票时限用后台「简易模式」的默认值。fun：打开时先停在趣味玩法
 */
export function SimpleCreate({ creating, fun, onClose, onCreate }: { creating: boolean; fun: boolean; onClose: () => void; onCreate: (c: ConfigPatch) => void }) {
  const site = useSite();
  const s = site.simple;
  const [size, setSize] = useState(s.tabs[0]?.teamSize ?? 1);
  const [duo, setDuo] = useState<DuoMode | null>(fun ? (site.duo.modes[0] ?? null) : null);
  const time = () => (duo ? { minutes: site.duo.minutes, moveSeconds: site.duo.moveSeconds } : { minutes: s.tabs.find((t) => t.teamSize === size)?.minutes ?? s.minutes[0] ?? 10, moveSeconds: s.defaults.moveSeconds });
  const [v, setV] = useState<SimpleRuleValue>({ ...time(), hostColor: s.defaults.hostColor, keepFirstTeam: false });
  // 换玩法、换人数、站点配置晚到时，回到默认时间
  useEffect(() => setV((o) => ({ ...o, ...time() })), [size, !!duo, site]);
  const submit = () => {
    const clock = { gameSeconds: v.minutes * 60, moveSeconds: v.moveSeconds, incrementSeconds: 0 };
    const common = { name: '', clock, autoStart: site.defaults.autoStartInvite, simple: true };
    onCreate(
      duo
        ? { ...common, duo, firstTeam: 0 }
        : { ...common, teamSizes: [size, size], rule: 'freestyle', opening: 'none', firstTeam: firstTeamFor(v.hostColor, 0), keepFirstTeam: v.keepFirstTeam, hostColor: v.hostColor, undoLimit: s.defaults.undoLimit, chatMode: s.defaults.chatMode },
    );
  };
  return (
    <div class="overlay s-center-overlay" onClick={onClose}>
      <div class="s-dialog" role="dialog" aria-modal="true" aria-label="创建房间" onClick={(e) => e.stopPropagation()}>
        <div class="s-head">
          <span class="s-title">创建房间</span>
          <button class="s-x" aria-label="关闭" onClick={onClose}>×</button>
        </div>
        <div class="s-body">
          <SimpleKind size={size} duo={duo} onSize={(n) => (setDuo(null), setSize(n))} onDuo={setDuo} />
          <SimpleRuleFields value={v} onChange={setV} hostColor={!duo} duo={!!duo} />
        </div>
        <div class="s-btns">
          <button class="s-cancel" onClick={onClose}>取消</button>
          <button class="s-ok" disabled={creating} onClick={submit}>
            {creating ? '正在创建…' : '确定'}
          </button>
        </div>
      </div>
    </div>
  );
}
