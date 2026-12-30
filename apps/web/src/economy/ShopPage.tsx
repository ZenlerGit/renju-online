import { useEffect, useState } from 'preact/hooks';
import { LEDGER_REASONS, packCoins, SHOP_SLOTS, TASK_KINDS, type EconomyView, type LedgerRow, type ShopItem, type ShopSlot, type SiteConfig } from '@renju/core';
import { AvatarCircle } from '../components/Profile.tsx';
import { useTip } from '../custom/Tip.tsx';
import { getAvatar, getNickname } from '../identity.ts';
import { go, up, useSearch } from '../nav.ts';
import { loadSite } from '../site.ts';
import { act, loadLedger, newOrder, newRef, useEconomy } from './api.ts';
import { Bolt, Coin, NextIn, Purse } from './parts.tsx';
import { watchAd } from './play.ts';

type Tab = 'day' | 'look' | 'pay' | 'log';
const TABS: Record<Tab, string> = { day: '每日', look: '外观', pay: '充值', log: '明细' };

/** /shop：每日领取和补体力、外观、充值、明细，当前一栏在网址 ?t= 里 */
export function ShopPage() {
  const [site, setSite] = useState<SiteConfig | null>(null);
  const v = useEconomy();
  const t = new URLSearchParams(useSearch()).get('t') as Tab | null;
  const [tip, showTip] = useTip();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    document.title = '商城 · 群弈五子棋';
    void loadSite().then(setSite);
  }, []);
  const tabs = (Object.keys(TABS) as Tab[]).filter((x) => x !== 'pay' || v?.pay);
  const tab = t && tabs.includes(t) ? t : 'day';
  /** 做一件事，没成就在屏幕正中说 */
  const run = (f: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    void f().catch((e: Error) => showTip(e.message === '金币不够' ? { title: '金币不够', text: '签到、做任务能领金币' } : { title: e.message })).finally(() => setBusy(false));
  };
  const props = v && site ? { v, site, run } : null;
  return (
    <div class="page ec-page">
      {tip}
      <header class="topbar">
        <button type="button" class="ec-back" aria-label="返回" onClick={() => up('/me')}>‹</button>
        <b class="grow">商城</b>
        <Purse />
      </header>
      <div class="ec-tabs" role="tablist">
        {tabs.map((x) => <button key={x} type="button" role="tab" aria-selected={x === tab} class={x === tab ? 'on' : ''} onClick={() => go(`/shop?t=${x}`, true)}>{TABS[x]}</button>)}
      </div>
      {site && !site.economy.enabled ? <p class="muted center">商城还没开</p> : null}
      {props ? tab === 'day' ? <Day {...props} /> : tab === 'look' ? <Look {...props} /> : tab === 'pay' ? <Pay {...props} /> : <Log /> : null}
    </div>
  );
}

interface Props {
  v: EconomyView;
  site: SiteConfig;
  run: (f: () => Promise<unknown>) => void;
}

function Day({ v, site, run }: Props) {
  const { energy: e, ads } = site.economy;
  const { rewards, count, today } = v.sign;
  // 今天签过了，count 已经算上今天
  const now = (today ? count - 1 : count) % 7;
  const full = v.energy.value >= v.energy.max;
  return (
    <>
      <section class="card ec-card">
        <div class="ec-sign">
          {rewards.map((n, i) => (
            <span key={i} class={i < now || (i === now && today) ? 'got' : i === now ? 'now' : ''}><small>{i + 1}</small><Coin /><b>{i < now || (i === now && today) ? '✓' : n}</b></span>
          ))}
        </div>
        <button type="button" class="btn btn-accent btn-block" disabled={today} onClick={() => run(() => act('sign'))}>{today ? '明天再来' : '签到'}</button>
      </section>

      {v.tasks.length ? (
        <section class="card ec-card">
          {v.tasks.map((t) => (
            <div key={t.kind} class="ec-row">
              <span class="grow"><b>{TASK_KINDS[t.kind]}</b><small class="num">{t.done}/{t.need}</small></span>
              <button type="button" class={`btn btn-sm${t.done >= t.need && !t.got ? ' btn-accent' : ''}`} disabled={t.got || t.done < t.need} onClick={() => run(() => act('task', { kind: t.kind }))}>{t.got ? '✓' : <><Coin />{t.coins}</>}</button>
            </div>
          ))}
        </section>
      ) : null}

      <section class="card ec-card">
        <div class="ec-row">
          <span class="grow">
            <b><Bolt /> {v.energy.freeUntil ? '新人不扣体力' : `${v.energy.value}/${v.energy.max}`}</b>
            <small class="num">{v.energy.freeUntil ? `到 ${dayText(v.energy.freeUntil)}` : full ? '满了' : <><NextIn /> 后 +1</>}</small>
          </span>
          <button type="button" class="btn btn-sm" disabled={!v.packsLeft} onClick={() => { const ref = newRef(); run(() => act('energy', { ref })); }}>{v.packsLeft ? <><Coin />{e.packPrice} 换 <Bolt />{e.packSize}</> : '明天再换'}</button>
          {v.adsLeft ? <button type="button" class="btn btn-sm" onClick={() => run(watchAd)}>广告 <Bolt />{ads.energy}</button> : null}
        </div>
      </section>
    </>
  );
}

function Look({ v, site, run }: Props) {
  const shop = site.economy.shop.filter((x) => x.on || v.owned.includes(x.id));
  return (
    <>
      {(Object.keys(SHOP_SLOTS) as ShopSlot[]).map((slot) => {
        const list = shop.filter((x) => x.slot === slot);
        return list.length ? (
          <section key={slot}>
            <h2 class="ec-h2">{SHOP_SLOTS[slot].name}</h2>
            <div class="ec-grid">
              {list.map((x) => {
                const worn = v.worn[slot] === x.id;
                const own = v.owned.includes(x.id);
                return (
                  <div key={x.id} class={`card ec-item${worn ? ' on' : ''}`}>
                    <ItemArt item={x} />
                    <b>{x.name}</b>
                    <button type="button" class={`btn btn-sm${own ? '' : ' btn-accent'}`} onClick={() => run(() => (own ? act('wear', { slot, item: worn ? null : x.id }) : act('buy', { item: x.id })))}>
                      {worn ? '取下' : own ? '用上' : <><Coin />{x.price}</>}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null;
      })}
    </>
  );
}

/** 外观的样子；没配的那部分用默认颜色 */
export function ItemArt({ item }: { item: Pick<ShopItem, 'id' | 'slot' | 'colors'> }) {
  if (item.slot === 'frame') {
    return <span class="ec-art"><span class="ec-frame" style={{ '--frame-a': item.colors[0], '--frame-b': item.colors[1] }}><AvatarCircle avatar={getAvatar()} name={getNickname() || '我'} size={52} /></span></span>;
  }
  const [hi, lo, line] = item.slot === 'board' ? item.colors : ['#f1d29c', '#e6c08a', '#7a5428'];
  const [bh, bl, wh, wl] = item.slot === 'stone' ? item.colors : ['#5a5650', '#141311', '#ffffff', '#dad5cb'];
  const g = (k: string) => `ec-${item.id}-${k}`;
  const grad = (k: string, a?: string, b?: string) => <radialGradient id={g(k)} cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color={a} /><stop offset="100%" stop-color={b} /></radialGradient>;
  return (
    <svg class="ec-art" viewBox="0 0 96 72" aria-hidden="true">
      <defs>{grad('p', hi, lo)}{grad('b', bh, bl)}{grad('w', wh, wl)}</defs>
      <rect width="96" height="72" rx="10" fill={`url(#${g('p')})`} />
      <path d="M0 12H96M0 36H96M0 60H96M12 0V72M36 0V72M60 0V72M84 0V72" stroke={line} />
      {([[36, 36, 'b'], [60, 36, 'w'], [60, 12, 'b'], [36, 60, 'w']] as const).map(([x, y, k]) => <circle key={`${x}${y}`} cx={x} cy={y} r="10.5" fill={`url(#${g(k)})`} />)}
    </svg>
  );
}

function Pay({ site, run }: Props) {
  const { packs, rate } = site.economy.pay;
  const [order, setOrder] = useState<{ order: string; yuan: number; coins: number } | null>(null);
  return (
    <>
      <div class="ec-grid two">
        {packs.filter((p) => p.on).map((p) => (
          <button key={p.id} type="button" class="card ec-pack" onClick={() => run(async () => setOrder(await newOrder(p.id)))}>
            <b><Coin />{packCoins(p, rate)}</b>
            {p.bonus ? <small>多送 {p.bonus}</small> : <small>&nbsp;</small>}
            <span>¥{p.yuan}</span>
          </button>
        ))}
      </div>
      {order ? (
        <div class="ec-pop" role="dialog" aria-label="付款">
          <b>¥{order.yuan}</b>
          <span>测试付款，不真收钱</span>
          <button class="ec-main" onClick={() => run(async () => { await act('fake-pay', { order: order.order }); setOrder(null); })}>当作已付，得 <Coin />{order.coins}</button>
          <button class="ec-text" onClick={() => setOrder(null)}>取消</button>
        </div>
      ) : null}
    </>
  );
}

const dayText = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`; };

function Log() {
  const [rows, setRows] = useState<LedgerRow[] | null>(null);
  const [end, setEnd] = useState(false);
  const more = (before?: number) => void loadLedger(before).then((l) => { setRows((old) => [...(old ?? []), ...l]); setEnd(l.length < 50); }, () => setRows((old) => old ?? []));
  useEffect(() => more(), []);
  if (!rows) return null;
  return (
    <section class="card ec-card">
      {rows.map((r) => (
        <div key={r.id} class="ec-row">
          <span class="grow"><b>{LEDGER_REASONS[r.reason]}{r.note && r.reason !== 'admin' ? ` · ${r.note}` : ''}</b><small class="num">{dayText(r.at)}</small></span>
          <b class={`ec-delta${r.delta < 0 ? ' down' : ''}`}>{r.kind === 'coin' ? <Coin /> : <Bolt />}{r.delta > 0 ? '+' : ''}{r.delta}</b>
        </div>
      ))}
      {rows.length === 0 ? <p class="muted center">还没有记录</p> : null}
      {end ? null : <button type="button" class="btn btn-block" onClick={() => more(rows.at(-1)?.id)}>再往前</button>}
    </section>
  );
}
