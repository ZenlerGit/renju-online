import { useEffect, useState } from 'preact/hooks';
import {
  CURRENCIES,
  ITEM_KINDS,
  PLATFORMS,
  TX_KINDS,
  yuan,
  type Currency,
  type EconomyConfig,
  type ItemKind,
  type LedgerRow,
  type OrderRow,
  type PassView,
  type Platform,
  type Reward,
  type TxKind,
} from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { call, Card, Field, fmtTime, Num, Select, Switch, Toggle, type Notices } from './kit.tsx';

/** 后台「商城与货币」：配置自己存（不跟右上角保存走），玩家和流水只读加手动加减 */
export function EconomyForm({ tab, onOk, onError, onOut }: Notices & { tab: string }) {
  if (tab === 'users') return <UsersCard onOk={onOk} onError={onError} onOut={onOut} />;
  return <ConfigForm tab={tab} onOk={onOk} onError={onError} onOut={onOut} />;
}

const DAY = 86_400_000;
const dateIn = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
const dateOut = (s: string) => Date.parse(`${s}T00:00:00+08:00`);

function ConfigForm({ tab, onOk, onError, onOut }: Notices & { tab: string }) {
  const [saved, setSaved] = useState<EconomyConfig | null>(null);
  const [c, setC] = useState<EconomyConfig | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void call<EconomyConfig>('GET', '/api/manage/economy').then((r) => {
      if (r.status === 401) return onOut();
      if (!r.ok) return onError(r.data.error ?? '读不到');
      setSaved(r.data);
      setC(structuredClone(r.data));
    });
  }, []);
  if (!c || !saved) return <p class="adm-hint">正在读取…</p>;
  const set = (fn: (x: EconomyConfig) => void) => {
    const x = structuredClone(c);
    fn(x);
    setC(x);
  };
  const dirty = JSON.stringify(c) !== JSON.stringify(saved);
  const save = async () => {
    setBusy(true);
    const r = await call<EconomyConfig>('PUT', '/api/manage/economy', c);
    setBusy(false);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '没存上');
    setSaved(r.data);
    setC(structuredClone(r.data));
    onOk('已保存，立即生效');
  };
  const itemOpts: [string, string][] = [['', '无'], ...c.items.map((x): [string, string] => [x.id, x.name])];
  return (
    <div class="adm-stack">
      <div class="adm-inline" style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--adm-bg, #fff)', padding: '6px 0' }}>
        <button class="adm-btn adm-btn-primary" disabled={busy || !dirty} onClick={() => void save()}>{busy ? '正在存…' : dirty ? '保存商城设置' : '没有改动'}</button>
        {dirty ? <button class="adm-btn" onClick={() => setC(structuredClone(saved))}>撤销改动</button> : null}
        <span class="adm-hint">这一页的设置单独保存</span>
      </div>

      {tab === 'money' ? (
        <>
          <Card title="开关" note="总开关关着时，玩家看不到商城、通行证，对局也不给积分和经验。">
            <div class="adm-form">
              <Switch label="商城总开关" on={c.on} onChange={(v) => set((x) => (x.on = v))} />
              <Switch label="通行证" on={c.passOn} onChange={(v) => set((x) => (x.passOn = v))} />
              <Switch label="假支付" hint="点充值直接到账，测试用；接真支付后关掉" on={c.fakePay} onChange={(v) => set((x) => (x.fakePay = v))} />
            </div>
          </Card>
          <Card title="哪些端能充值" note="关掉的端看不到充值和进阶通行证，积分照常拿、照常花。微信小游戏备案写的是无付费，先关着。">
            <div class="adm-form">
              {(Object.keys(PLATFORMS) as Platform[]).map((k) => (
                <Switch label={PLATFORMS[k]} on={c.pay[k]} onChange={(v) => set((x) => (x.pay[k] = v))} />
              ))}
            </div>
          </Card>
          <Card title="兑换" note="钻石能换积分，积分换不回钻石。填 0 就不开放兑换。">
            <div class="adm-form">
              <Field label="1 钻石换几积分">
                <Num label="1 钻石换几积分" value={c.pointsPerDiamond} lo={0} hi={10000} onChange={(v) => set((x) => (x.pointsPerDiamond = v))} />
              </Field>
            </div>
          </Card>
          <Card title="对局给多少积分" note="每个真人按输赢给；和机器人下（有机器人在场）打折；太短的不给。">
            <div class="adm-form">
              <Field label="赢"><Num label="赢" value={c.earn.win} lo={0} hi={10000} onChange={(v) => set((x) => (x.earn.win = v))} /></Field>
              <Field label="输"><Num label="输" value={c.earn.loss} lo={0} hi={10000} onChange={(v) => set((x) => (x.earn.loss = v))} /></Field>
              <Field label="和"><Num label="和" value={c.earn.draw} lo={0} hi={10000} onChange={(v) => set((x) => (x.earn.draw = v))} /></Field>
              <Field label="机器人局打几折" hint="0.5 就是一半"><Num label="机器人局" value={c.earn.botRate} lo={0} hi={1} step={0.05} onChange={(v) => set((x) => (x.earn.botRate = v))} /></Field>
              <Field label="少于几手不给"><Num label="最少手数" value={c.earn.minMoves} lo={0} hi={225} unit="手" onChange={(v) => set((x) => (x.earn.minMoves = v))} /></Field>
              <Field label="每天最多"><Num label="每天最多" value={c.earn.dailyCap} lo={0} hi={1000000} unit="积分" onChange={(v) => set((x) => (x.earn.dailyCap = v))} /></Field>
            </div>
          </Card>
          <Card title="防沉迷（预留）" note="打开后，没实名的账号不能充值；实名接好前别开。限额按国新出发〔2019〕34号：未满 8 岁不能充，8～16 岁单次 50 元、每月 200 元，16～18 岁单次 100 元、每月 400 元。">
            <div class="adm-form">
              <Switch label="未成年人充值限额" on={c.minor.on} onChange={(v) => set((x) => (x.minor.on = v))} />
              <Field label="8～16 岁单次"><Num label="单次" value={c.minor.under16.once / 100} lo={0} hi={10000} unit="元" onChange={(v) => set((x) => (x.minor.under16.once = v * 100))} /></Field>
              <Field label="8～16 岁每月"><Num label="每月" value={c.minor.under16.month / 100} lo={0} hi={100000} unit="元" onChange={(v) => set((x) => (x.minor.under16.month = v * 100))} /></Field>
              <Field label="16～18 岁单次"><Num label="单次" value={c.minor.under18.once / 100} lo={0} hi={10000} unit="元" onChange={(v) => set((x) => (x.minor.under18.once = v * 100))} /></Field>
              <Field label="16～18 岁每月"><Num label="每月" value={c.minor.under18.month / 100} lo={0} hi={100000} unit="元" onChange={(v) => set((x) => (x.minor.under18.month = v * 100))} /></Field>
            </div>
          </Card>
        </>
      ) : null}

      {tab === 'packs' ? (
        <Card title="充值档位" note="拖 ≡ 排顺序。首充加送：每个账号第一次买这一档多给的钻石。" right={<button class="adm-btn adm-btn-sm" onClick={() => set((x) => x.packs.push({ id: `p${Date.now().toString(36).slice(-5)}`, priceFen: 600, diamonds: 60, firstBonus: 0, on: true }))}>加一档</button>}>
          <table class="adm-table">
            <thead><tr><th /><th>价格（元）</th><th>钻石</th><th>首充加送</th><th>上架</th><th /></tr></thead>
            <tbody>
              {c.packs.map((p, i) => (
                <tr key={p.id} data-sort-row>
                  <td><DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.packs, a, b))} label={yuan(p.priceFen)} /></td>
                  <td><Num label="价格" value={p.priceFen / 100} lo={0.01} hi={10000} step={0.01} onChange={(v) => set((x) => (x.packs[i]!.priceFen = Math.round(v * 100)))} /></td>
                  <td><Num label="钻石" value={p.diamonds} lo={1} hi={1000000} onChange={(v) => set((x) => (x.packs[i]!.diamonds = v))} /></td>
                  <td><Num label="首充加送" value={p.firstBonus} lo={0} hi={1000000} onChange={(v) => set((x) => (x.packs[i]!.firstBonus = v))} /></td>
                  <td><Toggle label="上架" on={p.on} onChange={(v) => set((x) => (x.packs[i]!.on = v))} /></td>
                  <td><button class="adm-btn adm-btn-sm" onClick={() => set((x) => x.packs.splice(i, 1))}>删</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      {tab === 'items' ? (
        <Card title="商品" note="拖 ≡ 排顺序。「只在通行证」的不在商店卖，只能领。每人上限 0 是不限（比如提示卡）。删掉的商品，玩家已经有的还在背包里。" right={<button class="adm-btn adm-btn-sm" onClick={() => set((x) => x.items.push({ id: `i${Date.now().toString(36).slice(-6)}`, name: '新商品', kind: 'other', currency: 'points', price: 100, limit: 1, on: true, passOnly: false }))}>加一件</button>}>
          <table class="adm-table">
            <thead><tr><th /><th>名字</th><th>种类</th><th>用什么买</th><th>价格</th><th>每人上限</th><th>只在通行证</th><th>上架</th><th /></tr></thead>
            <tbody>
              {c.items.map((it, i) => (
                <tr key={it.id} data-sort-row>
                  <td><DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.items, a, b))} label={it.name} /></td>
                  <td><input class="adm-input" maxLength={20} value={it.name} onInput={(e) => set((x) => (x.items[i]!.name = (e.target as HTMLInputElement).value))} /></td>
                  <td><Select<ItemKind> label="种类" value={it.kind} options={(Object.keys(ITEM_KINDS) as ItemKind[]).map((k) => [k, ITEM_KINDS[k]])} onChange={(v) => set((x) => (x.items[i]!.kind = v))} /></td>
                  <td><Select<Currency> label="用什么买" value={it.currency} options={(Object.keys(CURRENCIES) as Currency[]).map((k) => [k, CURRENCIES[k]])} onChange={(v) => set((x) => (x.items[i]!.currency = v))} /></td>
                  <td><Num label="价格" value={it.price} lo={0} hi={1000000} onChange={(v) => set((x) => (x.items[i]!.price = v))} /></td>
                  <td><Num label="每人上限" value={it.limit} lo={0} hi={999} onChange={(v) => set((x) => (x.items[i]!.limit = v))} /></td>
                  <td><Toggle label="只在通行证" on={it.passOnly} onChange={(v) => set((x) => (x.items[i]!.passOnly = v))} /></td>
                  <td><Toggle label="上架" on={it.on} onChange={(v) => set((x) => (x.items[i]!.on = v))} /></td>
                  <td><button class="adm-btn adm-btn-sm" onClick={() => set((x) => x.items.splice(i, 1))}>删</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      {tab === 'pass' ? (
        <>
          <Card title="赛季" note="换赛季：改编号（玩家经验从 0 开始），再改名字和日期。进阶价格用钻石。">
            <div class="adm-form">
              <Field label="编号" hint="小写字母数字，比如 s2"><input class="adm-input" maxLength={32} value={c.season.id} onInput={(e) => set((x) => (x.season.id = (e.target as HTMLInputElement).value.trim()))} /></Field>
              <Field label="名字"><input class="adm-input" maxLength={20} value={c.season.name} onInput={(e) => set((x) => (x.season.name = (e.target as HTMLInputElement).value))} /></Field>
              <Field label="开始（北京时间）"><input class="adm-input" type="date" value={dateIn(c.season.startAt)} onInput={(e) => set((x) => (x.season.startAt = dateOut((e.target as HTMLInputElement).value)))} /></Field>
              <Field label="结束（这天 0 点）" hint={`共 ${Math.round((c.season.endAt - c.season.startAt) / DAY)} 天`}><input class="adm-input" type="date" value={dateIn(c.season.endAt)} onInput={(e) => set((x) => (x.season.endAt = dateOut((e.target as HTMLInputElement).value)))} /></Field>
              <Field label="每级经验"><Num label="每级经验" value={c.season.xpPerLevel} lo={1} hi={100000} onChange={(v) => set((x) => (x.season.xpPerLevel = v))} /></Field>
              <Field label="进阶价格"><Num label="进阶价格" value={c.season.priceDiamonds} lo={0} hi={1000000} unit="钻石" onChange={(v) => set((x) => (x.season.priceDiamonds = v))} /></Field>
            </div>
          </Card>
          <Card title="经验怎么涨" note={`每盘给「下一盘」，赢了再加「赢」，每天第一盘赢再加「首胜」；机器人局按上面的折扣。满级要 ${c.season.levels.length * c.season.xpPerLevel} 经验，按每天上限要 ${Math.ceil((c.season.levels.length * c.season.xpPerLevel) / Math.max(1, c.xp.dailyCap))} 天。`}>
            <div class="adm-form">
              <Field label="下一盘"><Num label="下一盘" value={c.xp.game} lo={0} hi={10000} onChange={(v) => set((x) => (x.xp.game = v))} /></Field>
              <Field label="赢"><Num label="赢" value={c.xp.win} lo={0} hi={10000} onChange={(v) => set((x) => (x.xp.win = v))} /></Field>
              <Field label="每天首胜"><Num label="首胜" value={c.xp.firstWin} lo={0} hi={10000} onChange={(v) => set((x) => (x.xp.firstWin = v))} /></Field>
              <Field label="每天最多"><Num label="每天最多" value={c.xp.dailyCap} lo={0} hi={1000000} onChange={(v) => set((x) => (x.xp.dailyCap = v))} /></Field>
            </div>
          </Card>
          <Card title="每级奖励" note="左边免费，右边进阶。一格可以同时给钻石、积分和一件东西。" right={<span class="adm-inline"><button class="adm-btn adm-btn-sm" onClick={() => set((x) => x.season.levels.push({ free: null, paid: null }))}>加一级</button><button class="adm-btn adm-btn-sm" disabled={c.season.levels.length <= 1} onClick={() => set((x) => x.season.levels.pop())}>删最后一级</button></span>}>
            <table class="adm-table">
              <thead><tr><th>级</th><th>免费</th><th>进阶</th></tr></thead>
              <tbody>
                {c.season.levels.map((lv, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td><RewardEdit r={lv.free} items={itemOpts} onChange={(r) => set((x) => (x.season.levels[i]!.free = r))} /></td>
                    <td><RewardEdit r={lv.paid} items={itemOpts} onChange={(r) => set((x) => (x.season.levels[i]!.paid = r))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      ) : null}
    </div>
  );
}

function RewardEdit({ r, items, onChange }: { r: Reward | null; items: [string, string][]; onChange: (r: Reward | null) => void }) {
  const v = r ?? {};
  const put = (k: keyof Reward, val: number | string) => {
    const next: Reward = { ...v, [k]: val };
    if (!next.diamonds) delete next.diamonds;
    if (!next.points) delete next.points;
    if (!next.item) delete next.item;
    onChange(Object.keys(next).length ? next : null);
  };
  return (
    <span class="adm-inline" style={{ flexWrap: 'wrap', gap: 6 }}>
      <span title="钻石">💎<Num label="钻石" value={v.diamonds ?? 0} lo={0} hi={1000000} onChange={(n) => put('diamonds', n)} /></span>
      <span title="积分">⭐<Num label="积分" value={v.points ?? 0} lo={0} hi={1000000} onChange={(n) => put('points', n)} /></span>
      <Select<string> label="东西" value={v.item ?? ''} options={items} onChange={(id) => put('item', id)} />
    </span>
  );
}

interface UserInfo {
  userId: string;
  nickname: string | null;
  wallet: { diamond: number; points: number };
  items: { id: string; n: number }[];
  pass: PassView | null;
  history: LedgerRow[];
  orders: OrderRow[];
}

const req = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function UsersCard({ onOk, onError, onOut }: Notices) {
  const [q, setQ] = useState('');
  const [u, setU] = useState<UserInfo | null>(null);
  const [d, setD] = useState(0);
  const [p, setP] = useState(0);
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<TxKind | ''>('');
  const [rows, setRows] = useState<(LedgerRow & { userId: string | null })[]>([]);
  const [verify, setVerify] = useState<{ bad: unknown[]; totals: Record<string, number>; accounts: number; txs: number; system: { account: string; balance: number }[] } | null>(null);
  const check = <T,>(r: { ok: boolean; status: number; data: T & { error?: string } }): T | null => {
    if (r.status === 401) return onOut(), null;
    if (!r.ok) return onError(r.data.error ?? '没成功'), null;
    return r.data;
  };
  const find = async (id = q) => {
    const got = check(await call<UserInfo>('GET', `/api/manage/economy/user?q=${encodeURIComponent(id.trim())}`));
    if (got) setU(got);
  };
  const loadLedger = async (k = kind) => {
    const got = check(await call<{ rows: (LedgerRow & { userId: string | null })[] }>('GET', `/api/manage/economy/ledger${k ? `?kind=${k}` : ''}`));
    if (got) setRows(got.rows);
  };
  useEffect(() => void loadLedger(), []);
  const grant = async () => {
    if (!u) return;
    const got = check(await call('POST', '/api/manage/economy/grant', { userId: u.userId, diamond: d, points: p, note, req: req() }));
    if (!got) return;
    onOk('已记账');
    setD(0);
    setP(0);
    void find(u.userId);
    void loadLedger();
  };
  const refund = async (id: string) => {
    if (!confirm('退这张单？钻石会从玩家账上扣回')) return;
    if (check(await call('POST', '/api/manage/economy/refund', { orderId: id }))) {
      onOk('已退款');
      if (u) void find(u.userId);
    }
  };
  return (
    <div class="adm-stack">
      <Card title="查玩家、手动加减" note="填玩家 id 或昵称（昵称要唯一）。加减都记在账本里，写上原因；扣到负数不行。">
        <form class="adm-inline" onSubmit={(e) => (e.preventDefault(), void find())}>
          <input class="adm-input" placeholder="玩家 id 或昵称" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
          <button class="adm-btn adm-btn-primary" disabled={!q.trim()}>查</button>
        </form>
        {u ? (
          <div class="adm-stack" style={{ marginTop: 12 }}>
            <b>{u.nickname ?? '（没有昵称）'} <span class="adm-hint">{u.userId}</span></b>
            <span>💎 {u.wallet.diamond}　⭐ {u.wallet.points}{u.pass ? `　通行证 ${u.pass.level} 级（${u.pass.xp} 经验${u.pass.paid ? '，已进阶' : ''}）` : ''}</span>
            {u.items.length ? <span class="adm-hint">背包：{u.items.map((x) => `${x.id}×${x.n}`).join('、')}</span> : null}
            <div class="adm-form">
              <Field label="钻石（负数是扣）"><Num label="钻石" value={d} lo={-1000000} hi={1000000} onChange={setD} /></Field>
              <Field label="积分（负数是扣）"><Num label="积分" value={p} lo={-10000000} hi={10000000} onChange={setP} /></Field>
              <Field label="原因" wide><input class="adm-input" maxLength={60} placeholder="比如 活动奖励、补偿" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} /></Field>
            </div>
            <div><button class="adm-btn adm-btn-primary" disabled={!d && !p} onClick={() => void grant()}>记账</button></div>
            {u.orders.length ? (
              <table class="adm-table">
                <thead><tr><th>时间</th><th>档位</th><th>钻石</th><th>状态</th><th>端</th><th /></tr></thead>
                <tbody>
                  {u.orders.map((o) => (
                    <tr key={o.id}>
                      <td>{fmtTime(o.at)}</td><td>{yuan(o.priceFen)}</td><td>{o.diamonds}</td>
                      <td>{{ created: '没付', paid: '已付', failed: '失败', refunded: '已退' }[o.status]}{o.provider === 'fake' ? '（假支付）' : ''}</td>
                      <td>{PLATFORMS[o.platform]}</td>
                      <td>{o.status === 'paid' ? <button class="adm-btn adm-btn-sm" onClick={() => void refund(o.id)}>退款</button> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <Ledger rows={u.history} />
          </div>
        ) : null}
      </Card>
      <Card title="全部流水" right={<Select<TxKind | ''> label="种类" value={kind} options={[['', '全部'], ...(Object.keys(TX_KINDS) as TxKind[]).map((k): [TxKind, string] => [k, TX_KINDS[k]])]} onChange={(k) => (setKind(k), void loadLedger(k))} />}>
        <Ledger rows={rows} onUser={(id) => (setQ(id), void find(id))} />
      </Card>
      <Card title="对账" note="每个账户的余额和流水加起来对得上，每种币全账本加起来是 0，才算没问题。系统账户是负的：负多少就是发出去多少。" right={<button class="adm-btn adm-btn-sm" onClick={async () => setVerify(check(await call('GET', '/api/manage/economy/verify')))}>对一下</button>}>
        {verify ? (
          <div class="adm-stack">
            <b style={{ color: verify.bad.length ? 'var(--adm-danger, #b00)' : 'var(--ok, #1a6440)' }}>{verify.bad.length ? `${verify.bad.length} 个账户对不上` : '对得上'}</b>
            <span class="adm-hint">{verify.accounts} 个账户、{verify.txs} 笔；合计 钻石 {verify.totals.diamond ?? 0}、积分 {verify.totals.points ?? 0}</span>
            <table class="adm-table"><tbody>{verify.system.map((s) => <tr key={s.account}><td>{s.account}</td><td>{s.balance}</td></tr>)}</tbody></table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function Ledger({ rows, onUser }: { rows: (LedgerRow & { userId?: string | null })[]; onUser?: (id: string) => void }) {
  if (!rows.length) return <p class="adm-hint">没有记录</p>;
  return (
    <table class="adm-table">
      <thead><tr><th>#</th><th>时间</th>{onUser ? <th>玩家</th> : null}<th>种类</th><th>说明</th><th>钻石</th><th>积分</th><th>谁</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>{r.id}</td><td>{fmtTime(r.at)}</td>
            {onUser ? <td>{r.userId ? <button class="adm-btn adm-btn-sm" onClick={() => onUser(r.userId!)}>{r.userId.slice(0, 8)}</button> : null}</td> : null}
            <td>{TX_KINDS[r.kind]}</td><td>{r.note}</td>
            <td>{r.diamond || ''}</td><td>{r.points || ''}</td><td>{r.by ?? ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
