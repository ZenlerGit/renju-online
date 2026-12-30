import { useEffect, useState } from 'preact/hooks';
import type { EconomyView, LedgerRow, OrderRow, Reward } from '@renju/core';
import { debugNote } from '../engine/debug.ts';
import { authHeaders, ensureAccount } from '../identity.ts';

/** 商城的接口；出错 throw，文字是服务器给的中文 */

async function call<T>(path: string, body?: unknown): Promise<T> {
  await ensureAccount();
  const r = await fetch(`/api/econ${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...authHeaders() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => null);
  if (!r) throw new Error('没连上网，稍后再试');
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  debugNote('economy', `${path || '/'} ${r.status} ${JSON.stringify(d).slice(0, 160)}`);
  if (!r.ok) throw new Error(d.error && /[\u4e00-\u9fa5]/.test(d.error) ? d.error : '没成功，稍后再试');
  return d;
}

/** 每个请求一个随机号：网不好重发时服务器只算一次 */
const req = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export const econ = {
  view: () => call<EconomyView>(''),
  ledger: (before?: number) => call<{ rows: LedgerRow[] }>(`/ledger${before ? `?before=${before}` : ''}`),
  buy: (item: string) => call<EconomyView>('/buy', { item, req: req() }),
  exchange: (diamonds: number) => call<EconomyView>('/exchange', { diamonds, req: req() }),
  buyPass: () => call<EconomyView>('/pass/buy', { req: req() }),
  claim: (slot: string) => call<{ reward: Reward; view: EconomyView }>('/pass/claim', { slot }),
  order: (pack: string) => call<{ order: OrderRow; view: EconomyView }>('/order', { pack }),
};

/** 当前余额和商城内容；set 用接口返回的新内容替换 */
export function useEconomy(): [EconomyView | null, (v: EconomyView) => void] {
  const [v, setV] = useState<EconomyView | null>(null);
  useEffect(() => void econ.view().then(setV, () => setV({ on: false } as EconomyView)), []);
  return [v, setV];
}
