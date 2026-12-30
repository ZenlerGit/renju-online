import { useEffect, useState } from 'preact/hooks';
import type { CoinEntry, PuzzleClaim, ShopItem, WalletView, Wear, WearSlot } from '@renju/core';
import { debugNote } from '../engine/debug.ts';
import { authHeaders, ensureAccount } from '../identity.ts';
import { loadSite } from '../site.ts';

/** 金币和商城的接口；钱包全页只有一份，哪里改了别处跟着变 */

const WEAR_KEY = 'renju.wear';
let wallet: WalletView | null = null;
const listeners = new Set<() => void>();

export async function economyApi<T>(path: string, body?: unknown): Promise<T> {
  await ensureAccount();
  const r = await fetch(`/api/economy${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...authHeaders() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => null);
  if (!r) throw new Error('没连上网，稍后再试');
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  debugNote('economy', `${path || '/'} ${r.status}${d.error ? ` ${d.error}` : ''}`);
  if (!r.ok) throw new Error(d.error && /[\u4e00-\u9fa5]/.test(d.error) ? d.error : '没成功，稍后再试');
  return d;
}

function put(w: WalletView): WalletView {
  wallet = w;
  try {
    localStorage.setItem(WEAR_KEY, JSON.stringify(w.wear));
  } catch {}
  void applyWear();
  listeners.forEach((f) => f());
  return w;
}

export const loadWallet = (): Promise<WalletView> => economyApi<WalletView>('').then(put);
export const act = (path: string, body: unknown = {}): Promise<WalletView> => economyApi<WalletView>(path, body).then(put);
export const loadLog = (before?: number): Promise<CoinEntry[]> => economyApi<{ entries: CoinEntry[] }>(`/log${before ? `?before=${before}` : ''}`).then((d) => d.entries);

export function useWallet(): WalletView | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return wallet;
}

/** 本机记着的外观：没连上服务器前先用它 */
function storedWear(): Wear {
  try {
    return (JSON.parse(localStorage.getItem(WEAR_KEY) ?? '{}') as Wear | null) ?? {};
  } catch {
    return {};
  }
}

export const itemOf = (items: readonly ShopItem[], id: string | undefined): ShopItem | null => items.find((x) => x.id === id) ?? null;

/** 外观的颜色对应棋盘用的 CSS 变量 */
export function lookVars(it: ShopItem | null): Record<string, string> {
  const l = it?.look ?? {};
  if (it?.slot === 'board') return { '--board-hi': l.hi!, '--board-fill': l.fill!, '--board-line': l.line!, '--board-coord': l.line!, '--board-mark': l.line! };
  if (it?.slot === 'stones') return { '--stone-b-hi': l.blackHi!, '--stone-b': l.black!, '--stone-w-hi': l.whiteHi!, '--stone-w': l.white! };
  return {};
}

let applied: string[] = [];
/** 把用着的棋盘、棋子用到整个网页上 */
export async function applyWear(): Promise<void> {
  const { economy } = await loadSite();
  const wear = economy.enabled ? storedWear() : {};
  const vars = { ...lookVars(itemOf(economy.items, wear.board)), ...lookVars(itemOf(economy.items, wear.stones)) };
  const css = document.documentElement.style;
  for (const k of applied) css.removeProperty(k);
  for (const [k, v] of Object.entries(vars)) css.setProperty(k, v);
  applied = Object.keys(vars);
}

/** 在设置里换了主题：商城买的棋盘先收起来，不然主题看着没变 */
export async function takeOff(slot: WearSlot): Promise<void> {
  if (storedWear()[slot]) await act('/wear', { slot, item: null }).catch(() => {});
}

/** 残局做对了报上去，拿到金币就在屏幕上方飘一下 */
export async function claimPuzzle(q: PuzzleClaim): Promise<void> {
  if (!(await loadSite()).economy.enabled) return;
  const r = await economyApi<{ coins: number }>('/puzzle', q).catch(() => null);
  if (r?.coins) floatCoins(r.coins);
}

export function floatCoins(n: number): void {
  const el = document.createElement('div');
  el.className = 'coin-float';
  el.setAttribute('role', 'status');
  el.textContent = `+${n} 金币`;
  document.body.append(el);
  el.addEventListener('animationend', () => el.remove());
}
