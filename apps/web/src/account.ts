import { authHeaders, ensureAccount, getDeviceKey, getLogin, getUserId, LOGIN_KEY, PROFILE_EVENT, setIdentity } from './identity.ts';
import { SYNC_KEYS, SYNC_STATE_KEY, startSync, syncNow } from './store/sync.ts';

/** 绑邮箱、退出登录 */

export async function accountApi<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/account/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...authHeaders() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => null);
  if (!r) throw new Error('没连上网，稍后再试');
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error && /[\u4e00-\u9fa5]/.test(d.error) ? d.error : '没成功，稍后再试');
  return d;
}

/** 能不能绑邮箱：服务器配了发信邮箱才行 */
let canLogin: Promise<boolean> | null = null;
export function loginOpen(): Promise<boolean> {
  canLogin ??= accountApi<{ email?: boolean }>('config').then((d) => d.email === true, () => ((canLogin = null), false));
  return canLogin;
}

/** 跟着人走的本机数据，换人时一起换 */
const mine = (): string[] => [...Object.values(SYNC_KEYS), 'renju.customPuzzles'];
/** 绑邮箱。这个邮箱在别的账号上时，服务器把这台设备的账号并过去，返回 true */
export async function bindEmail(email: string, code: string): Promise<boolean> {
  await ensureAccount();
  const before = getUserId();
  const r = await accountApi<{ userId: string; nickname: string; avatar: string; email: string; merged: boolean }>('bind', { email, code });
  if (r.userId !== before) {
    localStorage.removeItem(SYNC_STATE_KEY);
    setIdentity(r.userId, getDeviceKey() ?? '', r.nickname, r.avatar);
  }
  localStorage.setItem(LOGIN_KEY, r.email);
  startSync();
  await syncNow();
  dispatchEvent(new Event(PROFILE_EVENT));
  return r.merged;
}

function clearMine(): void {
  for (const k of [...mine(), SYNC_STATE_KEY]) localStorage.removeItem(k);
}

/** 变回新游客 */
function leave(): void {
  clearMine();
  localStorage.removeItem(LOGIN_KEY);
  setIdentity('', '', '', '');
}

/** 退出登录：先把没传完的传上去 */
export async function signOut(): Promise<void> {
  if (!(await syncNow())) throw new Error('还有东西没同步完，连上网再退出');
  await accountApi('logout', {});
  leave();
  location.reload();
}

/**
 * 登录还算不算数；别的设备换绑过邮箱的，换成新的。被别的设备退出了：清掉账号数据，变回新游客，返回 false。
 * 服务器不认识这把钥匙（换过数据库）：本机的东西留着，当游客继续用。断网不管。
 */
export async function checkLogin(): Promise<boolean> {
  const r = await fetch('/api/account/me', { headers: authHeaders() }).catch(() => null);
  if (r?.ok) {
    const { email } = (await r.json().catch(() => ({}))) as { email?: string | null };
    if (email && getLogin() && email !== getLogin()) {
      localStorage.setItem(LOGIN_KEY, email);
      dispatchEvent(new Event(PROFILE_EVENT));
    }
  }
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
