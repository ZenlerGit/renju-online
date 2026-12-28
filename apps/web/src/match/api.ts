import { useEffect, useState } from 'preact/hooks';
import type { MatchInfo, MatchReply, MatchWant, PlayerCard } from '@renju/core';
import { authHeaders, ensureAccount, getAvatar, getNickname } from '../identity.ts';

/** 匹配的接口，和记在本机的上次选择 */

export class MatchError extends Error {
  /** 0 是网络不通 */
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** 钥匙不认就重新注册一次再试 */
async function call<T>(path: string, data?: object, fresh = false): Promise<T> {
  await ensureAccount(fresh);
  const r = await fetch(path, {
    method: data ? 'POST' : 'GET',
    headers: { ...authHeaders(), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify({ nickname: getNickname(), avatar: getAvatar(), ...data }) : undefined,
  }).catch(() => {
    throw new MatchError(0, '网络不太好');
  });
  if (r.status === 401 && !fresh) return call(path, data, true);
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new MatchError(r.status, body.error ?? '出错了，稍后再试');
  return body;
}

/** 排队；之后每秒再调一次，表示还在等 */
export const pollMatch = (want: Partial<MatchWant>) => call<MatchReply>('/api/rooms/match', { want });
export const takeMatch = (userId: string) => call<{ roomId: string }>('/api/rooms/match/take', { userId });
export const playerCard = (id: string) => call<PlayerCard>(`/api/rooms/match/player?id=${encodeURIComponent(id)}`);
export const cancelMatch = () => call('/api/rooms/match/cancel', {});

/** 有几个人在等、我的段位、谁在等；every 毫秒取一次，页面在后台时不取 */
export function useMatchInfo(on: boolean, every: number): MatchInfo | null {
  const [info, setInfo] = useState<MatchInfo | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const load = () => {
      if (document.visibilityState === 'visible') void call<MatchInfo>('/api/rooms/match').then((i) => alive && setInfo(i), () => {});
    };
    load();
    const t = setInterval(load, every);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', load);
    };
  }, [on, every]);
  return info;
}

/** 再匹配一局：条件和上次一样 */
export const AGAIN_URL = '/match?go=1';
/** 快速开局：去排队 */
export const QUICK_URL = '/battle/quick';

function read(key: string): Partial<MatchWant> {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<MatchWant> | null) ?? {};
  } catch {
    return {};
  }
}
function save(key: string, w: Partial<MatchWant>): void {
  try {
    localStorage.setItem(key, JSON.stringify(w));
  } catch {
    /* 隐私模式下忽略 */
  }
}
const KEY = 'renju.match.want';
export const lastWant = () => read(KEY);
export const saveWant = (w: Partial<MatchWant>) => save(KEY, w);
const QUICK_KEY = 'renju.match.quick';
export const lastQuick = () => read(QUICK_KEY);
export const saveQuick = (w: Partial<MatchWant>) => save(QUICK_KEY, w);
