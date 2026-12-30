import { useState } from 'preact/hooks';
import {
  BOARD_SKINS,
  BOT_LEVELS,
  BOT_LEVEL_NAMES,
  CREATE_PRESET_MAX,
  CREATE_PRESET_NAME_MAX,
  DEFAULT_SITE_CONFIG,
  fullPrefValues,
  MAX_TEAM_SIZE,
  MAX_UNDO_LIMIT,
  PICK_PRESET_KEYS,
  PREF_ITEMS,
  ruleGroupName,
  shortDuration,
  SIMPLE_TAB_NAME_MAX,
  simpleTabName,
  stepLabel,
  type BoardSkinId,
  type BotLevel,
  type PrefSwitch,
  type SiteConfig,
} from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { Card, CHAT_MODES, Field, Num, range, secOpts, Select, Switch, Toggle, type FormProps, type SetConfig } from './kit.tsx';

/** 后台「房间」一组：完整模式、简易模式（结构一样：建房 → 设置菜单 → 布局）、掉线与托管 */

const times = (n: number) => (n ? `${n} 次` : '不能悔棋');
const countdown = (n: number) => (n ? `${n} 秒` : '立即开局');
const VOTE_SECONDS = [5, 10, 15, 20, 30, 45, 60];
const withCurrent = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));

export function FullModeForm({ c, set }: FormProps) {
  const d = c.defaults;
  const o = c.options;
  const enabled = c.rules.filter((r) => r.enabled);
  const sizes = range(1, o.maxTeamSize).map((n) => [n, `${n} 人`] as [number, string]);
  const reset = () => {
    if (!confirm('把完整模式的建房和设置菜单恢复成出厂值？点「保存」才生效。')) return;
    set((x) => {
      const f = structuredClone(DEFAULT_SITE_CONFIG);
      x.defaults = f.defaults;
      x.options = { ...f.options, roomIdleMinutes: x.options.roomIdleMinutes, posterThemes: x.options.posterThemes };
      if (!x.rules.some((r) => r.key === x.defaults.ruleKey && r.enabled)) x.defaults.ruleKey = x.rules.find((r) => r.enabled)?.key ?? x.defaults.ruleKey;
    });
  };
  return (
    <>
      <PresetCard c={c} set={set} />
      <Card title="建房" note="每一项能选什么、默认选哪个。时间这几行：点一下设成默认，× 删掉。">
        <div class="adm-form">
          <Choices label="局时" values={o.minutes} show={(m) => `${m} 分`} lo={1} hi={999} unit="分" value={d.minutes} onPick={(v) => set((x) => (x.defaults.minutes = v))} onChange={(v) => set((x) => (x.options.minutes = v))} />
          <Choices label="步时" values={o.moveSeconds} show={stepLabel} lo={5} hi={999} unit="秒" zero="不限" value={d.moveSeconds} onPick={(v) => set((x) => (x.defaults.moveSeconds = v))} onChange={(v) => set((x) => (x.options.moveSeconds = v))} />
          <Choices label="每步加时" values={o.incrementSeconds} show={(s) => (s ? shortDuration(s) : '不加')} lo={1} hi={999} unit="秒" zero="不加" value={d.incrementSeconds} onPick={(v) => set((x) => (x.defaults.incrementSeconds = v))} onChange={(v) => set((x) => (x.options.incrementSeconds = v))} />
          <Field label="默认规则" hint="只能选已启用的，在「规则」里增减">
            <Select
              label="默认规则"
              value={d.ruleKey}
              options={[...enabled.map((r) => [r.key, `${ruleGroupName(c, r.group)} · ${r.name}`] as [string, string]), ...(enabled.some((r) => r.key === d.ruleKey) ? [] : [[d.ruleKey, '（已停用，请换一个）'] as [string, string]])]}
              onChange={(v) => set((x) => (x.defaults.ruleKey = v))}
            />
          </Field>
          <Field label="默认房主先后手">
            <Select label="默认房主先后手" value={d.hostColor} options={[['random', '随机'], ['black', '先手（执黑）'], ['white', '后手（执白）']]} onChange={(v) => set((x) => (x.defaults.hostColor = v))} />
          </Field>
          <Field label="默认聊天频道">
            <Select label="默认聊天频道" value={d.chatMode} options={CHAT_MODES} onChange={(v) => set((x) => (x.defaults.chatMode = v))} />
          </Field>
          <Field label="每队最多几人">
            <Select
              label="每队最多几人"
              value={o.maxTeamSize}
              options={range(1, MAX_TEAM_SIZE).map((n) => [n, `${n} 人`])}
              onChange={(v) =>
                set((x) => {
                  x.options.maxTeamSize = v;
                  x.defaults.teamSizes = [Math.min(x.defaults.teamSizes[0], v), Math.min(x.defaults.teamSizes[1], v)];
                })
              }
            />
          </Field>
          <Field label="默认黑方人数">
            <Select label="默认黑方人数" value={d.teamSizes[0]} options={sizes} onChange={(v) => set((x) => (x.defaults.teamSizes[0] = v))} />
          </Field>
          <Field label="默认白方人数">
            <Select label="默认白方人数" value={d.teamSizes[1]} options={sizes} onChange={(v) => set((x) => (x.defaults.teamSizes[1] = v))} />
          </Field>
          <Field label="悔棋最多能选几次">
            <Select
              label="悔棋最多能选几次"
              value={o.maxUndo}
              options={range(0, MAX_UNDO_LIMIT).map((n) => [n, times(n)])}
              onChange={(v) =>
                set((x) => {
                  x.options.maxUndo = v;
                  x.defaults.undoLimit = Math.min(x.defaults.undoLimit, v);
                })
              }
            />
          </Field>
          <Field label="默认悔棋次数" hint="每队每局">
            <Select label="默认悔棋次数" value={d.undoLimit} options={range(0, o.maxUndo).map((n) => [n, times(n)])} onChange={(v) => set((x) => (x.defaults.undoLimit = v))} />
          </Field>
          <Field label="全员准备后几秒开局">
            <Select label="全员准备后几秒开局" value={d.startCountdown} options={range(0, 30).map((n) => [n, countdown(n)])} onChange={(v) => set((x) => (x.defaults.startCountdown = v))} />
          </Field>
          <Field label="改规则投票时限" hint="超时算不同意">
            <Select label="改规则投票时限" value={d.voteSeconds} options={withCurrent(VOTE_SECONDS, d.voteSeconds).map((n) => [n, `${n} 秒`])} onChange={(v) => set((x) => (x.defaults.voteSeconds = v))} />
          </Field>
        </div>
      </Card>
      <Card title="设置菜单的默认值" note="右上角齿轮里的各项。玩家自己改过就按他自己的。">
        <PrefTable c={c} set={set} simple={false} />
      </Card>
      <LayoutCard href="/debug/room" />
      <div>
        <button type="button" class="adm-btn adm-btn-danger" onClick={reset}>恢复出厂值</button>
      </div>
    </>
  );
}

/** 建房弹窗「预设」一栏：每一套是 1 对 1 的规则 + 时间，玩家点一下就建房；一套都没有就不分栏 */
function PresetCard({ c, set }: FormProps) {
  const list = c.defaults.presets;
  const enabled = c.rules.filter((r) => r.enabled);
  const ruleOpts = (key: string) => [...enabled.map((r) => [r.key, `${ruleGroupName(c, r.group)} · ${r.name}`] as [string, string]), ...(enabled.some((r) => r.key === key) ? [] : [[key, '（已停用，请换一个）'] as [string, string]])];
  const edit = (i: number, f: (p: SiteConfig['defaults']['presets'][number]) => void) => set((x) => f(x.defaults.presets[i]!));
  return (
    <Card title="建房预设" note={`玩家建房时先看到这几套，点一下就建好 1 对 1 的房间；人数、悔棋等别的设置按下面的默认值。名字最多 ${CREATE_PRESET_NAME_MAX} 字，最多 ${CREATE_PRESET_MAX} 套，按住 ≡ 拖动排序。一套都不留，建房就只有完整设置。`}>
      <div class="adm-groups">
        {list.map((p, i) => (
          <div key={i} class="adm-group-row" data-sort-row style={{ flexWrap: 'wrap' }}>
            <DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.defaults.presets, a, b))} label={p.name} />
            <input class="adm-input" style={{ width: '7em' }} aria-label="预设名字" maxLength={CREATE_PRESET_NAME_MAX} value={p.name} onInput={(e) => edit(i, (o) => (o.name = (e.currentTarget as HTMLInputElement).value))} />
            <Select label="规则" value={p.ruleKey} options={ruleOpts(p.ruleKey)} onChange={(v) => edit(i, (o) => (o.ruleKey = v))} />
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><span class="adm-hint">局时</span><Num label="局时" value={p.minutes} lo={1} hi={999} unit="分" onChange={(v) => edit(i, (o) => (o.minutes = v))} /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><span class="adm-hint">步时</span><Num label="步时（0 不限）" value={p.moveSeconds} lo={0} hi={999} unit={p.moveSeconds ? '秒' : '秒（不限）'} onChange={(v) => edit(i, (o) => (o.moveSeconds = v > 0 && v < 5 ? 5 : v))} /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><span class="adm-hint">加时</span><Num label="每步加时" value={p.incrementSeconds} lo={0} hi={999} unit="秒" onChange={(v) => edit(i, (o) => (o.incrementSeconds = v))} /></span>
            <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" onClick={() => set((x) => x.defaults.presets.splice(i, 1))}>删除</button>
          </div>
        ))}
        <div>
          <button
            type="button"
            class="adm-btn adm-btn-sm"
            disabled={list.length >= CREATE_PRESET_MAX || !enabled.length}
            onClick={() => set((x) => x.defaults.presets.push({ name: '新预设', ruleKey: x.defaults.ruleKey, minutes: x.defaults.minutes, moveSeconds: x.defaults.moveSeconds, incrementSeconds: x.defaults.incrementSeconds }))}
          >
            ＋ 加一套
          </button>
        </div>
      </div>
    </Card>
  );
}

/** 新玩家起好名字后选的两套开关：勾了就是开 */
export function PickPresetForm({ c, set }: FormProps) {
  return (
    <Card title="新玩家选的游玩方式" note="新玩家起好名字后问一次，选了哪种就按那一列设好，之后按玩家自己改的。弹窗里的说明文字是固定的，改开关时留意别和它对不上。">
      <table class="adm-table adm-table-form">
        <thead>
          <tr>
            <th>设置</th>
            <th>安静下棋</th>
            <th>热闹娱乐</th>
          </tr>
        </thead>
        <tbody>
          {PREF_ITEMS.flatMap(({ key, name }) => {
            const k = PICK_PRESET_KEYS.find((x) => x === key);
            return k ? [
              <tr key={k}>
                <td>{name}</td>
                <td><Toggle on={c.pickPresets.quiet[k]} label={`安静下棋：${name}`} onChange={(v) => set((x) => (x.pickPresets.quiet[k] = v))} /></td>
                <td><Toggle on={c.pickPresets.lively[k]} label={`热闹娱乐：${name}`} onChange={(v) => set((x) => (x.pickPresets.lively[k] = v))} /></td>
              </tr>,
            ] : [];
          })}
        </tbody>
      </table>
    </Card>
  );
}

export function SimpleForm({ c, set }: FormProps) {
  const s = c.simple;
  const d = s.defaults;
  const maxSize = Math.min(MAX_TEAM_SIZE, c.options.maxTeamSize);
  const freeSize = range(1, maxSize).find((n) => !s.tabs.some((t) => t.teamSize === n));
  return (
    <>
      <Card title="谁用简易模式" note="每台设备自己选，切换后记在本机。简易模式建的房间一律无禁手、不加时。">
        <div class="adm-form">
          <Switch label="新来的人默认用简易模式" on={s.defaultOn} onChange={(v) => set((x) => (x.simple.defaultOn = v))} />
          <Switch label="第一次进房间弹新手指引" on={s.guide} onChange={(v) => set((x) => (x.simple.guide = v))} />
        </div>
      </Card>
      <Card title="建房" note="每一项能选什么、默认选哪个。按住 ≡ 拖动排序。">
        <div class="adm-form">
          <Field label="页签" hint={`每个页签是一种人数，名字最多 ${SIMPLE_TAB_NAME_MAX} 个字`} wide group>
            <div class="adm-groups">
              {s.tabs.map((t, i) => (
                <div key={t.teamSize} class="adm-group-row" data-sort-row>
                  <DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.simple.tabs, a, b))} label={t.name} />
                  <input class="adm-input" style={{ width: '7em' }} aria-label="页签名字" maxLength={SIMPLE_TAB_NAME_MAX} value={t.name} onInput={(e) => set((x) => (x.simple.tabs[i]!.name = (e.currentTarget as HTMLInputElement).value))} />
                  <Select label="人数" value={t.teamSize} options={range(1, maxSize).filter((n) => n === t.teamSize || !s.tabs.some((o) => o.teamSize === n)).map((n) => [n, `${n}v${n}`])} onChange={(v) => set((x) => (x.simple.tabs[i]!.teamSize = v))} />
                  <Select label="默认局时" value={t.minutes} options={s.minutes.map((m) => [m, `默认每方 ${m} 分`])} onChange={(v) => set((x) => (x.simple.tabs[i]!.minutes = v))} />
                  <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" disabled={s.tabs.length <= 1} onClick={() => set((x) => x.simple.tabs.splice(i, 1))}>删除</button>
                </div>
              ))}
              <div>
                <button type="button" class="adm-btn adm-btn-sm" disabled={freeSize === undefined || !s.minutes.length} onClick={() => set((x) => x.simple.tabs.push({ name: simpleTabName(freeSize!), teamSize: freeSize!, minutes: s.minutes[0]! }))}>＋ 加一个页签</button>
              </div>
            </div>
          </Field>
          <OrderedChoices label="每方局时" hint="默认值在上面每个页签里选；正在用的不能删" values={s.minutes} used={s.tabs.map((t) => t.minutes)} show={(m) => `${m} 分`} lo={1} hi={999} unit="分" onChange={(v) => set((x) => (x.simple.minutes = v))} />
          <OrderedChoices label="步时" values={s.moveSeconds} used={[d.moveSeconds]} value={d.moveSeconds} onPick={(v) => set((x) => (x.simple.defaults.moveSeconds = v))} show={stepLabel} lo={5} hi={999} unit="秒" zero="不限" onChange={(v) => set((x) => (x.simple.moveSeconds = v))} />
          <Field label="默认房主执子">
            <Select label="默认房主执子" value={d.hostColor} options={[['black', '执黑'], ['white', '执白']]} onChange={(v) => set((x) => (x.simple.defaults.hostColor = v))} />
          </Field>
          <Field label="聊天频道">
            <Select label="聊天频道" value={d.chatMode} options={CHAT_MODES} onChange={(v) => set((x) => (x.simple.defaults.chatMode = v))} />
          </Field>
          <Field label="悔棋次数" hint="每队每局">
            <Select label="悔棋次数" value={d.undoLimit} options={range(0, 9).map((n) => [n, times(n)])} onChange={(v) => set((x) => (x.simple.defaults.undoLimit = v))} />
          </Field>
          <Field label="全员准备后几秒开局">
            <Select label="全员准备后几秒开局" value={d.startCountdown} options={range(0, 10).map((n) => [n, countdown(n)])} onChange={(v) => set((x) => (x.simple.defaults.startCountdown = v))} />
          </Field>
          <Field label="改规则投票时限" hint="超时算不同意">
            <Select label="改规则投票时限" value={d.voteSeconds} options={withCurrent(VOTE_SECONDS, d.voteSeconds).map((n) => [n, `${n} 秒`])} onChange={(v) => set((x) => (x.simple.defaults.voteSeconds = v))} />
          </Field>
        </div>
      </Card>
      <Card title="设置菜单显示哪些、默认值是什么" note="右上角齿轮里的各项。显示的，玩家改过就按他自己的；不显示的，一律用这里的默认值。">
        <PrefTable c={c} set={set} simple />
      </Card>
      <LayoutCard href="/debug/room?mode=simple" />
    </>
  );
}

const PREF_GROUP = { main: '', board: '棋盘与界面', fx: '特效与聊天' } as const;

function setFullPref(x: SiteConfig, k: PrefSwitch, v: boolean): void {
  const d = x.defaults;
  if (k === 'numbers') d.showNumbers = v;
  else if (k === 'coords') d.showCoords = v;
  else if (k === 'hints') d.forbiddenHints = v;
  else if (k === 'sound') d.sound = v;
  else d.view[k] = v;
}

/** 设置菜单各项的默认值；简易模式多一列「显示」 */
function PrefTable({ c, set, simple }: { c: SiteConfig; set: SetConfig; simple: boolean }) {
  const menu = c.simple.menu;
  const values = simple ? menu.values : fullPrefValues(c);
  return (
    <table class="adm-table adm-table-form">
      <thead>
        <tr><th>项</th>{simple ? <th>显示</th> : null}<th>默认</th></tr>
      </thead>
      <tbody>
        {PREF_ITEMS.map(({ key: k, name, group }) => {
          const entry = k === 'mode' || k === 'blocked';
          if (entry && !simple) return null;
          return (
            <tr key={k}>
              <td><span class="adm-label">{name}</span>{PREF_GROUP[group] ? <span class="adm-hint"> {PREF_GROUP[group]}</span> : null}</td>
              {simple ? (
                <td>
                  <Toggle on={menu.show.includes(k)} label={`显示${name}`} onChange={(v) => set((x) => (x.simple.menu.show = PREF_ITEMS.map((p) => p.key).filter((key) => (key === k ? v : x.simple.menu.show.includes(key)))))} />
                </td>
              ) : null}
              <td>
                {k === 'skin' ? (
                  <Select
                    label={`${name}默认`}
                    value={values.skin}
                    options={(Object.keys(BOARD_SKINS) as BoardSkinId[]).map((id) => [id, BOARD_SKINS[id]])}
                    onChange={(v) => set((x) => (simple ? (x.simple.menu.values.skin = v) : (x.defaults.view.skin = v)))}
                  />
                ) : entry ? null : (
                  <Toggle on={values[k as PrefSwitch]} label={`${name}默认打开`} onChange={(v) => set((x) => (simple ? (x.simple.menu.values[k as PrefSwitch] = v) : setFullPref(x, k as PrefSwitch, v)))} />
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function LayoutCard({ href }: { href: string }) {
  return (
    <Card title="房间布局" note="房间里按钮和区域摆在哪。在布局页拖好后发布，马上对所有人生效。">
      <a class="adm-btn" href={href}>打开布局页 →</a>
    </Card>
  );
}

interface ChoiceProps {
  label: string;
  hint?: string;
  values: number[];
  show: (v: number) => string;
  lo: number;
  hi: number;
  unit: string;
  /** 0 这一档叫什么；给了就能加 */
  zero?: string;
  /** 哪个是默认 */
  value?: number;
  onPick?: (v: number) => void;
  onChange: (v: number[]) => void;
}

function AddChoice({ label, values, lo, hi, unit, zero, onAdd }: Pick<ChoiceProps, 'label' | 'values' | 'lo' | 'hi' | 'unit' | 'zero'> & { onAdd: (v: number) => void }) {
  const [text, setText] = useState('');
  const n = Number(text);
  const ok = text !== '' && Number.isInteger(n) && n >= lo && n <= hi && !values.includes(n);
  return (
    <form
      class="adm-chip-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        onAdd(n);
        setText('');
      }}
    >
      <input class="adm-input adm-input-xs" inputMode="numeric" placeholder={`加一档（${unit}）`} value={text} onInput={(e) => setText((e.target as HTMLInputElement).value.trim())} aria-label={`${label}加一档（${unit}，${lo}–${hi}）`} />
      <button class="adm-btn adm-btn-sm" disabled={!ok}>添加</button>
      {zero && !values.includes(0) ? <button type="button" class="adm-btn adm-btn-sm" onClick={() => onAdd(0)}>加「{zero}」</button> : null}
    </form>
  );
}

/** 一排档位，从小到大；点一下设成默认，默认的不能删 */
function Choices(p: ChoiceProps) {
  const { label, hint, values, show, value, onPick, onChange } = p;
  return (
    <Field label={label} hint={hint} wide group>
      <div class="adm-chips">
        {values.map((v) => {
          const on = v === value;
          return (
            <span key={v} class={`adm-chip adm-choice${on ? ' on' : ''}`}>
              <button type="button" aria-pressed={on} onClick={() => onPick?.(v)}>{show(v)}{on ? ' · 默认' : ''}</button>
              {on ? null : <button type="button" class="adm-chip-x" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`删除 ${show(v)}`}>×</button>}
            </span>
          );
        })}
        <AddChoice {...p} onAdd={(n) => onChange([...values, n].sort((a, b) => a - b))} />
      </div>
    </Field>
  );
}

/** 能拖动排序的档位，一行一个；used 里的不能删 */
function OrderedChoices(p: ChoiceProps & { used: number[] }) {
  const { label, hint, values, show, used, value, onPick, onChange } = p;
  return (
    <Field label={label} hint={hint} wide group>
      <div class="adm-groups adm-groups-narrow">
        {values.map((v, i) => (
          <div key={v} class="adm-group-row" data-sort-row>
            <DragHandle index={i} onMove={(a, b) => { const next = [...values]; moveItem(next, a, b); onChange(next); }} label={show(v)} />
            <span class="grow">{show(v)}{v === value ? <span class="adm-tag def">默认</span> : null}</span>
            {onPick && v !== value ? <button type="button" class="adm-btn adm-btn-sm" onClick={() => onPick(v)}>设为默认</button> : null}
            <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" disabled={used.includes(v) || values.length <= 1} onClick={() => onChange(values.filter((x) => x !== v))}>删除</button>
          </div>
        ))}
        <AddChoice {...p} onAdd={(n) => onChange(n === 0 ? [0, ...values] : [...values, n])} />
      </div>
    </Field>
  );
}

export function AwayForm({ c, set }: FormProps) {
  const a = c.away;
  const levels = BOT_LEVELS.map((lv) => [lv, BOT_LEVEL_NAMES[lv]] as [BotLevel, string]);
  return (
    <>
      <Card title="掉线" note="掉线的人头像上显示倒计时。完整模式和简易模式都用这些。">
        <div class="adm-form">
          <Field label="没开局时，多久回到观战席" hint="掉线马上取消准备">
            <Select label="没开局时，多久回到观战席" value={a.seatSeconds} options={secOpts(a.seatSeconds)} onChange={(v) => set((x) => { x.away.seatSeconds = v; x.away.leaveSeconds = Math.max(x.away.leaveSeconds, v); })} />
          </Field>
          <Field label="多久移出房间" hint="对局中的棋手不移出，移出后点链接还能回来">
            <Select label="多久移出房间" value={a.leaveSeconds} options={secOpts(a.leaveSeconds).filter(([n]) => n >= a.seatSeconds)} onChange={(v) => set((x) => (x.away.leaveSeconds = v))} />
          </Field>
          <Field label="步时不限的房间，多久判负" hint="一队的真人都掉线才算；步时有限的照常超时判负">
            <Select label="步时不限的房间，多久判负" value={a.unlimitedLoseSeconds} options={secOpts(a.unlimitedLoseSeconds)} onChange={(v) => set((x) => (x.away.unlimitedLoseSeconds = v))} />
          </Field>
        </div>
      </Card>
      <Card title="托管" note="本队有队友时，机器人才会替掉线的人走棋。悔棋、和棋由队友回应。">
        <div class="adm-form">
          <Field label="掉线多久开始托管" hint="快超时了会提前托管">
            <Select label="掉线多久开始托管" value={a.autoSeconds} options={secOpts(a.autoSeconds)} onChange={(v) => set((x) => (x.away.autoSeconds = v))} />
          </Field>
          <Field label="掉线托管的难度">
            <Select label="掉线托管的难度" value={a.autoLevel} options={levels} onChange={(v) => set((x) => (x.away.autoLevel = v))} />
          </Field>
          <Switch label="玩家能自己点托管" on={a.manual} onChange={(v) => set((x) => (x.away.manual = v))} />
          <Field label="自己托管的难度">
            <Select label="自己托管的难度" value={a.manualLevel} options={levels} onChange={(v) => set((x) => (x.away.manualLevel = v))} />
          </Field>
          <Switch label="高级托管" hint="点托管时能选更强的机器人，暂时不对外" on={a.premium} onChange={(v) => set((x) => (x.away.premium = v))} />
          <Field label="高级托管的难度">
            <Select label="高级托管的难度" value={a.premiumLevel} options={levels} onChange={(v) => set((x) => (x.away.premiumLevel = v))} />
          </Field>
        </div>
      </Card>
      <Card title="闲置解散">
        <div class="adm-form">
          <Field label="多久没人操作就解散房间" hint="机器人不算人，解散前 3 分钟提醒；0 是不解散">
            <Num label="多久没人操作就解散房间" value={c.options.roomIdleMinutes} lo={0} hi={1440} unit="分钟" onChange={(v) => set((x) => (x.options.roomIdleMinutes = v))} />
          </Field>
        </div>
      </Card>
    </>
  );
}
