import { sanitizeAvatar, sanitizeNickname } from '@renju/core';
import { checkLogin } from './account.ts';

/** 身份只存在本机浏览器里，不放进网址（分享链接不会泄露身份）。 */

const KEY_ID = 'renju.userId';
const KEY_NAME = 'renju.nickname';
/** 名字是不是系统随机给的默认名（没人改过）：默认名不覆盖服务器上已有的名字 */
const KEY_NAME_DEFAULT = 'renju.nicknameDefault';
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

const NAME_HEAD = ['淡定', '沉稳', '机灵', '爱笑', '认真', '悠闲', '勇敢', '温和', '好奇', '神秘', '快乐', '低调', '专注', '灵巧', '豪爽', '清醒', '从容', '稳重', '活泼', '安静'];
const NAME_TAIL = ['熊猫', '山雀', '白鹤', '松鼠', '海豚', '狐狸', '老虎', '企鹅', '棕熊', '刺猬', '猫头鹰', '小鹿', '水獭', '鲸鱼', '骆驼', '考拉', '雪豹', '乌龟', '大雁', '麻雀'];

/** 默认名字，比如「淡定熊猫27」；开头的字不一样，没选头像时也分得清 */
function defaultNickname(): string {
  const pick = (n: number) => Math.floor(Math.random() * n);
  return `${NAME_HEAD[pick(NAME_HEAD.length)]}${NAME_TAIL[pick(NAME_TAIL.length)]}${10 + pick(90)}`;
}

export function getNickname(): string {
  const saved = sanitizeNickname(safeGet(KEY_NAME));
  if (saved) return saved;
  const name = defaultNickname();
  safeSet(KEY_NAME, name);
  safeSet(KEY_NAME_DEFAULT, '1');
  return name;
}

export function isDefaultNickname(): boolean {
  return safeGet(KEY_NAME_DEFAULT) === '1';
}

export function setNickname(name: string): string | null {
  const clean = sanitizeNickname(name);
  if (clean) {
    safeSet(KEY_NAME, clean);
    safeSet(KEY_NAME_DEFAULT, '0');
  }
  return clean;
}

/**
 * 本机没有名字（清过存储、换了浏览器）但还有钥匙：先去服务器取回原来的名字。
 * 本机只有默认名时，服务器上的真名也换回来。服务器也没有真名才保留默认名。
 */
export async function restoreNickname(): Promise<void> {
  if (!getDeviceKey()) return;
  if (sanitizeNickname(safeGet(KEY_NAME)) && !isDefaultNickname()) return;
  try {
    const r = await fetch('/api/account/me', { headers: authHeaders() });
    if (!r.ok) return;
    const d = (await r.json()) as { nickname?: string; avatar?: string };
    const real = sanitizeNickname(d.nickname);
    if (!real || real === '棋手') return;
    safeSet(KEY_NAME, real);
    safeSet(KEY_NAME_DEFAULT, '0');
    if (d.avatar !== undefined && !getAvatar()) setAvatar(d.avatar);
  } catch {
    /* 断网：先用本机的默认名，下次进来再取 */
  }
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
 * 带上本机的编号去注册：服务端不认识它就沿用，已被注册过就发新编号。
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
      const currentId = safeGet(KEY_ID);
      const validId = currentId && /^[\w-]{8,64}$/.test(currentId) ? currentId : undefined;
      const r = await fetch('/api/account/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validId ? { userId: validId } : {}),
      });
      if (!r.ok) return null;
      const data = (await r.json()) as { userId?: string; key?: string; nickname?: string; avatar?: string; email?: string | null };
      if (!data.userId || !data.key) return null;
      safeSet(KEY_ID, data.userId);
      setDeviceKey(data.key);
      if (data.nickname && data.nickname !== '棋手') {
        // 浏览器清掉过本机存的，服务器凭 Cookie 认出了原来的账号：名字、头像、登录状态拿回来，整页重进
        setIdentity(data.userId, data.key, data.nickname, data.avatar ?? '');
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
    await fetch('/api/account/profile', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-user-id': getUserId(), 'x-device-key': key },
      body: JSON.stringify({
        ...(nickname !== undefined ? { nickname, keepIfNamed: isDefaultNickname() } : {}),
        ...(avatar !== undefined ? { avatar } : {}),
      }),
    });
  } catch {
    /* 离线时忽略 */
  }
}
