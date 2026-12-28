import { useEffect, useState } from 'preact/hooks';
import { getRule, MATCH_LIMITS, MATCH_MODES, ruleReady, STAR_LIMITS, TIER_NAME_SETS, topStars, type BalancedCounts, type MatchMode, type StarConfig, type StarTier } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { FairCards } from './FairCards.tsx';
import { PersonaCard } from './PersonaCard.tsx';
import { call, Card, Field, Num, Switch, Toggle, type FormProps } from './kit.tsx';

interface Stat { mode: MatchMode; matched: number; withBot: number; done: number; quit: number; waitSeconds: number }
const MODES = Object.keys(MATCH_MODES) as MatchMode[];

/** 后台「匹配」：开关、规则、各项时间、分身、段位，和两种玩法的数据 */
export function MatchForm({ c, set, onOut }: FormProps & { onOut: () => void }) {
  const m = c.match;
  const [data, setData] = useState<{ stats: Stat[]; counts: BalancedCounts; season: { n: number; endsAt: number } | null } | null>(null);
  const stats = data?.stats;
  useEffect(() => {
    void call<NonNullable<typeof data>>('GET', '/api/manage/match').then((r) => (r.status === 401 ? onOut() : r.ok && setData(r.data)));
  }, []);
  const star = m.star;
  const num = (label: string, k: Exclude<keyof StarConfig, 'tiers'>, unit: string, hint?: string) => (
    <Field label={label} hint={hint}><Num label={label} value={star[k]} lo={STAR_LIMITS[k][0]} hi={STAR_LIMITS[k][1]} unit={unit} onChange={(v) => set((x) => (x.match.star[k] = v))} /></Field>
  );
  const tier = (i: number, more: Partial<StarTier>) => set((x) => void Object.assign(x.match.star.tiers[i]!, more));
  const usable = c.rules.filter((r) => r.enabled && getRule(r.rule).strongEngine && ruleReady({ ...c, balancedCounts: data?.counts }, r));
  const lim = (k: keyof typeof MATCH_LIMITS) => ({ lo: MATCH_LIMITS[k][0], hi: MATCH_LIMITS[k][1] });
  const picked = m.rules.flatMap((k) => usable.filter((r) => r.key === k));
  return (
    <>
      <Card title="匹配" note="匹配先来先配，不算星；排位找段位相近的，赢了加星、输了掉星。">
        <div class="adm-form">
          <Switch label="打开匹配" hint="关着时对战页没有入口" on={m.enabled} onChange={(v) => set((x) => (x.match.enabled = v))} />
          <Switch label="打开排位" hint="关着时只有匹配，不显示段位，赛季不换" on={m.rank} onChange={(v) => set((x) => (x.match.rank = v))} />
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
      <Card title="没人时" note="不标对手是分身；排位里有分身的局会写「这局不算星」。">
        <div class="adm-form">
          <Switch label="让分身上场" hint="关着就一直等真人" on={m.bot} onChange={(v) => set((x) => (x.match.bot = v))} />
          <Field label="等多久没人就上场" hint="每次前后浮动四成">
            <Num label="等多久没人就上场" value={m.botAfterSeconds} {...lim('botAfterSeconds')} unit="秒" onChange={(v) => set((x) => (x.match.botAfterSeconds = v))} />
          </Field>
        </div>
      </Card>
      <PersonaCard onOut={onOut} />
      <Card title="段位" note={`从低到高，拖动排顺序。攒 ${topStars(star)} 颗星到${star.tiers.at(-1)!.name}，到了不封顶。改星数会马上改变所有人显示的段位，攒的星不变。`}>
        <div class="adm-match-rules">
          <span>换一套名字</span>
          {TIER_NAME_SETS.map((s) => <button key={s.id} type="button" class="adm-btn" title={s.tiers.join('、')} onClick={() => set((x) => x.match.star.tiers.forEach((t, i) => (t.name = s.tiers[i] ?? t.name)))}>{s.name}：{s.tiers.join(' ')}</button>)}
        </div>
        {star.tiers.map((t, i) => (
          <div key={i} data-sort-row class="adm-persona">
            <DragHandle index={i} label={t.name} onMove={(a, b) => set((x) => moveItem(x.match.star.tiers, a, b))} />
            <input class="adm-input" aria-label="段位名" maxLength={8} value={t.name} onInput={(e) => tier(i, { name: e.currentTarget.value })} />
            {i < star.tiers.length - 1 ? <label>攒 <Num label={`${t.name}攒几颗星升段`} value={t.stars} lo={STAR_LIMITS.stars[0]} hi={STAR_LIMITS.stars[1]} unit="颗升段" onChange={(stars) => tier(i, { stars })} /></label> : <span>不封顶</span>}
            <label>输了不掉星 <Toggle label={`${t.name}输了不掉星`} on={t.safe} onChange={(safe) => tier(i, { safe })} /></label>
            {star.tiers.length > STAR_LIMITS.tiers[0] ? <button type="button" class="adm-btn" aria-label={`去掉${t.name}`} onClick={() => set((x) => void x.match.star.tiers.splice(i, 1))}>×</button> : null}
          </div>
        ))}
        {star.tiers.length < STAR_LIMITS.tiers[1] ? <div class="adm-match-rules"><button type="button" class="adm-btn" onClick={() => set((x) => void x.match.star.tiers.push({ name: '新段位', stars: 5, safe: false }))}>+ 加一段</button></div> : null}
      </Card>
      <Card title="加星和保护" note="赢一局加一颗，输一局掉一颗，和棋不动。">
        <div class="adm-form">
          {num('连胜到第几局起多加一颗', 'streak', '局', '0 是不多加')}
          {num('每次升段送几次保护', 'shield', '次', '0 星时输了不掉段')}
        </div>
      </Card>
      <Card title="赛季" note={data?.season ? `现在是第 ${data.season.n} 赛季，${new Date(data.season.endsAt).toLocaleDateString('zh-CN')} 结束。` : '打开排位后开始第一个赛季。'}>
        <div class="adm-form">
          {num('一个赛季多少天', 'days', '天', '从这赛季开始那天算；改短到已经过了的天数，这赛季马上结束')}
          {num('新赛季留下多少星', 'keep', '%', '最后一段里多攒的不算')}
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
      <Card title="排位找多宽" note={`到了${star.tiers.at(-1)!.name}都算一样强，不看多攒了几颗。`}>
        <div class="adm-form">
          <Field label="一开始差几颗星以内"><Num label="一开始差几颗星以内" value={m.near.start} {...lim('start')} unit="颗" onChange={(v) => set((x) => (x.match.near.start = v))} /></Field>
          <Field label="每过几秒放宽一次"><Num label="每过几秒放宽一次" value={m.near.everySeconds} {...lim('everySeconds')} unit="秒" onChange={(v) => set((x) => (x.match.near.everySeconds = v))} /></Field>
          <Field label="每次放宽"><Num label="每次放宽" value={m.near.step} {...lim('step')} unit="颗" onChange={(v) => set((x) => (x.match.near.step = v))} /></Field>
          <Field label="最宽"><Num label="最宽" value={m.near.max} {...lim('max')} unit="颗" onChange={(v) => set((x) => (x.match.near.max = v))} /></Field>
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
