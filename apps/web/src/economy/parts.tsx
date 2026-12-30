import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { EnergyPlay, LedgerRow } from '@renju/core';
import { go } from '../nav.ts';
import { useSite } from '../site.ts';
import { act, costOf, loadLedger, newRef, useEconomy } from './api.ts';
import { nextText, onPopup, watchAd, type Popup } from './play.ts';
import './economy.css';

export const Bolt = () => <svg class="ec-i" viewBox="0 0 24 24" aria-label="体力"><path d="M13.5 2 4.5 13.6h6L9.6 22l9.9-12.4h-6.3z" fill="#f59e0b" stroke="#b45309" stroke-width="1.2" stroke-linejoin="round" /></svg>;
export const Coin = () => <svg class="ec-i" viewBox="0 0 24 24" aria-label="金币"><circle cx="12" cy="12" r="9.5" fill="#f7c948" stroke="#b7791f" stroke-width="1.6" /><path d="M9.2 9.2h5.6v5.6H9.2z" fill="none" stroke="#b7791f" stroke-width="1.7" /></svg>;

/** 体力和金币，点了去商城；多了金币时飘一下 */
export function Purse() {
  const v = useEconomy();
  const site = useSite();
  const last = useRef<number | null>(null);
  const [gain, setGain] = useState<{ n: number; key: number } | null>(null);
  useEffect(() => {
    if (!v) return;
    if (last.current !== null && v.coins > last.current) setGain({ n: v.coins - last.current, key: Date.now() });
    last.current = v.coins;
  }, [v]);
  if (!site.economy.enabled || !v) return null;
  return (
    <button type="button" class="ec-purse" onClick={() => location.pathname !== '/shop' && go('/shop')} aria-label={`体力 ${v.energy.freeUntil ? '不限' : v.energy.value}，金币 ${v.coins}，打开商城`}>
      <span><Bolt />{v.energy.freeUntil ? <b class="ec-inf">∞</b> : <b>{v.energy.value}<small>/{v.energy.max}</small></b>}</span>
      <span><Coin /><b>{v.coins}</b></span>
      {gain ? <em key={gain.key}>+{gain.n}</em> : null}
    </button>
  );
}

/** 按钮上写要几点体力，不要体力时不显示 */
export function Cost({ play }: { play: EnergyPlay }) {
  const n = costOf(useSite().economy, useEconomy(), play);
  return n ? <span class="ec-cost"><Bolt />{n}</span> : null;
}

/** 自己的头像外面套上头像框 */
export function MyFrame({ children }: { children: ComponentChildren }) {
  return useEconomy()?.worn.frame ? <span class="ec-frame">{children}</span> : <>{children}</>;
}

/** 匹配的一局刚下完：这局得了多少金币、退了多少体力 */
export function MatchGain() {
  const { enabled } = useSite().economy;
  const [rows, setRows] = useState<LedgerRow[]>([]);
  useEffect(() => {
    if (enabled) void loadLedger().then((l) => setRows(l.filter((r) => /^(rank|casual):/.test(r.ref ?? '') && r.reason !== 'play' && Date.now() - r.at < 60_000)), () => {});
  }, [enabled]);
  return rows.length ? <p class="ec-got">{rows.map((r) => <span key={r.id}>{r.kind === 'coin' ? <Coin /> : <Bolt />}+{r.delta}</span>)}</p> : null;
}

/** 每秒重画一次倒计时 */
export function NextIn() {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return <>{nextText()}</>;
}

/** 挂在整个网页上：体力不够、放广告的弹层 */
export function EconomyHost() {
  const [p, setP] = useState<Popup | null>(null);
  useEffect(() => onPopup(setP), []);
  if (!p) return null;
  return p.kind === 'ad' ? <AdView key="ad" p={p} /> : <EnergyAsk key="energy" p={p} />;
}

function AdView({ p }: { p: Extract<Popup, { kind: 'ad' }> }) {
  const [left, setLeft] = useState(p.seconds);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return (
    <div class="ec-pop ad" role="dialog" aria-label="广告">
      <b>广告位</b>
      {left > 0 ? <span class="num">{left}</span> : <button class="ec-main" onClick={() => p.done(true)}>领体力</button>}
      <button class="ec-text" onClick={() => p.done(false)}>不看了</button>
    </div>
  );
}

function EnergyAsk({ p }: { p: Extract<Popup, { kind: 'energy' }> }) {
  const v = useEconomy();
  const { energy: e, ads } = useSite().economy;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ref] = useState(newRef);
  const enough = !!v && v.energy.value >= p.need;
  // 等着等着恢复够了，或者补够了
  useEffect(() => {
    if (enough) p.done(true);
  }, [enough]);
  if (!v || enough) return null;
  const run = (f: () => Promise<unknown>) => () => {
    setBusy(true);
    setError('');
    void f().catch((x: Error) => setError(x.message)).finally(() => setBusy(false));
  };
  const poor = v.coins < e.packPrice;
  return (
    <div class="ec-pop" role="dialog" aria-label="体力不够">
      <b>歇会儿再来</b>
      <span>{error || <>要 {p.need} 点体力，还有 <span class="num"><NextIn /></span> 恢复 1 点</>}</span>
      {v.packsLeft > 0 ? (
        poor ? <button class="ec-main" onClick={() => { p.done(false); go('/shop'); }}>去领金币</button>
          : <button class="ec-main" disabled={busy} onClick={run(() => act('energy', { ref: `${ref}-${v.packsLeft}` }))}><Coin />{e.packPrice} 换 <Bolt />{e.packSize}</button>
      ) : null}
      {v.adsLeft > 0 ? <button class="ec-main ghost" disabled={busy} onClick={run(watchAd)}>看广告 <Bolt />{ads.energy}</button> : null}
      <button class="ec-text" onClick={() => p.done(false)}>{p.play === 'puzzle' ? '回去练做过的题' : '先不玩'}</button>
    </div>
  );
}
