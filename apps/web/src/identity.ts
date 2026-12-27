import { defaultNickname, isDefaultNickname, sanitizeAvatar, sanitizeNickname } from '@renju/core';
import { checkLogin } from './account.ts';

/** 身份只存在本机浏览器里，不放进网址（分享链接不会泄露身份）。 */

const KEY_ID = 'renju.userId';
/** 还没注册成的钥匙：注册的回信没收到时，带着同一把再来，编号不会变 */
const KEY_NEW_KEY = 'renju.newKey';
const KEY_NAME = 'renju.nickname';
const KEY_RECENT = 'renju.recentRooms';

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 隐私模式下忽略 */
  }
}

function newId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function getUserId(): string {
  let id = safeGet(KEY_ID);
  if (!id || !/^[\w-]{8,64}$/.test(id)) {
    id = newId();
    safeSet(KEY_ID, id);
  }
  return id;
}

export function getNickname(): string {
  const saved = sanitizeNickname(safeGet(KEY_NAME));
  if (saved) return saved;
  const name = defaultNickname();
  safeSet(KEY_NAME, name);
  return name;
}

export function setNickname(name: string): string | null {
  const clean = sanitizeNickname(name);
  if (clean) safeSet(KEY_NAME, clean);
  return clean;
}

/** 改了名字或头像时发出的事件 */
export const PROFILE_EVENT = 'renju:profile';

/** 服务器上有玩家自己写的名字、本机只有默认名：换成自己写的 */
function takeName(name: unknown): void {
  const real = sanitizeNickname(name);
  if (!real || isDefaultNickname(real) || !isDefaultNickname(getNickname())) return;
  setNickname(real);
  dispatchEvent(new Event(PROFILE_EVENT));
}

/** 打开网页时看一眼自己的账号：找回名字，服务器顺便续上认人的 Cookie */
export async function checkAccount(): Promise<void> {
  if (!getDeviceKey()) return;
  const r = await fetch('/api/account/me', { headers: authHeaders() }).catch(() => null);
  if (r?.ok) takeName(((await r.json().catch(() => ({}))) as { nickname?: unknown }).nickname);
}

export interface RecentRoom {
  id: string;
  at: number;
  /** 房间名（进房后知道了才记；老记录没有） */
  name?: string;
}

export function getRecentRooms(): RecentRoom[] {
  try {
    const list = JSON.parse(safeGet(KEY_RECENT) ?? '[]') as RecentRoom[];
    return Array.isArray(list) ? list.filter((r) => /^\d{6}$/.test(r.id)).slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function rememberRoom(id: string, name?: string): void {
  const old = getRecentRooms();
  const keep = name ?? old.find((r) => r.id === id)?.name;
  const list = [{ id, at: Date.now(), ...(keep ? { name: keep } : {}) }, ...old.filter((r) => r.id !== id)].slice(0, 8);
  safeSet(KEY_RECENT, JSON.stringify(list));
}

const KEY_HINTS = 'renju.forbiddenHints';

/** 禁手点提示，默认开启 */
export function getForbiddenHints(): boolean {
  return safeGet(KEY_HINTS) !== 'off';
}

/** 自己设过禁手点提示没有；没设过跟后台默认 */
export function hasForbiddenHintsPref(): boolean {
  return safeGet(KEY_HINTS) !== null;
}

export function setForbiddenHints(on: boolean): void {
  safeSet(KEY_HINTS, on ? 'on' : 'off');
}

const KEY_AVATAR = 'renju.avatar';

/** 头像：AVATARS 里的一个；没选过是空字符串（显示名字首字） */
export function getAvatar(): string {
  return sanitizeAvatar(safeGet(KEY_AVATAR));
}

export function setAvatar(avatar: string): string {
  const clean = sanitizeAvatar(avatar);
  safeSet(KEY_AVATAR, clean);
  return clean;
}

/**
 * 房间显示偏好，记在本机；没改过返回 null（手数、坐标用后台的默认值，其他默认打开）。
 * fxMove 落子特效、fxEmote 表情特效、fxProp 道具特效、voice 快捷语语音、danmaku 观众弹幕、
 * result 结算动画、bubble 聊天气泡、hideSpecChat 对局中屏蔽观众聊天（这一项默认关）、oneTap 单机落子（默认关）。
 */
export type ViewPref = 'numbers' | 'coords' | 'oneTap' | 'fxMove' | 'fxEmote' | 'fxProp' | 'voice' | 'danmaku' | 'result' | 'bubble' | 'hideSpecChat';
export function getViewPref(k: ViewPref): boolean | null {
  const v = safeGet(`renju.view.${k}`);
  return v === 'on' ? true : v === 'off' ? false : null;
}

export function setViewPref(k: ViewPref, on: boolean): void {
  safeSet(`renju.view.${k}`, on ? 'on' : 'off');
}

/** 屏蔽的人（记在本机）：看不到他说的话、表情、道具，也听不到他的语音 */
export interface BlockedUser {
  userId: string;
  nickname: string;
}
const KEY_BLOCKED = 'renju.blocked';
export function getBlocked(): BlockedUser[] {
  try {
    const v = JSON.parse(safeGet(KEY_BLOCKED) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is BlockedUser => !!x && typeof x.userId === 'string' && typeof x.nickname === 'string').slice(0, 200) : [];
  } catch {
    return [];
  }
}
export function setBlocked(list: BlockedUser[]): void {
  safeSet(KEY_BLOCKED, JSON.stringify(list.slice(-200)));
}

const KEY_DEVICE_KEY = 'renju.deviceKey';

export function getDeviceKey(): string | null {
  const k = safeGet(KEY_DEVICE_KEY);
  return k && k.length >= 8 ? k : null;
}

export function setDeviceKey(key: string): void {
  if (key && key.length >= 8) safeSet(KEY_DEVICE_KEY, key);
}

/** 认证请求头：没有设备钥匙时返回空对象 */
export function authHeaders(): Record<string, string> {
  const key = getDeviceKey();
  if (!key) return {};
  return { 'x-user-id': getUserId(), 'x-device-key': key };
}

/** 登录着的邮箱；没登录是 null */
export const LOGIN_KEY = 'renju.login';
export const getLogin = (): string | null => safeGet(LOGIN_KEY);

/** 换成这个人；空的清掉，之后重新分配 */
export function setIdentity(userId: string, key: string, nickname: string, avatar: string): void {
  for (const [k, v] of [[KEY_ID, userId], [KEY_DEVICE_KEY, key], [KEY_NAME, nickname], [KEY_AVATAR, avatar]] as const) {
    if (v) safeSet(k, v);
    else localStorage.removeItem(k);
  }
}

let inflightRegister: Promise<string | null> | null = null;

/**
 * 静默注册游客账号：拿回设备钥匙存本机。
 * 已有钥匙且不强制刷新时直接返回；失败静默忽略，不打扰用户。
 * 带上本机的编号和一把自己生成的钥匙去注册：服务端不认识这个编号就沿用；
 * 已经用这把钥匙注册过（上次回信没收到、两个标签页同时打开）还是原来的编号；被别人注册过才发新编号。
 */
export async function ensureAccount(force = false): Promise<string | null> {
  if (!force) {
    const existing = getDeviceKey();
    if (existing) return existing;
  }
  if (inflightRegister) return inflightRegister;
  inflightRegister = (async () => {
    try {
      if (force && getLogin()) {
        await checkLogin();
        const key = getDeviceKey();
        if (key) return key;
      }
      const newKey = safeGet(KEY_NEW_KEY) ?? newId() + newId();
      safeSet(KEY_NEW_KEY, newKey);
      const r = await fetch('/api/account/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: getUserId(), key: newKey }),
      });
      if (!r.ok) return null;
      const data = (await r.json()) as { userId?: string; key?: string; nickname?: string; avatar?: string; email?: string | null };
      if (!data.userId || !data.key) return null;
      safeSet(KEY_ID, data.userId);
      setDeviceKey(data.key);
      localStorage.removeItem(KEY_NEW_KEY);
      if (data.nickname && data.nickname !== '棋手') {
        // 浏览器清掉过本机存的，服务器凭 Cookie 认出了原来的账号：名字、头像、登录状态拿回来，整页重进
        const mine = getNickname();
        setIdentity(data.userId, data.key, isDefaultNickname(data.nickname) ? mine : data.nickname, data.avatar ?? '');
        if (data.email) safeSet(LOGIN_KEY, data.email);
        if (getDeviceKey() === data.key) location.reload();
      } else void syncProfile(getNickname(), getAvatar() || undefined);
      return data.key;
    } catch {
      return null;
    } finally {
      inflightRegister = null;
    }
  })();
  return inflightRegister;
}

/** 把昵称、头像同步到服务端账号（失败静默） */
export async function syncProfile(nickname?: string, avatar?: string): Promise<void> {
  const key = getDeviceKey();
  if (!key) return;
  try {
    const r = await fetch('/api/account/profile', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-user-id': getUserId(), 'x-device-key': key },
      body: JSON.stringify({
        ...(nickname !== undefined ? { nickname } : {}),
        ...(avatar !== undefined ? { avatar } : {}),
      }),
    });
    // 默认名盖不掉服务器上自己写的名字，回来的是原来那个
    if (r.ok) takeName(((await r.json()) as { nickname?: unknown }).nickname);
  } catch {
    /* 离线时忽略 */
  }
}
