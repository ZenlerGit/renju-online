import { useEffect, useState } from 'preact/hooks';
import { FAIR_LIMITS, type FairPair, type FairReport } from '@renju/core';
import { call, Card, Field, fmtTime, Num, Switch, type FormProps } from './kit.tsx';

const MARKS: Record<FairPair['marks'][number], string> = { email: '同一个邮箱', device: '同一台设备' };

/** 后台「排位防刷」：参数，和最近 30 天要留意的人 */
export function FairCards({ c, set, onOut }: FormProps & { onOut: () => void }) {
  const f = c.fair;
  const [data, setData] = useState<FairReport | null>(null);
  const [percents, setPercents] = useState<string | null>(null);
  useEffect(() => {
    void call<FairReport>('GET', '/api/manage/fair').then((r) => (r.status === 401 ? onOut() : r.ok && setData(r.data)));
  }, []);
  const lim = (k: keyof typeof FAIR_LIMITS) => ({ lo: FAIR_LIMITS[k][0], hi: FAIR_LIMITS[k][1] });
  return (
    <>
      <Card title="排位防刷" note="有机器人的局不算分；没下几手就退的，照样算输。">
        <div class="adm-form">
          <Switch label="影响算分" hint="关着只记录" on={f.apply} onChange={(v) => set((x) => (x.fair.apply = v))} />
          <Field label="多久内又碰上算重复"><Num label="多久内又碰上算重复" value={f.repeatHours} {...lim('repeatHours')} unit="小时" onChange={(v) => set((x) => (x.fair.repeatHours = v))} /></Field>
          <Field label="第 1、2、3… 局各算百分之几" hint="空格隔开，后面的都按最后一个">
            <input class="adm-input" aria-label="第 1、2、3… 局各算百分之几" value={percents ?? f.repeatPercents.join(' ')} onBlur={() => setPercents(null)} onInput={(e) => {
              const text = e.currentTarget.value;
              const list = text.split(/\s+/).filter(Boolean).map(Number);
              setPercents(text);
              if (list.length && list.length <= 10 && list.every((n) => Number.isInteger(n) && n >= FAIR_LIMITS.percent[0] && n <= FAIR_LIMITS.percent[1])) set((x) => (x.fair.repeatPercents = list));
            }} />
          </Field>
          <Field label="没下满几手就退算提前退"><Num label="没下满几手就退算提前退" value={f.earlyMoves} {...lim('earlyMoves')} unit="手" onChange={(v) => set((x) => (x.fair.earlyMoves = v))} /></Field>
          <Field label="前几局是定级期"><Num label="前几局是定级期" value={f.placementGames} {...lim('placementGames')} unit="局" onChange={(v) => set((x) => (x.fair.placementGames = v))} /></Field>
          <Field label="对手在定级期，这局算"><Num label="对手在定级期，这局算" value={f.placingFoePercent} {...lim('percent')} unit="%" onChange={(v) => set((x) => (x.fair.placingFoePercent = v))} /></Field>
          <Switch label="标记同一台设备" hint="网络和浏览器都一样；一家人也会一样，只供参考" on={f.sameDevice} onChange={(v) => set((x) => (x.fair.sameDevice = v))} />
          <Field label="记录留多久" hint="到期就删，找不回来"><Num label="记录留多久" value={f.keepDays} {...lim('keepDays')} unit="天" onChange={(v) => set((x) => (x.fair.keepDays = v))} /></Field>
        </div>
      </Card>
      <Card title="要留意的人" note={`最近 30 天排位 ${data?.games ?? 0} 局：有机器人 ${data?.bot ?? 0}，打折 ${data?.cut ?? 0}，提前退 ${data?.early ?? 0}。只列出来，不处罚。`}>
        {data?.pairs.length ? (
          <div class="adm-fair">
            <table class="adm-match-stats">
              <thead><tr><th>两个人</th><th>局数</th><th>胜负</th><th>提前退</th><th>打折</th><th>标记</th><th>最近</th></tr></thead>
              <tbody>
                {data.pairs.map((p) => (
                  <tr key={`${p.a} ${p.b}`}><td>{p.names[0]} 对 {p.names[1]}</td><td>{p.games}</td><td>{p.wins.join(' : ')}</td><td>{p.early.join(' : ')}</td><td>{p.cut}</td><td>{p.marks.map((m) => MARKS[m]).join('、') || '—'}</td><td>{fmtTime(p.last)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p class="adm-note">还没有。</p>}
      </Card>
    </>
  );
}
