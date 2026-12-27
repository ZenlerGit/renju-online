import { authHeaders, ensureAccount, getAvatar, getDeviceKey, getLogin, getNickname, getUserId, LOGIN_KEY, setIdentity } from './identity.ts';
import type { LoginMethod } from '@renju/core';
import { SYNC_KEYS, SYNC_STATE_KEY, syncNow } from './store/sync.ts';

/** 登录、退出，和登录前这台设备的游客怎么处理 */

export interface LoginResult {
  userId: string;
  key: string;
  nickname: string;
  avatar: string;
  /** 「我的」里显示的登录身份：邮箱、名字，或「已登录」 */
  login: string;
  created: boolean;
}

/** 服务器说没成功；名字被占时带几个能用的 */
export class AccountError extends Error {
  readonly suggest: string[];
  constructor(message: string, suggest: string[] = []) {
    super(message);
    this.suggest = suggest;
  }
}

export async function accountApi<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/account/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...authHeaders() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => null);
  if (!r) throw new Error('没连上网，稍后再试');
  const d = (await r.json().catch(() => ({}))) as T & { error?: string; suggest?: string[] };
  if (!r.ok) throw new AccountError(d.error && /[\u4e00-\u9fa5]/.test(d.error) ? d.error : '没成功，稍后再试', d.suggest);
  return d;
}

/** 现在能用哪几种登录方式（后台选的账号方案；邮箱要服务器配了发信邮箱才有） */
let methods: Promise<LoginMethod[]> | null = null;
export function loginMethods(): Promise<LoginMethod[]> {
  methods ??= accountApi<{ methods?: LoginMethod[] }>('config').then((d) => d.methods ?? [], () => ((methods = null), []));
  return methods;
}

/** 跟着人走的本机数据，换人时一起换 */
const mine = (): string[] => [...Object.values(SYNC_KEYS), 'renju.customPuzzles'];
/** 登录时没放进账号的游客，退出登录后还给他 */
const GUEST_KEY = 'renju.guest';

const count = (key: string): number => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]') as { totalTried?: number }[];
    // 残局进度一打开「我的」就有一条空的，做过题才算
    return v.filter((x) => x.totalTried !== 0).length;
  } catch {
    return 0;
  }
};

/** 这台设备上游客有什么，比如「12 份棋谱、5 条收藏」；什么都没有返回空字符串 */
async function guestHas(): Promise<string> {
  const games = await fetch('/api/me/stats', { headers: authHeaders() })
    .then((r) => (r.ok ? (r.json() as Promise<{ total?: number }>) : {}))
    .then((d: { total?: number }) => d.total ?? 0, () => 0);
  const out: string[] = [];
  const add = (n: number, text: string) => n && out.push(text.replace('#', String(n)));
  add(games, '# 盘对局');
  add(count(SYNC_KEYS.myGames), '# 份棋谱');
  add(count(SYNC_KEYS.favorites), '# 条收藏');
  add(count(SYNC_KEYS.puzzleProgress), '残局进度');
  add(count(SYNC_KEYS.learnProgress), '学习进度');
  return out.join('、');
}

/** 登录后要问一句的：这台设备上有什么、放不放进账号 */
export interface Ask {
  has: string;
  answer: (put: boolean) => Promise<void>;
}

/** 登录：只给 code 是验证码登录，只给 password 是密码登录，都给是设新密码 */
export async function signIn(body: { email?: string; name?: string; code?: string; password?: string }): Promise<Ask | null> {
  await ensureAccount();
  return arrive(await accountApi<LoginResult>('login', body));
}

/** 游客变成登录的账号（编号和钥匙不变）：记下来，开始同步 */
export function becomeMember(login: string): void {
  localStorage.setItem(LOGIN_KEY, login);
  void syncNow().then(() => location.reload());
}

/**
 * 服务器说登录好了，换成那个账号。
 * 换成另一个账号、这台设备上又有东西时返回要问的话，否则登好了返回 null（随后整页刷新）。
 */
export async function arrive(r: LoginResult): Promise<Ask | null> {
  const before = getUserId();
  if (r.userId === before) {
    enter(r);
    return null;
  }
  const has = await guestHas();
  if (!has) {
    clearMine();
    enter(r);
    return null;
  }
  const guest = { userId: before, key: getDeviceKey() };
  return {
    has,
    answer: async (put) => {
      if (put) {
        const res = await fetch('/api/account/merge', { method: 'POST', headers: { 'content-type': 'application/json', 'x-user-id': r.userId, 'x-device-key': r.key }, body: JSON.stringify(guest) }).catch(() => null);
        if (!res?.ok) throw new Error('没放进去，再点一次试试');
      } else {
        const saved = { id: guest, nickname: getNickname(), avatar: getAvatar(), data: Object.fromEntries(mine().map((k) => [k, localStorage.getItem(k)])) };
        localStorage.setItem(GUEST_KEY, JSON.stringify(saved));
        clearMine();
      }
      enter(r);
    },
  };
}

function clearMine(): void {
  for (const k of [...mine(), SYNC_STATE_KEY]) localStorage.removeItem(k);
}

function enter(r: LoginResult): void {
  localStorage.removeItem(SYNC_STATE_KEY);
  setIdentity(r.userId, r.key, r.nickname, r.avatar);
  localStorage.setItem(LOGIN_KEY, r.login);
  void syncNow().then(() => location.reload());
}

/** 变回登录前的游客；没有就是新游客 */
function leave(): void {
  clearMine();
  localStorage.removeItem(LOGIN_KEY);
  const raw = localStorage.getItem(GUEST_KEY);
  localStorage.removeItem(GUEST_KEY);
  const g = raw ? (JSON.parse(raw) as { id: { userId: string; key: string }; nickname: string; avatar: string; data: Record<string, string | null> }) : null;
  setIdentity(g?.id.userId ?? '', g?.id.key ?? '', g?.nickname ?? '', g?.avatar ?? '');
  for (const [k, v] of Object.entries(g?.data ?? {})) if (v !== null) localStorage.setItem(k, v);
}

/** 退出登录：先把没传完的传上去 */
export async function signOut(): Promise<void> {
  if (!(await syncNow())) throw new Error('还有东西没同步完，连上网再退出');
  await accountApi('logout', {});
  leave();
  location.reload();
}

/**
 * 登录还算不算数。被别的设备退出了：清掉账号数据，变回登录前的游客，返回 false。
 * 服务器不认识这把钥匙（换过数据库）：本机的东西留着，当游客继续用。断网不管。
 */
export async function checkLogin(): Promise<boolean> {
  const r = await fetch('/api/account/me', { headers: authHeaders() }).catch(() => null);
  if (!r || r.status !== 401) return true;
  const { error } = (await r.json().catch(() => ({}))) as { error?: string };
  if (error === 'signed-out') leave();
  else {
    localStorage.removeItem(LOGIN_KEY);
    localStorage.removeItem(SYNC_STATE_KEY);
    localStorage.removeItem('renju.deviceKey');
  }
  return false;
}
