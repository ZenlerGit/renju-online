import { useEffect, useState } from 'preact/hooks';
import { CURRENCIES, ITEM_KINDS, TX_KINDS, yuan, type Currency, type EconomyView, type LedgerRow, type PassLevel, type Reward, type ShopItem } from '@renju/core';
import { useTip } from '../custom/Tip.tsx';
import { go, up, useSearch } from '../nav.ts';
import { econ, useEconomy } from './api.ts';
import './shop.css';

type Tab = 'shop' | 'pass' | 'pay';
const TABS: { id: Tab; name: string }[] = [
  { id: 'shop', name: '商店' },
  { id: 'pass', name: '通行证' },
  { id: 'pay', name: '钻石' },
];

export const ICON: Record<Currency, string> = { diamond: '💎', points: '⭐' };
const KIND_ICON: Record<string, string> = { avatarFrame: '🖼️', boardSkin: '🟫', stoneSkin: '⚫', emote: '😀', title: '🏷️', hint: '💡', other: '🎁' };

/** /shop：商店、通行证、钻石三栏（?t=）；/shop/ledger：流水 */
export function ShopPages() {
  const path = location.pathname.replace(/\/+$/, '');
  return path === '/shop/ledger' ? <LedgerPage /> : <ShopPage />;
}

function Head({ title, onBack, right }: { title: string; onBack: () => void; right?: preact.ComponentChildren }) {
  return (
    <header class="sh-head">
      <button class="sh-back" aria-label="返回" onClick={onBack}>‹</button>
      <b class="grow">{title}</b>
      {right}
    </header>
  );
}

function Wallet({ v, onPay }: { v: EconomyView; onPay?: () => void }) {
  return (
    <div class="sh-wallet">
      <span class="sh-coin"><i>{ICON.diamond}</i><b class="num">{v.wallet.diamond}</b>{v.canPay && onPay ? <button class="sh-plus" aria-label="充值" onClick={onPay}>+</button> : null}</span>
      <span class="sh-coin"><i>{ICON.points}</i><b class="num">{v.wallet.points}</b></span>
    </div>
  );
}

function ShopPage() {
  const [v, setV] = useEconomy();
  const want = new URLSearchParams(useSearch()).get('t') as Tab | null;
  const [tip, setTip] = useTip();
  if (!v) return <div class="sh-page" />;
  if (!v.on)
    return (
      <div class="sh-page">
        <Head title="商城" onBack={() => up('/me')} />
        <div class="sh-empty">商城还没开</div>
      </div>
    );
  const tabs = TABS.filter((t) => (t.id === 'pass' ? !!v.pass : t.id === 'pay' ? v.canPay || v.pointsPerDiamond > 0 : true));
  const tab = tabs.find((t) => t.id === want)?.id ?? 'shop';
  const pick = (t: Tab) => go(t === 'shop' ? '/shop' : `/shop?t=${t}`, true);
  /** 做一件事：成功换成新余额，失败在屏幕正中说为什么 */
  const act = async (fn: () => Promise<EconomyView>, done: string) => {
    try {
      setV(await fn());
      setTip({ title: done });
    } catch (e) {
      setTip({ title: (e as Error).message });
    }
  };
  return (
    <div class="sh-page">
      <Head title="商城" onBack={() => up('/me')} right={<button class="sh-link" onClick={() => go('/shop/ledger')}>明细</button>} />
      <Wallet v={v} onPay={() => pick('pay')} />
      <nav class="sh-tabs" role="tablist">
        {tabs.map((t) => (
          <button role="tab" aria-selected={t.id === tab} class={t.id === tab ? 'on' : ''} onClick={() => pick(t.id)}>{t.name}</button>
        ))}
      </nav>
      {tab === 'shop' ? <ShopTab v={v} onBuy={(it) => void act(() => econ.buy(it.id), `买到了：${it.name}`)} /> : null}
      {tab === 'pass' && v.pass ? <PassTab v={v} act={act} setV={setV} setTip={setTip} /> : null}
      {tab === 'pay' ? <PayTab v={v} act={act} /> : null}
      {tip}
    </div>
  );
}

function Price({ c, n }: { c: Currency; n: number }) {
  return <span class="sh-price"><i>{ICON[c]}</i>{n}</span>;
}

function ShopTab({ v, onBuy }: { v: EconomyView; onBuy: (it: ShopItem) => void }) {
  const items = v.items.filter((x) => !x.passOnly);
  const groups: Currency[] = ['points', 'diamond'];
  return (
    <div class="stack" style={{ gap: '14px' }}>
      {groups.map((c) => {
        const list = items.filter((x) => x.currency === c);
        if (!list.length) return null;
        return (
          <section class="stack" style={{ gap: '8px' }}>
            <span class="tiny muted sh-label">{CURRENCIES[c]}买</span>
            <div class="sh-grid">
              {list.map((it) => {
                const full = it.limit > 0 && it.owned >= it.limit;
                const short = (c === 'diamond' ? v.wallet.diamond : v.wallet.points) < it.price;
                return (
                  <div class="sh-item card">
                    <span class="sh-item-icon" aria-hidden="true">{KIND_ICON[it.kind]}</span>
                    <b class="sh-item-name">{it.name}</b>
                    <span class="tiny muted">{ITEM_KINDS[it.kind]}{it.limit === 0 && it.owned ? ` · 有 ${it.owned}` : ''}</span>
                    {full ? (
                      <span class="sh-owned">已拥有</span>
                    ) : (
                      <button class={`btn btn-sm ${short ? '' : 'btn-accent'}`} disabled={short} onClick={() => onBuy(it)}>
                        <Price c={c} n={it.price} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function RewardText({ r, items }: { r: Reward; items: EconomyView['items'] }) {
  const parts: preact.ComponentChildren[] = [];
  if (r.item) {
    const it = items.find((x) => x.id === r.item);
    parts.push(<span>{it ? KIND_ICON[it.kind] : '🎁'} {it?.name ?? r.item}</span>);
  }
  if (r.diamonds) parts.push(<Price c="diamond" n={r.diamonds} />);
  if (r.points) parts.push(<Price c="points" n={r.points} />);
  return <>{parts}</>;
}

const daysLeft = (end: number) => Math.max(0, Math.ceil((end - Date.now()) / 86_400_000));

function PassTab({ v, act, setV, setTip }: { v: EconomyView; act: (fn: () => Promise<EconomyView>, done: string) => Promise<void>; setV: (v: EconomyView) => void; setTip: (t: { title: string; text?: string } | null) => void }) {
  const p = v.pass!;
  const s = p.season;
  const into = p.level >= s.levels.length ? s.xpPerLevel : p.xp % s.xpPerLevel;
  const claim = async (slot: string) => {
    try {
      const got = await econ.claim(slot);
      setV(got.view);
      setTip({ title: '领到了' });
    } catch (e) {
      setTip({ title: (e as Error).message });
    }
  };
  const ready = s.levels.flatMap((lv, i) =>
    (['f', 'p'] as const).filter((line) => (line === 'f' ? lv.free : lv.paid) && p.level > i && (line === 'f' || p.paid) && !p.claimed.includes(`${line}${i + 1}` as never)).map((line) => `${line}${i + 1}`),
  );
  const claimAll = async () => {
    let last: EconomyView | null = null;
    try {
      for (const slot of ready) last = (await econ.claim(slot)).view;
      setTip({ title: `领到 ${ready.length} 份` });
    } catch (e) {
      setTip({ title: (e as Error).message });
    }
    if (last) setV(last);
  };
  const cell = (lv: PassLevel, n: number, line: 'f' | 'p') => {
    const r = line === 'f' ? lv.free : lv.paid;
    if (!r) return <div class="sh-pcell empty" />;
    const slot = `${line}${n}`;
    const got = p.claimed.includes(slot as never);
    const ready = p.level >= n && (line === 'f' || p.paid);
    return (
      <div class={`sh-pcell${got ? ' got' : ready ? ' ready' : ''}${line === 'p' ? ' paid' : ''}`}>
        <span class="sh-pcell-r"><RewardText r={r} items={v.items} /></span>
        {got ? <span class="sh-check" aria-label="领过了">✓</span> : ready ? <button class="btn btn-sm btn-ok" onClick={() => void claim(slot)}>领</button> : line === 'p' && !p.paid ? <span class="sh-lock" aria-label="要买进阶">🔒</span> : null}
      </div>
    );
  };
  return (
    <div class="stack" style={{ gap: '12px' }}>
      <div class="card sh-pass-head">
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <b>{s.name}</b>
          <span class="tiny muted">还有 {daysLeft(s.endAt)} 天</span>
        </div>
        <div class="sh-level">
          <span class="sh-level-n num">{p.level}</span>
          <div class="grow stack" style={{ gap: '4px' }}>
            <div class="sh-bar"><i style={{ width: `${(into / s.xpPerLevel) * 100}%` }} /></div>
            <span class="tiny muted num">{p.level >= s.levels.length ? '满级' : `${into} / ${s.xpPerLevel}`} · 今天 +{p.todayXp}</span>
          </div>
        </div>
        <span class="tiny muted">下一盘棋就涨经验，赢了更多</span>
        {ready.length > 1 ? <button class="btn btn-ok btn-block" onClick={() => void claimAll()}>一键领取（{ready.length}）</button> : null}
        {!p.paid && v.canPay ? (
          <button class="btn btn-accent btn-block" disabled={v.wallet.diamond < s.priceDiamonds} onClick={() => void act(() => econ.buyPass(), '进阶开好了')}>
            开通进阶 <Price c="diamond" n={s.priceDiamonds} />
          </button>
        ) : p.paid ? <span class="sh-paid-tag">已开通进阶</span> : null}
      </div>
      <div class="sh-ptable">
        <div class="sh-prow sh-phead"><span>免费</span><span /><span>进阶</span></div>
        {s.levels.map((lv, i) => (
          <div class={`sh-prow${p.level >= i + 1 ? ' reached' : ''}`}>
            {cell(lv, i + 1, 'f')}
            <span class="sh-pn num">{i + 1}</span>
            {cell(lv, i + 1, 'p')}
          </div>
        ))}
      </div>
    </div>
  );
}

function PayTab({ v, act }: { v: EconomyView; act: (fn: () => Promise<EconomyView>, done: string) => Promise<void> }) {
  const [n, setN] = useState(10);
  const rate = v.pointsPerDiamond;
  return (
    <div class="stack" style={{ gap: '14px' }}>
      {v.canPay ? (
        <div class="sh-grid">
          {v.packs.map((p) => (
            <button class="sh-pack card" onClick={() => void act(async () => (await econ.order(p.id)).view, `到账 ${p.diamonds + (p.firstBonusLeft ? p.firstBonus : 0)} 钻石`)}>
              {p.firstBonusLeft ? <span class="sh-bonus">首充送 {p.firstBonus}</span> : null}
              <span class="sh-pack-d"><i>{ICON.diamond}</i><b class="num">{p.diamonds}</b></span>
              <span class="sh-pack-price">{yuan(p.priceFen)}</span>
            </button>
          ))}
        </div>
      ) : null}
      {rate > 0 ? (
        <div class="card sh-ex">
          <b>钻石换积分</b>
          <span class="tiny muted">1 {ICON.diamond} = {rate} {ICON.points}，积分换不回钻石</span>
          <div class="row" style={{ gap: '8px' }}>
            <div class="sh-stepper">
              <button aria-label="少一点" onClick={() => setN(Math.max(1, n - 10))}>−</button>
              <input type="number" min={1} value={n} onInput={(e) => setN(Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value) || 1)))} />
              <button aria-label="多一点" onClick={() => setN(n + 10)}>+</button>
            </div>
            <button class="btn btn-accent grow" disabled={v.wallet.diamond < n} onClick={() => void act(() => econ.exchange(n), `换到 ${n * rate} 积分`)}>
              换 {n * rate} {ICON.points}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function LedgerPage() {
  const [rows, setRows] = useState<LedgerRow[] | null>(null);
  const [more, setMore] = useState(true);
  const load = (before?: number) =>
    void econ.ledger(before).then(
      (d) => {
        setRows((old) => [...(before ? old ?? [] : []), ...d.rows]);
        setMore(d.rows.length >= 30);
      },
      () => setRows((old) => old ?? []),
    );
  useEffect(() => load(), []);
  const fmt = (at: number) => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const amt = (c: Currency, n: number) => (n ? <span class={`sh-amt ${n > 0 ? 'in' : 'out'}`}>{ICON[c]}{n > 0 ? `+${n}` : n}</span> : null);
  return (
    <div class="sh-page">
      <Head title="明细" onBack={() => up('/shop')} />
      {rows && !rows.length ? <div class="sh-empty">还没有记录</div> : null}
      <div class="card me-list">
        {(rows ?? []).map((r) => (
          <div class="sh-lrow">
            <div class="stack grow" style={{ gap: '2px', minWidth: 0 }}>
              <span>{r.note || TX_KINDS[r.kind]}</span>
              <span class="tiny muted">{TX_KINDS[r.kind]} · {fmt(r.at)}</span>
            </div>
            {amt('diamond', r.diamond)}
            {amt('points', r.points)}
          </div>
        ))}
      </div>
      {rows?.length && more ? <button class="btn btn-block" onClick={() => load(rows[rows.length - 1]!.id)}>再看早一点的</button> : null}
    </div>
  );
}
