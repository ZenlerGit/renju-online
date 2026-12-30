import { useEffect, useState } from 'preact/hooks';
import { COIN_KINDS, ECONOMY_LIMITS, ECONOMY_NAME_MAX, LOOKS, PAY_CLIENTS, packCoins, SHOP_MAX, TASK_KINDS, type CoinEntry, type CoinKind, type LookSlot, type PayClient, type ShopItem, type TaskKind } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { Look } from '../../economy/Look.tsx';
import { call, Card, Field, fmtTime, Num, Select, Switch, Toggle, type FormProps, type Notices } from './kit.tsx';

interface Report {
  flows: { kind: CoinKind; plus: number; minus: number; people: number }[];
  held: { coins: number; people: number };
  sold: Record<string, number>;
  orders: { id: string; nickname: string | null; yuan: number; coins: number; provider: string; createdAt: number; paidAt: number | null }[];
  pay: string | null;
}
const lim = (k: keyof typeof ECONOMY_LIMITS) => ({ lo: ECONOMY_LIMITS[k][0], hi: ECONOMY_LIMITS[k][1] });
const newId = (p: string) => `${p}-${Date.now().toString(36)}`;

function useReport(onOut: () => void): Report | null {
  const [r, setR] = useState<Report | null>(null);
  useEffect(() => void call<Report>('GET', '/api/manage/economy').then((x) => (x.status === 401 ? onOut() : x.ok && setR(x.data))), []);
  return r;
}

/** 金币怎么得 */
export function EconomyEarnForm({ c, set }: FormProps) {
  const e = c.economy;
  const game: [keyof typeof e.game, string, keyof typeof ECONOMY_LIMITS, string, string?][] = [
    ['human', '和人下完一局', 'coins', '金币', '输赢都给，掉线判负的不给'],
    ['win', '赢了再加', 'coins', '金币'],
    ['bot', '和机器人下完一局', 'coins', '金币'],
    ['dayMax', '对局每天最多', 'dayMax', '金币'],
    ['minMoves', '少于几手不给', 'minMoves', '手'],
    ['samePerDay', '同一对手每天最多几局有', 'samePerDay', '局', '防两个人互相刷'],
  ];
  const daily = Math.max(...e.sign) + e.game.dayMax + e.puzzle.dayMax + e.tasks.filter((t) => t.on).reduce((n, t) => n + t.coins, 0);
  return (
    <>
      <Card title="金币和商城" note={`一个人一天最多能拿 ${daily} 金币。`}>
        <div class="adm-form"><Switch label="打开" hint="关着时「我的」里没有入口，也不发金币" on={e.enabled} onChange={(v) => set((x) => (x.economy.enabled = v))} /></div>
      </Card>
      <Card title="签到" note="一轮里每次给多少，走完从头来；漏签不清零。">
        <div class="adm-form">
          {e.sign.map((n, i) => <Field key={i} label={`第 ${i + 1} 次`}><Num label={`第 ${i + 1} 次`} value={n} {...lim('coins')} onChange={(v) => set((x) => (x.economy.sign[i] = v))} /></Field>)}
        </div>
        <div class="adm-match-rules">
          {e.sign.length < 31 ? <button type="button" class="adm-btn" onClick={() => set((x) => x.economy.sign.push(10))}>+ 一次</button> : null}
          {e.sign.length > 1 ? <button type="button" class="adm-btn" onClick={() => set((x) => x.economy.sign.pop())}>去掉最后一次</button> : null}
        </div>
      </Card>
      <Card title="对局"><div class="adm-form">
        {game.map(([k, label, l, unit, hint]) => <Field key={k} label={label} hint={hint}><Num label={label} value={e.game[k]} {...lim(l)} unit={unit} onChange={(v) => set((x) => (x.economy.game[k] = v))} /></Field>)}
      </div></Card>
      <Card title="残局" note="VCF 和 VCT，每道题只给一次。"><div class="adm-form">
        <Field label="做对一道"><Num label="做对一道" value={e.puzzle.coins} {...lim('coins')} unit="金币" onChange={(v) => set((x) => (x.economy.puzzle.coins = v))} /></Field>
        <Field label="残局每天最多"><Num label="残局每天最多" value={e.puzzle.dayMax} {...lim('dayMax')} unit="金币" onChange={(v) => set((x) => (x.economy.puzzle.dayMax = v))} /></Field>
      </div></Card>
      <Card title="每日任务" note="做满自动发，每天一次。">
        {e.tasks.map((t, i) => (
          <div key={t.id} data-sort-row class="adm-eco-row">
            <DragHandle index={i} label={TASK_KINDS[t.kind]} onMove={(a, b) => set((x) => moveItem(x.economy.tasks, a, b))} />
            <Select<TaskKind> label="做什么" value={t.kind} options={Object.entries(TASK_KINDS) as [TaskKind, string][]} onChange={(v) => set((x) => (x.economy.tasks[i]!.kind = v))} />
            <Num label="几次" value={t.need} {...lim('need')} unit="次" onChange={(v) => set((x) => (x.economy.tasks[i]!.need = v))} />
            <Num label="给多少" value={t.coins} {...lim('coins')} unit="金币" onChange={(v) => set((x) => (x.economy.tasks[i]!.coins = v))} />
            <Toggle label="开着" on={t.on} onChange={(v) => set((x) => (x.economy.tasks[i]!.on = v))} />
            <button type="button" class="adm-btn" aria-label="删掉这个任务" onClick={() => set((x) => x.economy.tasks.splice(i, 1))}>×</button>
          </div>
        ))}
        {e.tasks.length < 20 ? <button type="button" class="adm-btn" onClick={() => set((x) => x.economy.tasks.push({ id: newId('t'), kind: 'game', need: 1, coins: 10, on: true }))}>+ 任务</button> : null}
      </Card>
    </>
  );
}

const NEW_LOOK: Record<LookSlot, string[]> = { board: ['#f1d29c', '#e6c08a', '#7a5428'], stones: ['#5a5650', '#141311', '#ffffff', '#dad5cb'], frame: ['#7fb069', '#2f6b3c'], emote: [''] };

/** 商品：名字、价格、颜色、上下架、顺序 */
export function EconomyItemsForm({ c, set, onOut }: FormProps & { onOut: () => void }) {
  const items = c.economy.items;
  const report = useReport(onOut);
  const emotes = c.packs.flatMap((p) => (p.type === 'emote' ? p.items.map((x) => [x.id, (x as { name: string }).name] as [string, string]) : []));
  const add = (slot: LookSlot) =>
    set((x) => {
      const colors = slot === 'emote' ? [emotes[0]![0]] : NEW_LOOK[slot];
      const look = Object.fromEntries(Object.keys(LOOKS[slot].fields).map((k, i) => [k, colors[i]!]));
      x.economy.items.push({ id: newId(slot), slot, name: `新${LOOKS[slot].name}`, price: 500, on: false, look } satisfies ShopItem);
    });
  const drop = (id: string) => set((x) => (x.economy.items = x.economy.items.filter((y) => y.id !== id)));
  return (
    <Card title="商品" note="下架后买过的人照样能用；卖出去过的不能删。表情先在「聊天与文案」传素材包，放进商城以后没买的人就用不了。">
      {items.map((it, i) => (
        <div key={it.id} data-sort-row class="adm-eco-row">
          <DragHandle index={i} label={it.name} onMove={(a, b) => set((x) => moveItem(x.economy.items, a, b))} />
          <Look item={it} size={48} />
          <span class="adm-hint">{LOOKS[it.slot].name}</span>
          <input class="adm-input adm-eco-name" aria-label="名字" maxLength={ECONOMY_NAME_MAX} value={it.name} onInput={(e) => { const v = e.currentTarget.value; set((x) => (x.economy.items[i]!.name = v)); }} />
          <Num label="价格" value={it.price} {...lim('price')} unit="金币" onChange={(v) => set((x) => (x.economy.items[i]!.price = v))} />
          {it.slot === 'emote' ? (
            <Select label="哪个表情" value={it.look.emote!} options={emotes.some(([k]) => k === it.look.emote) ? emotes : [[it.look.emote!, '素材包里没有了'], ...emotes]} onChange={(v) => set((x) => (x.economy.items[i]!.look.emote = v))} />
          ) : (
            Object.entries(LOOKS[it.slot].fields).map(([k, name]) => <input key={k} type="color" class="adm-eco-color" aria-label={name} title={name} value={it.look[k]} onInput={(e) => { const v = e.currentTarget.value; set((x) => (x.economy.items[i]!.look[k] = v)); }} />)
          )}
          <Toggle label={`${it.name}上架`} on={it.on} onChange={(v) => set((x) => (x.economy.items[i]!.on = v))} />
          {report && !report.sold[it.id] ? <button type="button" class="adm-btn" aria-label={`删掉${it.name}`} onClick={() => drop(it.id)}>×</button> : <span class="adm-hint">卖出 {report?.sold[it.id] ?? '…'}</span>}
        </div>
      ))}
      {items.length < SHOP_MAX ? (
        <div class="adm-match-rules">
          {(Object.keys(LOOKS) as LookSlot[]).filter((s) => s !== 'emote' || emotes.length).map((s) => <button key={s} type="button" class="adm-btn" onClick={() => add(s)}>+ {LOOKS[s].name}</button>)}
        </div>
      ) : null}
    </Card>
  );
}

/** 充值：哪端能充、兑换比例、档位、未成年人限额 */
export function EconomyRechargeForm({ c, set, onOut }: FormProps & { onOut: () => void }) {
  const r = c.economy.recharge;
  const m = c.economy.minor;
  const report = useReport(onOut);
  return (
    <>
      <Card title="充值入口" note={!report ? '' : report.pay === null ? '还没接支付，玩家看不到充值。' : report.pay === 'test' ? '现在是测试支付：点一下就到账，不花钱。' : `支付渠道：${report.pay}`}>
        <div class="adm-form">
          {(Object.keys(PAY_CLIENTS) as PayClient[]).map((k) => <Switch key={k} label={PAY_CLIENTS[k]} hint={k === 'minigame' ? '备案写的是无付费，不要打开' : undefined} on={r.clients[k]} onChange={(v) => set((x) => (x.economy.recharge.clients[k] = v))} />)}
          <Field label="1 元换"><Num label="1 元换" value={r.rate} {...lim('rate')} unit="金币" onChange={(v) => set((x) => (x.economy.recharge.rate = v))} /></Field>
        </div>
      </Card>
      <Card title="档位">
        {r.packs.map((p, i) => (
          <div key={p.id} data-sort-row class="adm-eco-row">
            <DragHandle index={i} label={`${p.yuan} 元`} onMove={(a, b) => set((x) => moveItem(x.economy.recharge.packs, a, b))} />
            <Num label="几元" value={p.yuan} {...lim('yuan')} unit="元" onChange={(v) => set((x) => (x.economy.recharge.packs[i]!.yuan = v))} />
            <Num label="多送" value={p.bonus} {...lim('dayMax')} unit="多送" onChange={(v) => set((x) => (x.economy.recharge.packs[i]!.bonus = v))} />
            <span class="adm-hint">到手 {packCoins(p, r.rate)}</span>
            <Toggle label={`${p.yuan} 元开着`} on={p.on} onChange={(v) => set((x) => (x.economy.recharge.packs[i]!.on = v))} />
            <button type="button" class="adm-btn" aria-label={`删掉 ${p.yuan} 元`} onClick={() => set((x) => x.economy.recharge.packs.splice(i, 1))}>×</button>
          </div>
        ))}
        {r.packs.length < 12 ? <button type="button" class="adm-btn" onClick={() => set((x) => x.economy.recharge.packs.push({ id: newId('p'), yuan: 10, bonus: 0, on: true }))}>+ 档位</button> : null}
      </Card>
      <Card title="未成年人限额" note="还没接实名认证：打开后谁都不能充值，接好实名再开。">
        <div class="adm-form"><Switch label="打开限额" on={m.on} onChange={(v) => set((x) => (x.economy.minor.on = v))} /></div>
        {m.tiers.map((t, i) => (
          <div key={i} class="adm-eco-row">
            <span>未满 {t.under} 岁</span>
            <Num label={`未满 ${t.under} 岁单次`} value={t.single} {...lim('limitYuan')} unit="元一次" onChange={(v) => set((x) => (x.economy.minor.tiers[i]!.single = v))} />
            <Num label={`未满 ${t.under} 岁每月`} value={t.month} {...lim('limitYuan')} unit="元一个月" onChange={(v) => set((x) => (x.economy.minor.tiers[i]!.month = v))} />
          </div>
        ))}
      </Card>
    </>
  );
}

/** 账本：近 30 天进出、找人看明细、手动加减、充值订单 */
export function EconomyLedger({ onOk, onError, onOut }: Notices) {
  const report = useReport(onOut);
  const [q, setQ] = useState('');
  const [players, setPlayers] = useState<{ id: string; nickname: string; coins: number }[] | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [entries, setEntries] = useState<CoinEntry[]>([]);
  const [coins, setCoins] = useState('');
  const [note, setNote] = useState('');
  /** 这次加减的编号：没收到回信再点一次不会加两遍 */
  const [key, setKey] = useState(() => newId('a'));
  const find = async () => {
    const r = await call<{ players: { id: string; nickname: string; coins: number }[] }>('GET', `/api/manage/economy/find?q=${encodeURIComponent(q.trim())}`);
    if (r.ok) setPlayers(r.data.players);
  };
  const open = async (id: string) => {
    setWho(id);
    const r = await call<{ entries: CoinEntry[] }>('GET', `/api/manage/economy/log?user=${encodeURIComponent(id)}`);
    if (r.ok) setEntries(r.data.entries);
  };
  const adjust = async () => {
    const r = await call<{ coins: number }>('POST', '/api/manage/economy/adjust', { user: who, coins: Number(coins), note, key });
    if (!r.ok) return onError(r.data.error ?? '没成功');
    onOk(`好了，现在 ${r.data.coins} 金币`);
    setKey(newId('a'));
    setCoins('');
    setNote('');
    await Promise.all([open(who!), find()]);
  };
  return (
    <>
      <Card title="近 30 天" note={report ? `现在 ${report.held.people} 人手里一共 ${report.held.coins} 金币。` : ''}>
        <table class="adm-match-stats">
          <thead><tr><th>来源</th><th>发出</th><th>收回</th><th>人数</th></tr></thead>
          <tbody>{report?.flows.map((f) => <tr key={f.kind}><td>{COIN_KINDS[f.kind]}</td><td>{f.plus}</td><td>{-f.minus}</td><td>{f.people}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="玩家">
        <form class="adm-eco-row" onSubmit={(e) => (e.preventDefault(), void find())}>
          <input class="adm-input" placeholder="名字或编号" aria-label="名字或编号" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
          <button type="submit" class="adm-btn" disabled={!q.trim()}>找</button>
        </form>
        {players && !players.length ? <p class="adm-note">没有这个人</p> : null}
        {players?.map((p) => <div key={p.id} class="adm-eco-row"><span>{p.nickname || '没起名'}</span><span class="adm-hint">{p.id.slice(0, 8)}</span><b>{p.coins}</b><button type="button" class="adm-btn" onClick={() => void open(p.id)}>{who === p.id ? '刷新' : '看明细'}</button></div>)}
        {who ? (
          <>
            <form class="adm-eco-row" onSubmit={(e) => (e.preventDefault(), void adjust())}>
              <input class="adm-input" type="number" placeholder="加几个，扣写负数" aria-label="加减几个金币" value={coins} onInput={(e) => setCoins(e.currentTarget.value)} />
              <input class="adm-input" placeholder="为什么（玩家看得到）" aria-label="为什么" maxLength={40} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
              <button type="submit" class="adm-btn" disabled={!Number(coins) || !note.trim()}>记一笔</button>
            </form>
            <table class="adm-match-stats">
              <thead><tr><th>时间</th><th>来源</th><th>变动</th><th>剩</th><th>说明</th></tr></thead>
              <tbody>{entries.map((e) => <tr key={e.id}><td>{fmtTime(e.at)}</td><td>{COIN_KINDS[e.kind]}</td><td>{e.delta > 0 ? '+' : ''}{e.delta}</td><td>{e.balance}</td><td>{e.note}</td></tr>)}</tbody>
            </table>
          </>
        ) : null}
      </Card>
      <Card title="充值订单" note="最近 50 单。">
        <table class="adm-match-stats">
          <thead><tr><th>时间</th><th>玩家</th><th>金额</th><th>金币</th><th>状态</th></tr></thead>
          <tbody>{report?.orders.map((o) => <tr key={o.id}><td>{fmtTime(o.createdAt)}</td><td>{o.nickname || '没起名'}</td><td>{o.yuan} 元{o.provider === 'test' ? '（测试）' : ''}</td><td>{o.coins}</td><td>{o.paidAt ? '到账' : '没付'}</td></tr>)}</tbody>
        </table>
      </Card>
    </>
  );
}
