import { useEffect, useState } from 'preact/hooks';
import { getRule, MATCH_LIMITS, MATCH_MODES, rankOf, ruleReady, type BalancedCounts, type MatchMode, type MatchSize } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { FairCards } from './FairCards.tsx';
import { PersonaCard } from './PersonaCard.tsx';
import { call, Card, Field, Num, Switch, type FormProps } from './kit.tsx';

interface Stat { mode: MatchMode; matched: number; withBot: number; done: number; quit: number; waitSeconds: number }
const MODES = Object.keys(MATCH_MODES) as MatchMode[];

/** 后台「匹配」：快速开局、匹配和排位的开关、规则、各项时间、分身、段位，和各种玩法的数据 */
export function MatchForm({ c, set, onOut }: FormProps & { onOut: () => void }) {
  const m = c.match;
  const [data, setData] = useState<{ stats: Stat[]; counts: BalancedCounts } | null>(null);
  const stats = data?.stats;
  useEffect(() => {
    void call<{ stats: Stat[]; counts: BalancedCounts }>('GET', '/api/manage/match').then((r) => (r.status === 401 ? onOut() : r.ok && setData(r.data)));
  }, []);
  const g = m.rating;
  const [samples, setSamples] = useState<{ size: MatchSize; fresh: number; old: number }[]>([]);
  useEffect(() => {
    let alive = true;
    void call<{ samples: typeof samples }>('POST', '/api/manage/match/samples', g).then((r) => alive && r.ok && setSamples(r.data.samples));
    return () => void (alive = false);
  }, [g.start, g.spread, g.minSpread]);
  const usable = c.rules.filter((r) => r.enabled && getRule(r.rule).strongEngine && ruleReady({ ...c, balancedCounts: data?.counts }, r));
  const lim = (k: keyof typeof MATCH_LIMITS) => ({ lo: MATCH_LIMITS[k][0], hi: MATCH_LIMITS[k][1] });
  const picked = m.rules.flatMap((k) => usable.filter((r) => r.key === k));
  return (
    <>
      <Card title="快速开局" note="首页一个大按钮，选 1 对 1 或 2 对 2 就排队。不算段位分，下得多等级就高。规则、时间、要不要分身和下面的匹配共用。">
        <div class="adm-form">
          <Switch label="打开快速开局" hint="和匹配、排位分开，可以只开这个" on={m.quick.enabled} onChange={(v) => set((x) => (x.match.quick.enabled = v))} />
          <Field label="等多久没人就让分身上场" hint="每次前后浮动四成">
            <Num label="快速开局等多久没人就让分身上场" value={m.quick.botAfterSeconds} {...lim('botAfterSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.quick.botAfterSeconds = v))} />
          </Field>
          <Field label="等多久后没选的规则也能配" hint="0 是一直只配选了的">
            <Num label="等多久后没选的规则也能配" value={m.quick.anyRuleSeconds} {...lim('anyRuleSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.quick.anyRuleSeconds = v))} />
          </Field>
          <Field label="新人遇到几级的分身" hint="以后赢一局高一级，输一局低一级">
            <Num label="新人遇到几级的分身" value={m.quick.startLevel} {...lim('startLevel')} unit="级" onChange={(v) => set((x) => (x.match.quick.startLevel = v))} />
          </Field>
          <Field label="升级快慢" hint={`赢一局 2 分，和或输 1 分。升 2 级要 ${m.quick.levels.step} 分，以后每级多要 ${m.quick.levels.step} 分`}>
            <Num label="升级快慢" value={m.quick.levels.step} {...lim('levelStep')} unit="分" onChange={(v) => set((x) => (x.match.quick.levels.step = v))} />
          </Field>
          <Field label="等级名" hint="从低到高，空格隔开；写几个就有几级" wide>
            <Names value={m.quick.levels.names} onChange={(v) => set((x) => (x.match.quick.levels.names = v))} />
          </Field>
        </div>
      </Card>
      <Card title="匹配和排位" note="匹配先来先配，不算分；排位找水平相近的，算段位分。">
        <div class="adm-form"><Switch label="打开匹配和排位" hint="关着时对战页没有入口" on={m.enabled} onChange={(v) => set((x) => (x.match.enabled = v))} /></div>
      </Card>
      <Card title="规则" note="拖动排顺序，排前面的优先；没列出来的是停用了、是趣味规则，或者开局库还是空的。">
        <div class="adm-match-list">
          {picked.map((r, i) => (
            <div key={r.key} data-sort-row class="adm-match-rule">
              <DragHandle index={i} label={r.name} onMove={(a, b) => set((x) => { const list = picked.map((p) => p.key); moveItem(list, a, b); x.match.rules = list; })} />
              <span>{r.name}</span>
              {picked.length > 1 ? <button type="button" aria-label={`去掉${r.name}`} onClick={() => set((x) => (x.match.rules = x.match.rules.filter((k) => k !== r.key)))}>×</button> : null}
            </div>
          ))}
        </div>
        <div class="adm-match-rules">
          {usable.filter((r) => !m.rules.includes(r.key)).map((r) => (
            <button key={r.key} type="button" class="adm-btn" onClick={() => set((x) => x.match.rules.push(r.key))}>+ {r.name}</button>
          ))}
        </div>
      </Card>
      <Card title="没人时" note="玩家看不出对手是分身。">
        <div class="adm-form">
          <Switch label="让分身上场" hint="关着就一直等真人" on={m.bot} onChange={(v) => set((x) => (x.match.bot = v))} />
          <Field label="等多久没人就上场" hint="匹配和排位用；每次前后浮动四成">
            <Num label="等多久没人就上场" value={m.botAfterSeconds} {...lim('botAfterSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.botAfterSeconds = v))} />
          </Field>
        </div>
      </Card>
      <PersonaCard rating={g} onOut={onOut} />
      <Card title="分数" note="只有排位算分，分身也一样涨跌。1 对 1 用 Glicko-2，2 对 2 用 OpenSkill，分开记。">
        <div class="adm-form">
          <Field label="新人多少分" hint="只影响以后新来的人"><Num label="新人多少分" value={g.start} {...lim('score')} unit="分" onChange={(v) => set((x) => (x.match.rating.start = v))} /></Field>
          <Field label="新人涨跌多快" hint="越大，头几局动得越多"><Num label="新人涨跌多快" value={g.spread} {...lim('spread')} onChange={(v) => set((x) => (x.match.rating.spread = v))} /></Field>
          <Field label="老手涨跌多快" hint="越大，下多了以后每局动得越多"><Num label="老手涨跌多快" value={g.minSpread} lo={MATCH_LIMITS.spread[0]} hi={g.spread} onChange={(v) => set((x) => (x.match.rating.minSpread = v))} /></Field>
        </div>
        <table class="adm-match-stats">
          <thead><tr><th>赢一局同分的人</th><th>新人</th><th>老手</th></tr></thead>
          <tbody>{samples.map((s) => <tr key={s.size}><td>{s.size} 对 {s.size}</td><td>+{s.fresh}</td><td>+{s.old}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="段位" note={`新人是${rankOf(g.start, g).name}；最高的${g.ranks.at(-1)}要 ${g.base + (g.ranks.length - 1) * g.step} 分。`}>
        <div class="adm-form">
          <Field label="下几局才显示段位"><Num label="下几局才显示段位" value={g.placement} {...lim('placement')} unit="局" onChange={(v) => set((x) => (x.match.rating.placement = v))} /></Field>
          <Field label="第一个段位从多少分起"><Num label="第一个段位从多少分起" value={g.base} {...lim('score')} unit="分" onChange={(v) => set((x) => (x.match.rating.base = v))} /></Field>
          <Field label="每多少分升一个"><Num label="每多少分升一个" value={g.step} {...lim('rankStep')} unit="分" onChange={(v) => set((x) => (x.match.rating.step = v))} /></Field>
          <Field label="段位名" hint="从低到高，空格隔开" wide>
            <Names value={g.ranks} onChange={(v) => set((x) => (x.match.rating.ranks = v))} />
          </Field>
        </div>
      </Card>
      <FairCards c={c} set={set} onOut={onOut} />
      <Card title="时间">
        <div class="adm-form">
          <Field label="配上后多久没进来算没来">
            <Num label="配上后多久没进来算没来" value={m.joinSeconds} {...lim('joinSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.joinSeconds = v))} />
          </Field>
          <Field label="每方"><Num label="每方" value={m.clock.minutes} {...lim('minutes')} unit="分钟" onChange={(v) => set((x) => (x.match.clock.minutes = v))} /></Field>
          <Field label="每步最多"><Num label="每步最多" value={m.clock.moveSeconds} {...lim('moveSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.clock.moveSeconds = v))} /></Field>
        </div>
      </Card>
      <Card title="排位找多宽" note={`${g.step} 分是一个段位。`}>
        <div class="adm-form">
          <Field label="一开始分差在多少以内"><Num label="一开始分差在多少以内" value={m.range.start} {...lim('start')} unit="分" onChange={(v) => set((x) => (x.match.range.start = v))} /></Field>
          <Field label="每过几秒放宽一次"><Num label="每过几秒放宽一次" value={m.range.everySeconds} {...lim('everySeconds')} unit="秒" onChange={(v) => set((x) => (x.match.range.everySeconds = v))} /></Field>
          <Field label="每次放宽"><Num label="每次放宽" value={m.range.step} {...lim('step')} unit="分" onChange={(v) => set((x) => (x.match.range.step = v))} /></Field>
          <Field label="最宽"><Num label="最宽" value={m.range.max} {...lim('max')} unit="分" onChange={(v) => set((x) => (x.match.range.max = v))} /></Field>
        </div>
      </Card>
      <Card title="最近 30 天" note="没等到：还没配上就走了。">
        <table class="adm-match-stats">
          <thead><tr><th>玩法</th><th>配上</th><th>其中分身</th><th>下完</th><th>没等到</th><th>平均等</th></tr></thead>
          <tbody>
            {MODES.map((s) => {
              const r = stats?.find((x) => x.mode === s);
              return <tr key={s}><td>{MATCH_MODES[s]}</td><td>{r?.matched ?? 0}</td><td>{r?.withBot ?? 0}</td><td>{r?.done ?? 0}</td><td>{r?.quit ?? 0}</td><td>{r?.matched ? `${r.waitSeconds} 秒` : '—'}</td></tr>;
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}

/** 一串名字，空格隔开 */
function Names({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <textarea class="adm-input adm-textarea" rows={3} value={text ?? value.join(' ')} onBlur={() => setText(null)} onInput={(e) => {
      const list = e.currentTarget.value.split(/\s+/).filter(Boolean);
      setText(e.currentTarget.value);
      if (list.length) onChange(list);
    }} />
  );
}
