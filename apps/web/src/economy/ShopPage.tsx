import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { COIN_KINDS, LOOKS, packCoins, signCoins, TASK_KINDS, type CoinEntry, type LookSlot, type ShopItem, type WearSlot } from '@renju/core';
import { useTip } from '../custom/Tip.tsx';
import { go, up, useSearch } from '../nav.ts';
import { useSite } from '../site.ts';
import { act, economyApi, floatCoins, loadLog, loadWallet, useWallet } from './api.ts';
import { Look } from './Look.tsx';
import { Coin } from './parts.tsx';
import './shop.css';

const SLOTS = Object.keys(LOOKS) as LookSlot[];
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

function Dialog({ label, onClose, children }: { label: string; onClose: () => void; children: ComponentChildren }) {
  return (
    <div class="overlay" style={{ alignItems: 'center', justifyContent: 'center', padding: '24px' }} onClick={onClose}>
      <div class="dialog shop-dialog" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

/** 商城：签到、每日任务、外观；?log=1 是金币明细 */
export function ShopPage({ onBack }: { onBack: () => void }) {
  const { economy: c } = useSite();
  const w = useWallet();
  const log = new URLSearchParams(useSearch()).has('log');
  const slots = SLOTS.filter((s) => c.items.some((x) => x.slot === s && (x.on || w?.owned.includes(x.id))));
  const [slot, setSlot] = useState<LookSlot>('stones');
  const [look, setLook] = useState<ShopItem | null>(null);
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useTip();
  /** 这次充值的编号：没收到回信再点，还是同一单 */
  const orderKey = useRef<Record<string, string>>({});

  const run = async (f: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setTip({ title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => void loadWallet().catch((e: Error) => setTip({ title: e.message })), []);

  const cur = slots.includes(slot) ? slot : slots[0];
  const pay = (id: string) =>
    run(async () => {
      const key = (orderKey.current[id] ??= newKey());
      const o = await economyApi<{ order: string; coins: number }>('/order', { pack: id, key });
      await act('/order/test-pay', { order: o.order });
      delete orderKey.current[id];
      setPaying(false);
      floatCoins(o.coins);
    });
  const sign = () =>
    run(async () => {
      const before = w!.coins;
      const next = await act('/sign');
      if (next.coins > before) floatCoins(next.coins - before);
    });
  const buy = (x: ShopItem) =>
    run(async () => {
      await act('/buy', { item: x.id, price: x.price });
      setLook(null);
      setTip({ title: '买好了', text: x.slot === 'emote' ? '在房间聊天的表情里' : '已经用上' });
    });
  const wear = (x: ShopItem, on: boolean) =>
    run(async () => {
      await act('/wear', { slot: x.slot, item: on ? x.id : null });
      setLook(null);
    });

  const top = (
    <header class="topbar">
      <button type="button" class="btn btn-sm" style={{ border: 'none', background: 'transparent', padding: '0 8px 0 0' }} onClick={log ? () => up('/me/shop') : onBack}>‹ {log ? '商城' : '我的'}</button>
      <span class="bold grow" style={{ fontSize: '16px' }}>{log ? '金币明细' : '商城'}</span>
      {w && !log ? (
        <button type="button" class="shop-coins" aria-label={`${w.coins} 金币，看明细`} onClick={() => go('/me/shop?log=1')}><Coin size={20} /><span class="num">{w.coins}</span></button>
      ) : null}
      {w?.recharge && !log ? <button type="button" class="shop-add" style={{ border: 0, padding: 0 }} aria-label="充值" onClick={() => setPaying(true)}>+</button> : null}
    </header>
  );
  if (log) return <div class="page">{top}<Log /></div>;
  if (!w) return <div class="page">{top}{tip}</div>;

  // 今天签过了，这一轮就停在刚签的那格
  const n = w.sign.count - (w.sign.today ? 1 : 0);
  const at = n % c.sign.length;
  const mine = look && w.owned.includes(look.id);
  const using = look && look.slot !== 'emote' && w.wear[look.slot as WearSlot] === look.id;
  return (
    <div class="page" style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}>
      {top}
      <div class="shop-body">
        <section class="card stack" aria-label="签到">
          <div class="sign-row">
            {c.sign.map((_, i) => (
              <span key={i} class={`sign-day${i < at || (i === at && w.sign.today) ? ' done' : i === at ? ' now' : ''}`}><Coin size={20} /><span class="num">{signCoins(c.sign, i)}</span></span>
            ))}
          </div>
          <button type="button" class="btn btn-primary btn-block" disabled={busy || w.sign.today} onClick={sign}>{w.sign.today ? '今天签过了' : '签到'}</button>
        </section>
        {w.tasks.length ? (
          <section class="card" aria-label="每日任务">
            {w.tasks.map((t) => (
              <div key={t.id} class="shop-task">
                <span class="grow">{TASK_KINDS[t.kind]} {t.need > 1 ? <span class="muted num">{t.have}/{t.need}</span> : null}</span>
                {t.have >= t.need ? <span class="ok" aria-label="拿到了">✓</span> : null}
                <span class="shop-price"><Coin size={16} /><span class="num">{t.coins}</span></span>
              </div>
            ))}
          </section>
        ) : null}
        <div class="shop-tabs" role="tablist">
          {slots.map((s) => <button key={s} type="button" role="tab" aria-selected={s === cur} class={`chip${s === cur ? ' on' : ''}`} onClick={() => setSlot(s)}>{LOOKS[s].name}</button>)}
        </div>
        <div class="shop-grid">
          {c.items.filter((x) => x.slot === cur && (x.on || w.owned.includes(x.id))).map((x) => {
            const on = x.slot !== 'emote' && w.wear[x.slot] === x.id;
            return (
              <button key={x.id} type="button" class={`shop-item${on ? ' on' : ''}`} onClick={() => setLook(x)}>
                <Look item={x} size={72} />
                <span class="bold">{x.name}</span>
                <span class="shop-price">{on ? '使用中' : w.owned.includes(x.id) ? '已有' : <><Coin size={16} /><span class="num">{x.price}</span></>}</span>
              </button>
            );
          })}
        </div>
      </div>
      {look ? (
        <Dialog label={look.name} onClose={() => setLook(null)}>
          <Look item={look} size={200} />
          <b style={{ fontSize: '18px' }}>{look.name}</b>
          {mine ? (
            look.slot === 'emote' ? <span class="muted">已有</span> : <button type="button" class="btn btn-primary btn-block" disabled={busy} onClick={() => wear(look, !using)}>{using ? '换回原来的' : '用上'}</button>
          ) : w.coins >= look.price ? (
            <button type="button" class="btn btn-primary btn-block" disabled={busy} onClick={() => buy(look)}><Coin /> {look.price} 买下</button>
          ) : (
            <button type="button" class="btn btn-block" disabled={!w.recharge} onClick={() => (setLook(null), setPaying(true))}>还差 {look.price - w.coins} 金币</button>
          )}
        </Dialog>
      ) : null}
      {paying ? (
        <Dialog label="充值" onClose={() => setPaying(false)}>
          <b style={{ fontSize: '18px' }}>充值{w.recharge?.test ? '（测试，不花钱）' : ''}</b>
          <div class="shop-packs">
            {c.recharge.packs.filter((p) => p.on).map((p) => (
              <button key={p.id} type="button" class="shop-pack" disabled={busy} onClick={() => pay(p.id)}>
                <span class="shop-price" style={{ fontSize: '18px' }}><Coin size={20} /><span class="num">{packCoins(p, c.recharge.rate)}</span></span>
                <small>{p.bonus ? `多送 ${p.bonus}` : ''}</small>
                <span>¥{p.yuan}</span>
              </button>
            ))}
          </div>
        </Dialog>
      ) : null}
      {tip}
    </div>
  );
}

const PAGE = 30;
function Log() {
  const [list, setList] = useState<CoinEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const load = (before?: number) => void loadLog(before).then((l) => (setList((old) => [...(before ? (old ?? []) : []), ...l]), setMore(l.length === PAGE)), () => setList((old) => old ?? []));
  useEffect(() => load(), []);
  if (!list) return null;
  return (
    <div class="shop-body">
      {list.length ? (
        <div class="card">
          {list.map((e) => (
            <div key={e.id} class="shop-log">
              <span class="grow stack" style={{ gap: '2px' }}>
                <span>{COIN_KINDS[e.kind]}{e.note ? ` · ${e.note}` : ''}</span>
                <span class="tiny muted">{new Date(e.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
              </span>
              <b class={`num${e.delta > 0 ? ' plus' : ''}`}>{e.delta > 0 ? '+' : ''}{e.delta}</b>
            </div>
          ))}
        </div>
      ) : <span class="muted" style={{ textAlign: 'center', padding: '40px 0' }}>还没有金币进出</span>}
      {more ? <button type="button" class="btn btn-block" onClick={() => load(list.at(-1)!.id)}>更早的</button> : null}
    </div>
  );
}
