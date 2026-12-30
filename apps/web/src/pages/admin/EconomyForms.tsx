import { useEffect, useState } from 'preact/hooks';
import {
  AGE_BANDS, CHANNELS, ECONOMY_LIMITS, ENERGY_PLAYS, LEDGER_REASONS, packCoins, SHOP_SLOTS, TASK_KINDS,
  type AgeBand, type Channel, type EconomyConfig, type EnergyPlay, type EnergyState, type LedgerReason, type LedgerRow, type ShopSlot,
} from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { ItemArt } from '../../economy/ShopPage.tsx';
import '../../economy/economy.css';
import { call, Card, Field, fmtTime, Num, Select, Switch, Toggle, type FormProps, type Notices } from './kit.tsx';

/** 后台「金币与体力」：体力、金币、商城、充值四栏跟着保存走，玩家一栏单独存 */

const lim = (k: keyof typeof ECONOMY_LIMITS) => ({ lo: ECONOMY_LIMITS[k][0], hi: ECONOMY_LIMITS[k][1] });
const keys = <T extends string>(o: Record<T, unknown>) => Object.keys(o) as T[];
const edit = (set: FormProps['set']) => (f: (e: EconomyConfig) => void) => set((c) => f(c.economy));
const newId = (head: string) => `${head}-${Date.now().toString(36)}`;

function Channels({ on, flip }: { on: Record<Channel, boolean>; flip: (c: Channel, v: boolean) => void }) {
  return <>{keys(CHANNELS).map((k) => <Switch key={k} label={CHANNELS[k]} on={on[k]} onChange={(v) => flip(k, v)} />)}</>;
}

export function EnergyForm({ c, set }: FormProps) {
  const { energy: e, ads, enabled } = c.economy;
  const up = edit(set);
  const num = (label: string, k: 'max' | 'minutes' | 'newbieDays' | 'packSize' | 'packPrice' | 'packPerDay', l: keyof typeof ECONOMY_LIMITS, unit: string, hint?: string) => (
    <Field label={label} hint={hint}><Num label={label} value={e[k]} {...lim(l)} unit={unit} onChange={(v) => up((x) => (x.energy[k] = v))} /></Field>
  );
  return (
    <>
      <Card title="金币与体力" note="关着时玩家看不到金币、体力和商城，什么都不扣。">
        <div class="adm-form"><Switch label="打开" on={enabled} onChange={(v) => up((x) => (x.enabled = v))} /></div>
      </Card>
      <Card title="体力" note={`从 0 到满要 ${Math.round((e.max * e.minutes) / 6) / 10} 小时。`}>
        <div class="adm-form">
          {num('上限', 'max', 'max', '点')}
          {num('多久恢复 1 点', 'minutes', 'minutes', '分钟')}
          {num('新人几天不扣', 'newbieDays', 'newbieDays', '天', '从注册算起')}
        </div>
      </Card>
      <Card title="各玩法" note="好友房、机器人、学习、复盘、做过的题都不扣。残局新题只在第一次打开时扣。">
        <table class="adm-match-stats">
          <thead><tr><th>玩法</th><th>扣体力</th><th>赢了退</th><th>赢了给金币</th></tr></thead>
          <tbody>
            {keys<EnergyPlay>(ENERGY_PLAYS).map((k) => {
              const p = e.plays[k];
              const name = ENERGY_PLAYS[k];
              return (
                <tr key={k}>
                  <td>{name}</td>
                  <td><Num label={`${name}扣体力`} value={p.cost} {...lim('energy')} onChange={(v) => up((x) => { x.energy.plays[k].cost = v; x.energy.plays[k].back = Math.min(v, p.back); })} /></td>
                  <td>{k === 'challenge' ? '—' : <Num label={`${name}赢了退`} value={p.back} lo={0} hi={p.cost} onChange={(v) => up((x) => (x.energy.plays[k].back = v))} />}</td>
                  <td>{k === 'challenge' ? '—' : <Num label={`${name}赢了给金币`} value={p.coins} {...lim('coins')} onChange={(v) => up((x) => (x.energy.plays[k].coins = v))} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <Card title="金币换体力">
        <div class="adm-form">
          {num('换一次得', 'packSize', 'max', '点')}
          {num('要多少金币', 'packPrice', 'price', '金币')}
          {num('一天几次', 'packPerDay', 'perDay', '次')}
        </div>
      </Card>
      <Card title="看广告补体力" note="现在放的是占位画面，还没接广告平台。">
        <div class="adm-form">
          <Channels on={ads.on} flip={(k, v) => up((x) => (x.ads.on[k] = v))} />
          <Field label="看一次得"><Num label="看一次得" value={ads.energy} {...lim('max')} unit="点" onChange={(v) => up((x) => (x.ads.energy = v))} /></Field>
          <Field label="一天几次"><Num label="一天几次" value={ads.perDay} {...lim('perDay')} unit="次" onChange={(v) => up((x) => (x.ads.perDay = v))} /></Field>
          <Field label="看多久"><Num label="看多久" value={ads.seconds} {...lim('seconds')} unit="秒" onChange={(v) => up((x) => (x.ads.seconds = v))} /></Field>
        </div>
      </Card>
    </>
  );
}

export function CoinForm({ c, set }: FormProps) {
  const e = c.economy;
  const up = edit(set);
  const daily = e.sign.reduce((a, b) => a + b, 0) / 7 + e.tasks.reduce((a, t) => a + (t.on ? t.coins : 0), 0) + e.playCoinsPerDay;
  return (
    <>
      <Card title="签到" note="签满 7 次从头来，断了接着数，不清零。">
        <div class="adm-form">
          {e.sign.map((n, i) => <Field key={i} label={`第 ${i + 1} 次`}><Num label={`第 ${i + 1} 次`} value={n} {...lim('coins')} unit="金币" onChange={(v) => up((x) => (x.sign[i] = v))} /></Field>)}
        </div>
      </Card>
      <Card title="每日任务" note="拖动排顺序。">
        <div class="ec-adm-list">
          {e.tasks.map((t, i) => (
            <div key={t.kind} data-sort-row class="ec-adm-row">
              <DragHandle index={i} label={TASK_KINDS[t.kind]} onMove={(a, b) => up((x) => moveItem(x.tasks, a, b))} />
              <b class="grow">{TASK_KINDS[t.kind]}</b>
              <Num label="要几次" value={t.need} {...lim('need')} unit="次" onChange={(v) => up((x) => (x.tasks[i]!.need = v))} />
              <Num label="给多少金币" value={t.coins} {...lim('coins')} unit="金币" onChange={(v) => up((x) => (x.tasks[i]!.coins = v))} />
              <Toggle on={t.on} label={`显示${TASK_KINDS[t.kind]}`} onChange={(v) => up((x) => (x.tasks[i]!.on = v))} />
            </div>
          ))}
        </div>
      </Card>
      <Card title="玩出来的金币" note={`照现在的设置，一个人一天最多拿 ${Math.round(daily)} 金币左右。`}>
        <div class="adm-form">
          <Field label="一天最多" hint="赢棋和做对题加起来"><Num label="一天最多" value={e.playCoinsPerDay} {...lim('coins')} unit="金币" onChange={(v) => up((x) => (x.playCoinsPerDay = v))} /></Field>
          <Field label="对局至少下几手" hint="不到的不给金币、不退体力、不算任务"><Num label="对局至少下几手" value={e.minMoves} {...lim('minMoves')} unit="手" onChange={(v) => up((x) => (x.minMoves = v))} /></Field>
        </div>
      </Card>
    </>
  );
}

export function ShopForm({ c, set }: FormProps) {
  const up = edit(set);
  return (
    <Card title="外观" note="拖动排顺序。下架后不能再买，买过的照样能用。">
      <div class="ec-adm-list">
        {c.economy.shop.map((s, i) => (
          <div key={s.id} data-sort-row class="ec-adm-row">
            <DragHandle index={i} label={s.name} onMove={(a, b) => up((x) => moveItem(x.shop, a, b))} />
            <ItemArt item={s} />
            <span class="grow ec-adm-item">
              <span class="ec-adm-line">
                <small>{SHOP_SLOTS[s.slot].name}</small>
                <input class="adm-input" aria-label="名字" maxLength={8} value={s.name} onInput={(e) => { const v = e.currentTarget.value; up((x) => (x.shop[i]!.name = v)); }} />
                <Num label={`${s.name}价格`} value={s.price} {...lim('price')} unit="金币" onChange={(v) => up((x) => (x.shop[i]!.price = v))} />
              </span>
              <span class="ec-adm-line">
                {SHOP_SLOTS[s.slot].colors.map((name, k) => <input key={name} type="color" title={name} aria-label={`${s.name}${name}`} value={s.colors[k]} onInput={(e) => { const v = e.currentTarget.value; up((x) => (x.shop[i]!.colors[k] = v)); }} />)}
              </span>
            </span>
            <Toggle on={s.on} label={`上架${s.name}`} onChange={(v) => up((x) => (x.shop[i]!.on = v))} />
          </div>
        ))}
      </div>
      <div class="ec-adm-line" style={{ marginTop: '10px' }}>
        {keys<ShopSlot>(SHOP_SLOTS).map((slot) => (
          <button key={slot} type="button" class="adm-btn" onClick={() => up((x) => {
            const like = x.shop.find((s) => s.slot === slot);
            x.shop.push({ id: newId(slot), slot, name: `新${SHOP_SLOTS[slot].name}`, price: 1000, colors: like ? [...like.colors] : SHOP_SLOTS[slot].colors.map(() => '#888888'), on: false });
          })}>+ {SHOP_SLOTS[slot].name}</button>
        ))}
      </div>
    </Card>
  );
}

export function PayForm({ c, set }: FormProps) {
  const { pay, minors } = c.economy;
  const up = edit(set);
  return (
    <>
      <Card title="充值入口" note="真支付还没接。小游戏备案写的是没有付费，那一项先别开。">
        <div class="adm-form">
          <Channels on={pay.on} flip={(k, v) => up((x) => (x.pay.on[k] = v))} />
          <Switch label="假支付" hint="点一下就当付过了，只用来测试；关着时没有充值入口" on={pay.fake} onChange={(v) => up((x) => (x.pay.fake = v))} />
        </div>
      </Card>
      <Card title="档位" note="拖动排顺序。">
        <div class="adm-form"><Field label="1 元换多少金币"><Num label="1 元换多少金币" value={pay.rate} {...lim('rate')} unit="金币" onChange={(v) => up((x) => (x.pay.rate = v))} /></Field></div>
        <div class="ec-adm-list" style={{ marginTop: '10px' }}>
          {pay.packs.map((p, i) => (
            <div key={p.id} data-sort-row class="ec-adm-row">
              <DragHandle index={i} label={`${p.yuan} 元`} onMove={(a, b) => up((x) => moveItem(x.pay.packs, a, b))} />
              <Num label="多少元" value={p.yuan} {...lim('yuan')} unit="元" onChange={(v) => up((x) => (x.pay.packs[i]!.yuan = v))} />
              <Num label="多送多少" value={p.bonus} {...lim('coins')} unit="多送" onChange={(v) => up((x) => (x.pay.packs[i]!.bonus = v))} />
              <b class="grow">得 {packCoins(p, pay.rate)}</b>
              <Toggle on={p.on} label={`显示 ${p.yuan} 元`} onChange={(v) => up((x) => (x.pay.packs[i]!.on = v))} />
            </div>
          ))}
        </div>
        <button type="button" class="adm-btn" style={{ marginTop: '10px' }} onClick={() => up((x) => x.pay.packs.push({ id: newId('p'), yuan: 10, bonus: 0, on: false }))}>+ 一档</button>
      </Card>
      <Card title="未成年人限额" note="打开后，没有年龄信息的人都不能充值。实名认证还没接，年龄只能在「玩家」里手动标。不满 8 岁的一律不能充。">
        <div class="adm-form">
          <Switch label="打开限额" on={minors.on} onChange={(v) => up((x) => (x.minors.on = v))} />
          {(['young', 'teen'] as const).flatMap((b) => (['once', 'month'] as const).map((k) => {
            const label = `${AGE_BANDS[b]}，${k === 'once' ? '一次' : '一个月'}`;
            return <Field key={label} label={label}><Num label={label} value={minors[b][k]} {...lim('limit')} unit="元" onChange={(v) => up((x) => (x.minors[b][k] = v))} /></Field>;
          }))}
        </div>
      </Card>
    </>
  );
}

interface Wallet { coins: number; energy: EnergyState; age: AgeBand | null }
interface Found extends Wallet { id: string; nickname: string }
interface Order { id: string; yuan: number; coins: number; state: string; createdAt: number }
interface Flow { kind: 'coin' | 'energy'; reason: LedgerReason; into: number; out: number; people: number }
const UNIT = { coin: '金币', energy: '体力' } as const;

/** 找人、看流水、加减金币和体力、标年龄、退款；底下是全站 7 天进出 */
export function EconomyPlayers({ onOk, onError, onOut }: Notices) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<Found[] | null>(null);
  const [who, setWho] = useState<Found | null>(null);
  const [data, setData] = useState<(Wallet & { rows: LedgerRow[]; orders: Order[] }) | null>(null);
  const [flow, setFlow] = useState<Flow[]>([]);
  const [kind, setKind] = useState<'coin' | 'energy'>('coin');
  const [delta, setDelta] = useState(100);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const ask = async <T,>(method: string, path: string, body?: unknown): Promise<T | null> => {
    const r = await call<T>(method, `/api/manage/economy${path}`, body);
    if (r.status === 401) onOut();
    else if (!r.ok) onError(r.data.error ?? '操作失败');
    return r.ok ? r.data : null;
  };
  const loadFlow = () => void ask<{ flow: Flow[] }>('GET', '').then((d) => d && setFlow(d.flow));
  useEffect(loadFlow, []);
  const open = async (p: Found) => {
    setWho(p);
    setData(await ask('GET', `/player?id=${encodeURIComponent(p.id)}`));
  };
  const change = async (path: string, body: object, ok: string) => {
    setBusy(true);
    const done = await ask('POST', path, body);
    setBusy(false);
    if (!done) return;
    onOk(ok);
    setNote('');
    loadFlow();
    await open(who!);
  };
  return (
    <>
      <Card title="找玩家">
        <form class="ec-adm-line" onSubmit={(e) => { e.preventDefault(); setWho(null); void ask<{ list: Found[] }>('GET', `/find?q=${encodeURIComponent(q)}`).then((d) => d && setList(d.list)); }}>
          <input class="adm-input" placeholder="名字，或编号开头几位" aria-label="名字或编号" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
          <button class="adm-btn">找</button>
        </form>
        {list && !who ? (
          <table class="adm-match-stats">
            <thead><tr><th>名字</th><th>编号</th><th>金币</th><th>体力</th><th /></tr></thead>
            <tbody>{list.map((p) => <tr key={p.id}><td>{p.nickname || '—'}</td><td>{p.id.slice(0, 8)}</td><td>{p.coins}</td><td>{p.energy.value}</td><td><button class="adm-btn adm-btn-sm" onClick={() => void open(p)}>看</button></td></tr>)}</tbody>
          </table>
        ) : null}
        {list?.length === 0 ? <p class="adm-hint">没找到</p> : null}
      </Card>
      {who && data ? (
        <Card title={`${who.nickname || who.id.slice(0, 8)}：${data.coins} 金币，${data.energy.value} 体力`} right={<button class="adm-btn adm-btn-sm" onClick={() => setWho(null)}>返回</button>}>
          <div class="adm-form">
            <Field label="加减" group>
              <span class="ec-adm-line">
                <Select label="加减什么" value={kind} options={[['coin', '金币'], ['energy', '体力']]} onChange={setKind} />
                <Num label="多少" value={delta} lo={-1_000_000} hi={1_000_000} onChange={setDelta} />
                <input class="adm-input" placeholder="为什么" aria-label="为什么" maxLength={60} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
                <button type="button" class="adm-btn" disabled={busy || !delta} onClick={() => void change('/adjust', { id: who.id, kind, delta, note, ref: newId('a') }, '改好了')}>确定</button>
              </span>
            </Field>
            <Field label="年龄" hint="只用来算充值限额">
              <Select label="年龄" value={data.age ?? ''} options={[['', '不知道'], ...keys<AgeBand>(AGE_BANDS).map((k): [string, string] => [k, AGE_BANDS[k]])]} onChange={(age) => void change('/age', { id: who.id, age }, '改好了')} />
            </Field>
          </div>
          {data.orders.length ? (
            <table class="adm-match-stats">
              <thead><tr><th>充值</th><th>金币</th><th>时间</th><th /></tr></thead>
              <tbody>{data.orders.map((o) => <tr key={o.id}><td>{o.yuan} 元</td><td>{o.coins}</td><td>{fmtTime(o.createdAt)}</td><td>{o.state === 'refunded' ? '已退' : <button class="adm-btn adm-btn-sm" disabled={busy} onClick={() => void change('/refund', { order: o.id }, '金币收回了')}>收回</button>}</td></tr>)}</tbody>
            </table>
          ) : null}
          <table class="adm-match-stats">
            <thead><tr><th>时间</th><th>原因</th><th>变动</th><th>剩余</th></tr></thead>
            <tbody>{data.rows.map((r) => <tr key={r.id}><td>{fmtTime(r.at)}</td><td>{LEDGER_REASONS[r.reason]}{r.note ? `：${r.note}` : ''}</td><td>{r.delta > 0 ? '+' : ''}{r.delta} {UNIT[r.kind]}</td><td>{r.balance}</td></tr>)}</tbody>
          </table>
        </Card>
      ) : null}
      <Card title="全站最近 7 天">
        <table class="adm-match-stats">
          <thead><tr><th>原因</th><th>发出</th><th>收回</th><th>人数</th></tr></thead>
          <tbody>{flow.map((f) => <tr key={f.kind + f.reason}><td>{UNIT[f.kind]} · {LEDGER_REASONS[f.reason]}</td><td>{f.into || '—'}</td><td>{f.out ? -f.out : '—'}</td><td>{f.people}</td></tr>)}</tbody>
        </table>
      </Card>
    </>
  );
}
