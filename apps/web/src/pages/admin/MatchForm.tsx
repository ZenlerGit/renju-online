import { useEffect, useState } from 'preact/hooks';
import { getRule, GUARDS, MATCH_LIMITS, MATCH_MODES, NAME_STYLES, ruleReady, segName, STAR_LIMITS, TOP_SEG, type BalancedCounts, type Guard, type MatchMode, type NameStyle, type RatingConfig, type StarConfig, type StarTier } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { FairCards } from './FairCards.tsx';
import { PersonaCard } from './PersonaCard.tsx';
import { call, Card, Field, Num, Select, Switch, Toggle, type FormProps } from './kit.tsx';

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
  type Flat = 'streak' | 'soft' | 'fall' | 'most' | 'days';
  const num = (label: string, k: Flat, unit: string, hint?: string) => (
    <Field label={label} hint={hint}><Num label={label} value={star[k]} lo={STAR_LIMITS[k][0]} hi={STAR_LIMITS[k][1]} unit={unit} onChange={(v) => set((x) => (x.match.star[k] = v))} /></Field>
  );
  const boost = (label: string, k: keyof StarConfig['boost'], unit: string, hint?: string) => (
    <Field label={label} hint={hint}><Num label={label} value={star.boost[k]} lo={STAR_LIMITS[k][0]} hi={STAR_LIMITS[k][1]} unit={unit} onChange={(v) => set((x) => (x.match.star.boost[k] = v))} /></Field>
  );
  const rating = (label: string, k: keyof RatingConfig, hint?: string) => {
    const [lo, hi] = MATCH_LIMITS[k === 'start' ? 'score' : 'spread'];
    return <Field label={label} hint={hint}><Num label={label} value={m.rating[k]} lo={lo} hi={hi} unit="分" onChange={(v) => set((x) => (x.match.rating[k] = v))} /></Field>;
  };
  const tier = (i: number, more: Partial<StarTier>) => set((x) => void Object.assign(x.match.star.tiers[i]!, more));
  const backs = star.tiers.map((t, i): [string, string] => [String(i), t.name]);
  const topName = segName(TOP_SEG, star);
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
      <Card title="段位" note={`从低到高 9 大段，每大段 3 小段，一共 ${star.tiers.reduce((n, t, i) => n + t.stars * (i === 8 ? 2 : 3), 0)} 颗星到${topName}，到了改记积分、不封顶。满星后再赢一局升段。改了马上改变所有人的段位。`}>
        <div class="adm-form">
          <Field label="玩家看到的名字">
            <Select label="玩家看到的名字" value={star.style} options={Object.entries(NAME_STYLES) as [NameStyle, string][]} onChange={(v) => set((x) => (x.match.star.style = v))} />
          </Field>
        </div>
        <div class="adm-match-ladder">{Array.from({ length: TOP_SEG + 1 }, (_, i) => <span key={i}>{segName(i, star)}</span>)}</div>
        {star.tiers.map((t, i) => (
          <div key={i} class="adm-persona">
            <input class="adm-input" aria-label={`第 ${i + 1} 大段名`} maxLength={8} value={t.name} onInput={(e) => tier(i, { name: e.currentTarget.value })} />
            <label>每小段 <Num label={`${t.name}每小段几颗星`} value={t.stars} lo={STAR_LIMITS.stars[0]} hi={STAR_LIMITS.stars[1]} unit="颗" onChange={(stars) => tier(i, { stars })} /></label>
            <label>输了 <Select label={`${t.name}输了保不保`} value={t.guard} options={Object.entries(GUARDS) as [Guard, string][]} onChange={(guard) => tier(i, { guard })} /></label>
            <label>连胜多加 <Toggle label={`${t.name}连胜多加`} on={t.streak} onChange={(streak) => tier(i, { streak })} /></label>
            <label>换季退到 <Select label={`${t.name}换季退到`} value={String(t.back)} options={backs} onChange={(v) => tier(i, { back: Number(v) })} /></label>
            <div class="adm-match-names">
              {t.segs.map((n, j) => (
                <span key={j}>
                  {(['short', 'full'] as const).map((k) => <input key={k} class="adm-input" aria-label={`${t.name}第 ${j + 1} 小段${NAME_STYLES[k]}`} maxLength={8} value={n[k]} onInput={(e) => { const v = e.currentTarget.value; set((x) => (x.match.star.tiers[i]!.segs[j]![k] = v)); }} />)}
                </span>
              ))}
            </div>
          </div>
        ))}
      </Card>
      <Card title="加星和保底" note="赢一局加一颗，输一局掉一颗，和棋不动。「保几局」「不掉回去」只管从一个大段掉回下面的大段。">
        <div class="adm-form">
          {num('连胜到第几局起加两颗', 'streak', '局', '0 是不多加')}
          {num('大段门口保几局', 'soft', '局', '第一小段 0 颗时再输这么多局不掉，赢一局补满')}
          {num('掉回上一小段时少几颗', 'fall', '颗', '0 是满星')}
          {num('一局最多加几颗', 'most', '颗')}
        </div>
      </Card>
      <Card title="强的人爬得快" note="每个人有个玩家看不到的水平分，按对手强弱算。段位比水平分低得多时，每胜多给星，追上就恢复。">
        <div class="adm-form">
          {boost('每胜的星乘几倍', 'times', '倍', '1 是不多给')}
          {boost('低几个小段以上才算', 'gap', '段')}
          {boost('先下满几局', 'games', '局', '新人没有')}
          {boost('水平分多少对应最低一段', 'base', '分')}
          {boost('水平分每高多少算一小段', 'step', '分')}
          {rating('新人的水平分', 'start')}
          {rating('新人有多拿不准', 'spread', '越大，头几局涨跌越多')}
          {rating('老手有多拿不准', 'minSpread', '越大，老手每局涨跌越多')}
        </div>
      </Card>
      <Card title={topName} note="只和同段、九霄的人下，按分差加减，上来了这赛季不掉下去。">
        <div class="adm-form">
          <Field label="刚进来多少分"><Num label="刚进来多少分" value={star.top.start} lo={STAR_LIMITS.start[0]} hi={STAR_LIMITS.start[1]} unit="分" onChange={(v) => set((x) => (x.match.star.top.start = v))} /></Field>
          <Field label="一局加减多大" hint="越大加减越多；80 时赢同分的人约加 17 分"><Num label="一局加减多大" value={star.top.swing} lo={STAR_LIMITS.swing[0]} hi={STAR_LIMITS.swing[1]} onChange={(v) => set((x) => (x.match.star.top.swing = v))} /></Field>
          <Field label="换季退到"><Select label={`${topName}换季退到`} value={String(star.top.back)} options={backs} onChange={(v) => set((x) => (x.match.star.top.back = Number(v)))} /></Field>
        </div>
      </Card>
      <Card title="赛季" note={data?.season ? `现在是第 ${data.season.n} 赛季，${new Date(data.season.endsAt).toLocaleDateString('zh-CN')} 结束。` : '打开排位后开始第一个赛季。'}>
        <div class="adm-form">
          {num('一个赛季多少天', 'days', '天', '从这赛季开始那天算；改短到已经过了的天数，这赛季马上结束')}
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
      <Card title="排位找多宽" note="按显示的段位找，先找最近的。">
        <div class="adm-form">
          <Field label="一开始差几个小段以内"><Num label="一开始差几个小段以内" value={m.near.start} {...lim('start')} unit="段" onChange={(v) => set((x) => (x.match.near.start = v))} /></Field>
          <Field label="每过几秒放宽一次"><Num label="每过几秒放宽一次" value={m.near.everySeconds} {...lim('everySeconds')} unit="秒" onChange={(v) => set((x) => (x.match.near.everySeconds = v))} /></Field>
          <Field label="每次放宽"><Num label="每次放宽" value={m.near.step} {...lim('step')} unit="段" onChange={(v) => set((x) => (x.match.near.step = v))} /></Field>
          <Field label="最宽"><Num label="最宽" value={m.near.max} {...lim('max')} unit="段" onChange={(v) => set((x) => (x.match.near.max = v))} /></Field>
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
