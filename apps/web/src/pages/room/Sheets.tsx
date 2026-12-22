import { track } from '../../track.ts';
import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { MAX_TEAM_SIZE, ruleChoiceOf, versusLabel, groupedRules, selectableRules, shortDuration, stepLabel, type ConfigPatch, type GameConfig, type TeamId } from '@renju/core';
import { useSite } from '../../site.ts';
import { Pick } from '../../components/Pick.tsx';
import { RuleHelpButton } from '../../components/RuleHelp.tsx';

/** 改规则：房主保存直接生效（人数也能改）；其他人提交后座位上的人投票（人数锁着）。规则分两级（分类 + 规则），时间一行三个下拉框 */
export function SettingsSheet({ config, host, onClose, onSave }: { config: GameConfig; host: boolean; onClose: () => void; onSave: (p: ConfigPatch) => void }) {
  const site = useSite();
  const o = site.options;
  const [c, setC] = useState<GameConfig>(structuredClone(config));
  const set = (patch: Partial<GameConfig>) => setC({ ...c, ...patch });
  const setClock = (patch: Partial<GameConfig['clock']>) => setC({ ...c, clock: { ...c.clock, ...patch } });
  const [adv, setAdv] = useState(false);
  const counts = site.balancedCounts;
  const cur = (r: { rule: string; opening: string }) => r.rule === c.rule && r.opening === c.opening;
  // 平衡开局库还是空的：先不列这条规则（当前就是它时照常显示）
  const usable = (x: { rule: string; opening: string }) => !counts || cur(x) || (x.opening === 'balancedFree' ? counts.freestyle > 0 : x.opening === 'balancedRenju' ? counts.renju > 0 : true);
  const rules = selectableRules(site).filter(usable);
  const groups = groupedRules(site, rules);
  const choice = rules.find(cur);
  const group = groups.find((g) => g.key === choice?.group) ?? groups[0];
  const desc = choice?.desc ?? ruleChoiceOf(c).desc;
  const pickRule = (key: string) => {
    const r = rules.find((x) => x.key === key);
    if (r) set({ rule: r.rule, opening: r.opening });
  };
  const withCur = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));
  const minutes = Math.round(c.clock.gameSeconds / 60);
  const max = Math.min(MAX_TEAM_SIZE, o.maxTeamSize);
  /** 先手队执黑 */
  const blackTeam = c.firstTeam;
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog create-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={host ? '改规则' : '想换规则'}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>
            {host ? '改规则' : '想换规则'}
          </span>
          <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={onClose}>
            取消
          </button>
        </div>
        <span class="tiny muted">{host ? '你是房主，保存后立即生效，所有人重新准备。' : '提交后座位上的人投票，有人反对就不改；通过后所有人重新准备。'}</span>
        <div class="cs-row">
          <span class="cs-label">规则</span>
          <Pick label="规则分类" value={group?.key ?? ''} options={groups.map((g) => [g.key, g.name])} onChange={(g) => pickRule(groups.find((x) => x.key === g)?.rules[0]?.key ?? '')} wide />
          <Pick label="规则" value={choice?.key ?? ''} options={(group?.rules ?? rules).map((r) => [r.key, r.name === r.group ? '普通' : r.name])} onChange={pickRule} wide />
          <RuleHelpButton rule={c.rule} opening={c.opening} />
        </div>
        <div class="cs-row">
          <span class="cs-label">人数</span>
          {host ? (
            ([blackTeam, blackTeam === 0 ? 1 : 0] as TeamId[]).map((t, k) => (
              <Fragment key={t}>
                {k === 1 ? <span class="muted cs-vs">vs</span> : null}
                <span class="cs-side">{k === 0 ? '黑方' : '白方'}</span>
                <Pick
                  label={k === 0 ? '黑方人数' : '白方人数'}
                  value={c.teamSizes[t]}
                  options={Array.from({ length: max }, (_, i) => [i + 1, `${i + 1}人`] as [number, string])}
                  onChange={(n) => set({ teamSizes: t === 0 ? [n, c.teamSizes[1]] : [c.teamSizes[0], n] })}
                  wide
                />
              </Fragment>
            ))
          ) : (
            <span class="bold">{versusLabel(c)}<span class="tiny muted"> · 只有房主能改</span></span>
          )}
        </div>
        <div class="cs-row">
          <span class="cs-label">时间</span>
          <span class="cs-sub">局时</span>
          <Pick label="每方局时" value={minutes} options={withCur(o.minutes, minutes).map((m) => [m, `${m}分`])} onChange={(m) => setClock({ gameSeconds: m * 60 })} wide />
          <span class="cs-sub">步时</span>
          <Pick label="步时" value={c.clock.moveSeconds} options={withCur(o.moveSeconds, c.clock.moveSeconds).map((v) => [v, stepLabel(v)])} onChange={(v) => setClock({ moveSeconds: v })} wide />
          <span class="cs-sub">加时</span>
          <Pick label="每步加时" value={c.clock.incrementSeconds} options={withCur(o.incrementSeconds, c.clock.incrementSeconds).map((v) => [v, v === 0 ? '不加' : shortDuration(v)])} onChange={(v) => setClock({ incrementSeconds: v })} wide />
        </div>
        <span class="small muted cs-desc">{desc}</span>
        {/* 高级设置：默认收起，只有房主能改 */}
        {host ? (
          <button class="cs-adv" aria-expanded={adv} onClick={() => setAdv(!adv)}>
            高级设置 <span aria-hidden="true">{adv ? '⌄' : '›'}</span>
          </button>
        ) : null}
        {host && adv ? (
          <div class="cs-row">
            <span class="cs-label">悔棋次数</span>
            <Pick label="悔棋次数" value={c.undoLimit} options={withCur(Array.from({ length: o.maxUndo + 1 }, (_, n) => n), c.undoLimit).map((n) => [n, n ? `每局每队 ${n} 次` : '不能悔棋'])} onChange={(n) => set({ undoLimit: n })} wide />
          </div>
        ) : null}
        {host && adv ? (
          <label class="adv-row">
            <span class="grow stack" style={{ gap: '2px' }}>
              <span class="bold" style={{ fontSize: '14px' }}>对局中棋手禁言</span>
              <span class="tiny muted" style={{ lineHeight: 1.5 }}>开了以后，对局中下棋的人不能发言，也看不到任何聊天，只看系统提示；观众照常聊。防止场外指导。</span>
            </span>
            <input type="checkbox" class="switch" checked={!!c.silencePlayers} onChange={(e) => set({ silencePlayers: (e.currentTarget as HTMLInputElement).checked })} />
          </label>
        ) : null}
        <button
          class="btn btn-accent"
          style={{ minHeight: '50px' }}
          disabled={!host && JSON.stringify([c.rule, c.opening, c.clock]) === JSON.stringify([config.rule, config.opening, config.clock])}
          onClick={() => {
            // 棋手禁言单独发：不用大家重新准备，房间里会有一条系统提示
            if (host && !!c.silencePlayers !== !!config.silencePlayers) onSave({ silencePlayers: !!c.silencePlayers });
            track('rule_change');
            onSave(host ? { teamSizes: c.teamSizes, rule: c.rule, opening: c.opening, clock: c.clock, undoLimit: c.undoLimit } : { rule: c.rule, opening: c.opening, clock: c.clock });
            onClose();
          }}
        >
          {host ? '确定' : '发起更改'}
        </button>
        {!host ? <span class="tiny muted" style={{ textAlign: 'center', marginTop: '-6px' }}>都同意后更改成功</span> : null}
      </div>
    </div>
  );
}

/** 闲置解散预告：倒计时 + “我还在”。任何操作都会取消预告 */
export function CloseWarning({ at, onAlive }: { at: number | null; onAlive: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!at) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [at]);
  if (!at) return null;
  const left = Math.max(0, Math.ceil((at - now) / 1000));
  return (
    <div class="close-warn" role="alert">
      <span class="grow">
        房间很久没人操作了，<b class="num">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</b> 后自动解散
      </span>
      <button class="btn btn-sm btn-primary" onClick={onAlive}>我还在</button>
    </div>
  );
}

/** 成员弹框的位置：贴在头像下方，水平居中对齐头像；下面放不下就放上面。没有位置时放屏幕中间 */
export function popStyle(r: DOMRect | null): Record<string, string> {
  const W = 216;
  if (!r) return { left: '50%', top: '30%', transform: 'translateX(-50%)' };
  const vw = window.innerWidth;
  const left = Math.max(8, Math.min(vw - W - 8, r.left + r.width / 2 - W / 2));
  const below = window.innerHeight - r.bottom;
  return below > 300 || below > r.top ? { left: `${left}px`, top: `${r.bottom + 6}px` } : { left: `${left}px`, bottom: `${window.innerHeight - r.top + 6}px` };
}
