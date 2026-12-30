import { useEffect, useState } from 'preact/hooks';
import { SHOP_SLOTS, type EconomyConfig, type EconomyView, type EnergyPlay, type LedgerRow, type ShopSlot } from '@renju/core';
import { debugNote } from '../engine/debug.ts';
import { authHeaders, ensureAccount } from '../identity.ts';
import { loadSite, siteNow } from '../site.ts';

/** 金币和体力的接口；服务器每次都回最新的样子，全站共用一份 */

export class EconomyError extends Error {
  /** 0 是网络不通，402 是不够 */
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let view: EconomyView | null = null;
/** view 是什么时候拿到的，算还要多久恢复用 */
let viewAt = 0;
const watchers = new Set<() => void>();

function keep(v: EconomyView): void {
  view = v;
  viewAt = Date.now();
  wearSkin(v.worn);
  debugNote('economy', `金币 ${v.coins}，体力 ${v.energy.value}/${v.energy.max}${v.energy.freeUntil ? '（新人不扣）' : v.energy.nextMs ? `，${Math.ceil(v.energy.nextMs / 1000)} 秒后 +1` : ''}`);
  watchers.forEach((f) => f());
}

async function call<T>(path: string, body?: object, fresh = false): Promise<T> {
  await ensureAccount(fresh);
  const r = await fetch(`/api/rooms/economy${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { ...authHeaders(), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  }).catch(() => {
    throw new EconomyError(0, '网络不太好');
  });
  if (r.status === 401 && !fresh) return call(path, body, true);
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (r.ok) return d;
  debugNote('economy', `${path} 没成：${r.status} ${d.error ?? ''}`);
  throw new EconomyError(r.status, d.error ?? '出错了，稍后再试');
}

/** 后台没开时什么都不取，也不换外观 */
export async function loadEconomy(): Promise<EconomyView | null> {
  if (!(await loadSite()).economy.enabled) {
    wearSkin({});
    return null;
  }
  keep(await call<EconomyView>(''));
  return view;
}

/** 做一件事：签到、领任务、买、换上…… */
export async function act(what: string, body: object = {}): Promise<void> {
  debugNote('economy', `${what} ${JSON.stringify(body)}`);
  keep(await call<EconomyView>(`/${what}`, body));
}
export const startAd = () => call<{ ad: string; seconds: number }>('/ad-start', {});
export const newOrder = (pack: string) => call<{ order: string; yuan: number; coins: number; pay: { fake?: boolean } }>('/order', { pack });
export const loadLedger = (before?: number) => call<{ rows: LedgerRow[] }>(`/ledger${before ? `?before=${before}` : ''}`).then((d) => d.rows);

/** 这次点击的号：没收到回信再发一次也只算一次 */
export const newRef = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** 我的金币和体力；没开或还没取到是 null。到下一点恢复时自己再取一次 */
export function useEconomy(): EconomyView | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    watchers.add(f);
    // 画出来到开始监听之间可能已经变了
    f();
    if (!view) void loadEconomy().catch(() => {});
    return () => void watchers.delete(f);
  }, []);
  const next = view?.energy.nextMs ?? 0;
  useEffect(() => {
    if (!next) return;
    const t = window.setTimeout(() => void loadEconomy().catch(() => {}), Math.max(0, viewAt + next - Date.now()) + 300);
    return () => window.clearTimeout(t);
  }, [next, view]);
  return view;
}
export const energyLeftMs = (): number => Math.max(0, viewAt + (view?.energy.nextMs ?? 0) - Date.now());

/** 玩一次要多少体力；不要的、新人不扣时是 0 */
export function costOf(cfg: EconomyConfig, v: EconomyView | null, play: EnergyPlay): number {
  return cfg.enabled && v && !v.energy.freeUntil ? cfg.energy.plays[play].cost : 0;
}

/** 做对了一道新题 */
export function reportSolved(id: string): void {
  if (siteNow().economy.enabled) void act('solved', { ref: id }).catch(() => {});
}

// ---------- 外观 ----------

const SKIN_KEY = 'renju.wear';
const VARS: Record<ShopSlot, string[][]> = {
  board: [['--board-hi'], ['--board-fill'], ['--board-line', '--board-coord', '--board-mark']],
  stone: [['--black-hi'], ['--black-lo'], ['--white-hi'], ['--white-lo']],
  frame: [['--frame-a'], ['--frame-b']],
};

function paint(colors: Partial<Record<ShopSlot, string[]>>): void {
  const style = document.documentElement.style;
  for (const slot of Object.keys(SHOP_SLOTS) as ShopSlot[]) {
    VARS[slot].forEach((names, i) => names.forEach((n) => (colors[slot]?.[i] ? style.setProperty(n, colors[slot][i]!) : style.removeProperty(n))));
  }
}

function wearSkin(worn: Partial<Record<ShopSlot, string>>): void {
  const shop = siteNow().economy.shop;
  const colors = Object.fromEntries(Object.entries(worn).flatMap(([slot, id]) => { const x = shop.find((s) => s.id === id); return x ? [[slot, x.colors]] : []; }));
  paint(colors);
  try {
    if (Object.keys(colors).length) localStorage.setItem(SKIN_KEY, JSON.stringify(colors));
    else localStorage.removeItem(SKIN_KEY);
  } catch {
    /* 隐私模式下忽略 */
  }
}

/** 打开网页时先用上次的外观，不等网络 */
export function paintSaved(): void {
  try {
    paint(JSON.parse(localStorage.getItem(SKIN_KEY) ?? '{}') as Partial<Record<ShopSlot, string[]>>);
  } catch {
    /* 存坏了就用默认的 */
  }
}

/** 在设置里另选了棋盘主题：把商城的棋盘换下来 */
export function takeOffBoard(): void {
  if (view?.worn.board) void act('wear', { slot: 'board', item: null }).catch(() => {});
}
