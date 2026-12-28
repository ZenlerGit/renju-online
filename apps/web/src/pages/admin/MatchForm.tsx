import { useEffect, useState } from 'preact/hooks';
import { getRule, MATCH_LIMITS, MATCH_MODES, rankName, rankOf, rateGame, ruleReady, type BalancedCounts, type MatchMode } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { FairCards } from './FairCards.tsx';
import { PersonaCard } from './PersonaCard.tsx';
import { call, Card, Field, Num, Switch, type FormProps } from './kit.tsx';

interface Stat { mode: MatchMode; matched: number; withBot: number; done: number; quit: number; waitSeconds: number }
const MODES = Object.keys(MATCH_MODES) as MatchMode[];

/** 后台「匹配」：开关、规则、各项时间、分身、段位，和两种玩法的数据 */
export function MatchForm({ c, set, onOut }: FormProps & { onOut: () => void }) {
  const m = c.match;
  const [data, setData] = useState<{ stats: Stat[]; counts: BalancedCounts } | null>(null);
  const stats = data?.stats;
  useEffect(() => {
    void call<{ stats: Stat[]; counts: BalancedCounts }>('GET', '/api/manage/match').then((r) => (r.status === 401 ? onOut() : r.ok && setData(r.data)));
  }, []);
  const g = m.rating;
  const [ranks, setRanks] = useState<string | null>(null);
  const [titles, setTitles] = useState<string | null>(null);
  /** 赢或输给比自己高 gap 分的人，分变多少 */
  const move = (gap: number, games: number, score: 0 | 1) => {
    const me = 2000;
    const d = rateGame([[{ score: me, games }], [{ score: me + gap, games }]], score, g)[0][0]!.score - me;
    return d < 0 ? `−${-d}` : `+${d}`;
  };
  const usable = c.rules.filter((r) => r.enabled && getRule(r.rule).strongEngine && ruleReady({ ...c, balancedCounts: data?.counts }, r));
  const lim = (k: keyof typeof MATCH_LIMITS) => ({ lo: MATCH_LIMITS[k][0], hi: MATCH_LIMITS[k][1] });
  const picked = m.rules.flatMap((k) => usable.filter((r) => r.key === k));
  return (
    <>
      <Card title="匹配" note="匹配先来先配，不算分；排位找水平相近的，算段位分。">
        <div class="adm-form">
          <Switch label="打开匹配" hint="关着时对战页没有入口" on={m.enabled} onChange={(v) => set((x) => (x.match.enabled = v))} />
          <Switch label="打开排位" hint="关着时只有匹配，不显示段位和积分" on={m.rank} onChange={(v) => set((x) => (x.match.rank = v))} />
        </div>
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
      <Card title="没人时" note="不标对手是分身；排位里有分身的局会写「这局不算分」。">
        <div class="adm-form">
          <Switch label="让分身上场" hint="关着就一直等真人" on={m.bot} onChange={(v) => set((x) => (x.match.bot = v))} />
          <Field label="等多久没人就上场" hint="每次前后浮动四成">
            <Num label="等多久没人就上场" value={m.botAfterSeconds} {...lim('botAfterSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.botAfterSeconds = v))} />
          </Field>
        </div>
      </Card>
      <PersonaCard rating={g} onOut={onOut} />
      <Card title="分数" note="只有排位里真人对真人算分。赢比自己强的涨得多，输给比自己弱的跌得多；2 对 2 按两队平均分比。1 对 1 和 2 对 2 分开记。">
        <div class="adm-form">
          <Field label="新人多少分" hint="只影响以后新来的人"><Num label="新人多少分" value={g.start} {...lim('score')} unit="分" onChange={(v) => set((x) => (x.match.rating.start = v))} /></Field>
          <Field label="定级时一局最多涨跌"><Num label="定级时一局最多涨跌" value={g.kNew} {...lim('k')} unit="分" onChange={(v) => set((x) => (x.match.rating.kNew = v))} /></Field>
          <Field label="定级后一局最多涨跌"><Num label="定级后一局最多涨跌" value={g.k} {...lim('k')} unit="分" onChange={(v) => set((x) => (x.match.rating.k = v))} /></Field>
        </div>
        <table class="adm-match-stats">
          <thead><tr><th>对手</th><th>定级时 赢 / 输</th><th>定级后 赢 / 输</th></tr></thead>
          <tbody>
            {([['和我同分', 0], ['比我高 200 分', 200], ['比我低 200 分', -200]] as const).map(([name, gap]) => (
              <tr key={gap}><td>{name}</td>{[0, g.placement].map((n, i) => <td key={i}>{move(gap, n, 1)} / {move(gap, n, 0)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="段位" note={`新人是${rankOf(g.start, g).name}；最高的${rankName(g.ranks.length - 1, g)}要 ${g.base + (g.ranks.length - 1) * g.step} 分。`}>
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
          <Field label="段位雅称" hint="和上面的段位一一对应，空格隔开；不要就清空" wide>
            <textarea class="adm-input adm-textarea" rows={3} value={titles ?? g.titles.join(' ')} onBlur={() => setTitles(null)} onInput={(e) => {
              const text = e.currentTarget.value;
              setTitles(text);
              set((x) => (x.match.rating.titles = text.split(/\s+/).filter(Boolean)));
            }} />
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
