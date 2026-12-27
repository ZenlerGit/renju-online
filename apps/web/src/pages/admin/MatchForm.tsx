import { useEffect, useState } from 'preact/hooks';
import { getRule, MATCH_LIMITS, MATCH_SPEED_NAMES, MATCH_STYLES, rankOf, ruleReady, type BalancedCounts, type MatchSize, type MatchSpeed, type MatchStyle } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { call, Card, Field, Num, Switch, type FormProps } from './kit.tsx';

interface Stat { style: MatchStyle; matched: number; withBot: number; done: number; quit: number; waitSeconds: number }
const STYLES = Object.keys(MATCH_STYLES) as MatchStyle[];

/** 后台「匹配」：开关、四种做法选一种、各项时间，和四种做法的数据 */
export function MatchForm({ c, set, onOut }: FormProps & { onOut: () => void }) {
  const m = c.match;
  const [data, setData] = useState<{ stats: Stat[]; counts: BalancedCounts } | null>(null);
  const stats = data?.stats;
  useEffect(() => {
    void call<{ stats: Stat[]; counts: BalancedCounts }>('GET', '/api/manage/match').then((r) => (r.status === 401 ? onOut() : r.ok && setData(r.data)));
  }, []);
  const g = m.rating;
  const [samples, setSamples] = useState<{ size: MatchSize; fresh: number; old: number }[]>([]);
  const [ranks, setRanks] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void call<{ samples: typeof samples }>('POST', '/api/manage/match/samples', g).then((r) => alive && r.ok && setSamples(r.data.samples));
    return () => void (alive = false);
  }, [g.start, g.spread, g.minSpread]);
  const usable = c.rules.filter((r) => r.enabled && getRule(r.rule).strongEngine && ruleReady({ ...c, balancedCounts: data?.counts }, r));
  const lim = (k: keyof typeof MATCH_LIMITS) => ({ lo: MATCH_LIMITS[k][0], hi: MATCH_LIMITS[k][1] });
  const picked = m.rules.flatMap((k) => usable.filter((r) => r.key === k));
  const clock = (s: MatchSpeed) => (
    <>
      <Field label={`${MATCH_SPEED_NAMES[s]}每方`} hint={s === 'slow' ? '只有「自己挑」能选慢棋' : undefined}>
        <Num label={`${MATCH_SPEED_NAMES[s]}每方`} value={m.clock[s].minutes} {...lim('minutes')} unit="分钟" onChange={(v) => set((x) => (x.match.clock[s].minutes = v))} />
      </Field>
      <Field label={`${MATCH_SPEED_NAMES[s]}每步最多`}>
        <Num label={`${MATCH_SPEED_NAMES[s]}每步最多`} value={m.clock[s].moveSeconds} {...lim('moveSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.clock[s].moveSeconds = v))} />
      </Field>
    </>
  );
  return (
    <>
      <Card title="用哪种" note="选一种，点「保存」马上换，玩家刷新页面后看到新的。">
        <div class="adm-form"><Switch label="打开匹配" hint="关着时对战页没有入口" on={m.enabled} onChange={(v) => set((x) => (x.match.enabled = v))} /></div>
        <div class="adm-match" role="radiogroup" aria-label="用哪种">
          {STYLES.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={m.style === s} class={m.style === s ? 'on' : ''} onClick={() => set((x) => (x.match.style = s))}>
              <b>{MATCH_STYLES[s].name}</b>
              <span>{MATCH_STYLES[s].desc}</span>
            </button>
          ))}
        </div>
      </Card>
      <Card title="规则" note="拖动排顺序，排前面的优先；没列出来的是停用了、机器人不会下，或者开局库还是空的。">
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
      <Card title="机器人">
        <div class="adm-form">
          <Switch label="没人时配机器人" hint="关着就一直等真人" on={m.bot} onChange={(v) => set((x) => (x.match.bot = v))} />
          <Switch label="和机器人下算分" on={g.botCounts} onChange={(v) => set((x) => (x.match.rating.botCounts = v))} />
          <Field label="机器人当多少分" hint="算分时用"><Num label="机器人当多少分" value={g.botScore} {...lim('score')} unit="分" onChange={(v) => set((x) => (x.match.rating.botScore = v))} /></Field>
        </div>
      </Card>
      <Card title="分数" note="四种做法都记分，只有段位匹配给玩家看。1 对 1 用 Glicko-2，2 对 2 用 OpenSkill，分开记。">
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
            <textarea class="adm-input adm-textarea" rows={3} value={ranks ?? g.ranks.join(' ')} onBlur={() => setRanks(null)} onInput={(e) => {
              const text = e.currentTarget.value;
              const list = text.split(/\s+/).filter(Boolean);
              setRanks(text);
              if (list.length) set((x) => (x.match.rating.ranks = list));
            }} />
          </Field>
        </div>
      </Card>
      <Card title="时间">
        <div class="adm-form">
          <Field label="等多久没人就配机器人">
            <Num label="等多久没人就配机器人" value={m.botAfterSeconds} {...lim('botAfterSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.botAfterSeconds = v))} />
          </Field>
          <Field label="配上后多久没进来算没来">
            <Num label="配上后多久没进来算没来" value={m.joinSeconds} {...lim('joinSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.joinSeconds = v))} />
          </Field>
          {clock('fast')}
          {clock('slow')}
        </div>
      </Card>
      <Card title="段位匹配找多宽" note={`${g.step} 分是一个段位。`}>
        <div class="adm-form">
          <Field label="一开始分差在多少以内"><Num label="一开始分差在多少以内" value={m.range.start} {...lim('start')} unit="分" onChange={(v) => set((x) => (x.match.range.start = v))} /></Field>
          <Field label="每过几秒放宽一次"><Num label="每过几秒放宽一次" value={m.range.everySeconds} {...lim('everySeconds')} unit="秒" onChange={(v) => set((x) => (x.match.range.everySeconds = v))} /></Field>
          <Field label="每次放宽"><Num label="每次放宽" value={m.range.step} {...lim('step')} unit="分" onChange={(v) => set((x) => (x.match.range.step = v))} /></Field>
          <Field label="最宽"><Num label="最宽" value={m.range.max} {...lim('max')} unit="分" onChange={(v) => set((x) => (x.match.range.max = v))} /></Field>
        </div>
      </Card>
      <Card title="最近 30 天" note="没等到：还没配上就走了。">
        <table class="adm-match-stats">
          <thead><tr><th>做法</th><th>配上</th><th>其中机器人</th><th>下完</th><th>没等到</th><th>平均等</th></tr></thead>
          <tbody>
            {STYLES.map((s) => {
              const r = stats?.find((x) => x.style === s);
              return <tr key={s}><td>{MATCH_STYLES[s].name}</td><td>{r?.matched ?? 0}</td><td>{r?.withBot ?? 0}</td><td>{r?.done ?? 0}</td><td>{r?.quit ?? 0}</td><td>{r?.matched ? `${r.waitSeconds} 秒` : '—'}</td></tr>;
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}
