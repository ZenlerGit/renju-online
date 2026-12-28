import type { IncomingMessage, ServerResponse } from 'node:http';
import { sanitizeAvatar, sanitizeNickname } from '@renju/core';
import type { Store } from '../db.ts';
import { EmailCodes, normalizeEmail } from './codes.ts';
import { createGuestAccountProvider, hashKey } from './guest.ts';
import { SYNC_LIMITS, type SyncItem } from './loginStore.ts';
import type { SendMail } from './mail.ts';
import type { AccountProvider } from './provider.ts';

export type JsonFn = (res: ServerResponse, status: number, body: unknown, headers?: Record<string, string>) => void;
export type ReadBodyFn = (req: IncomingMessage, limit?: number) => Promise<unknown>;

/** 钥匙也放一份在 HttpOnly Cookie 里：浏览器清掉网页存的东西（苹果 Safari 7 天没来就清）后，凭它认回原来的账号 */
const COOKIE = 'renju_key';
function keyCookie(req: IncomingMessage, key: string): Record<string, string> {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return { 'set-cookie': `${COOKIE}=${key}; Path=/api/account; HttpOnly; SameSite=Lax; Max-Age=${key ? 400 * 86400 : 0}${secure}` };
}

/** 设备叫什么，比如「iPhone · 微信」 */
export function deviceName(ua = ''): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? '安卓' : /Macintosh/.test(ua) ? 'Mac' : '电脑';
  const app = /RenjuApp/.test(ua) ? 'App' : /MicroMessenger/.test(ua) ? '微信' : /Edg/.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '浏览器';
  return `${os} · ${app}`;
}

const BAD_CODE = '验证码不对或过期了';

function syncItems(v: unknown): SyncItem[] | null {
  if (!Array.isArray(v) || v.length > 1000) return null;
  const ok = v.every((x: Partial<SyncItem> | null) => !!x && typeof x.kind === 'string' && Object.hasOwn(SYNC_LIMITS, x.kind) && typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 100 && Number.isSafeInteger(x.updatedAt) && typeof x.data === 'object');
  return ok ? (v as SyncItem[]) : null;
}

export class AccountService {
  readonly provider: AccountProvider;
  private readonly store: Store;

  private readonly codes: EmailCodes | null;

  /** mail 是 null（没配发信邮箱）时不能绑邮箱，只有游客 */
  constructor(store: Store, mail: SendMail | null = null) {
    this.store = store;
    this.codes = mail ? new EmailCodes(mail) : null;
    this.provider = createGuestAccountProvider(store);
  }

  /** 从请求头校验身份（x-user-id + x-device-key） */
  authUserId(req: IncomingMessage): string | null {
    const uid = req.headers['x-user-id'];
    const key = req.headers['x-device-key'];
    if (typeof uid !== 'string' || typeof key !== 'string') return null;
    if (!this.provider.verify(uid, key)) return null;
    return uid;
  }

  /** WebSocket hello 校验：如果传了 key 必须匹配；如果账号已注册设备钥匙也必须提供正确 key */
  verifyWsHello(userId: string, key?: string): boolean {
    if (key !== undefined && key !== '') return this.provider.verify(userId, key);
    if (this.provider.hasDeviceKey(userId)) return false;
    return true;
  }

  async handle(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    ip: string,
    json: JsonFn,
    readBody: ReadBodyFn,
  ): Promise<boolean> {
    if (req.method === 'GET' && url.pathname === '/api/account/config') {
      json(res, 200, { email: !!this.codes });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/account/register') {
      const body = (await readBody(req)) as { userId?: unknown; key?: unknown };
      const requested = typeof body?.userId === 'string' ? body.userId : undefined;
      const old = /(?:^|;\s*)renju_key=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      const oldId = old ? this.store.findAccountByIdentity('device', hashKey(old)) : null;
      const known = oldId && this.provider.verify(oldId, old!) ? this.store.getAccount(oldId) : null;
      const result = known ? { userId: known.id, key: old!, nickname: known.nickname, avatar: known.avatar } : this.provider.register(requested, typeof body?.key === 'string' ? body.key : undefined);
      this.store.login.nameDevice(hashKey(result.key), deviceName(req.headers['user-agent']));
      json(res, 200, { ...result, email: this.store.login.emailOf(result.userId) }, keyCookie(req, result.key));
      return true;
    }

    if (await this.handleBound(req, res, url, ip, json, readBody)) return true;

    if (req.method === 'POST' && url.pathname === '/api/account/profile') {
      const uid = this.authUserId(req);
      if (!uid) {
        json(res, 401, { error: 'auth' });
        return true;
      }
      const body = (await readBody(req)) as { nickname?: unknown; avatar?: unknown };
      const nick = body.nickname !== undefined ? sanitizeNickname(body.nickname) ?? undefined : undefined;
      const avatar = body.avatar !== undefined ? sanitizeAvatar(body.avatar) : undefined;
      const updated = this.provider.updateProfile(uid, nick, avatar);
      if (!updated) {
        json(res, 404, { error: 'not-found' });
        return true;
      }
      json(res, 200, updated);
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/me/stats') {
      const uid = this.authUserId(req);
      if (!uid) {
        json(res, 401, { error: 'auth' });
        return true;
      }
      json(res, 200, this.store.getPlayerStats(uid));
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/api/me/games') {
      const uid = this.authUserId(req);
      if (!uid) {
        json(res, 401, { error: 'auth' });
        return true;
      }
      const beforeParam = url.searchParams.get('before');
      const before = beforeParam && /^\d+$/.test(beforeParam) ? Number(beforeParam) : undefined;
      const limitParam = Number(url.searchParams.get('limit') ?? 20);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(50, Math.floor(limitParam)) : 20;
      const games = this.store.listPlayerGames(uid, { before, limit });
      json(res, 200, { games });
      return true;
    }

    return false;
  }

  /** 绑邮箱、设备、同步 */
  private async handleBound(req: IncomingMessage, res: ServerResponse, url: URL, ip: string, json: JsonFn, readBody: ReadBodyFn): Promise<boolean> {
    const at = `${req.method} ${url.pathname}`;
    const login = this.store.login;
    const bad = (error: string, status = 400) => (json(res, status, { error }), true);

    if (at === 'POST /api/account/code') {
      const email = normalizeEmail(((await readBody(req)) as { email?: unknown }).email);
      if (!this.codes) return bad('还不能绑邮箱', 404);
      if (!email) return bad('邮箱地址不对');
      const err = await this.codes.send(email, ip);
      if (err) return bad(err, 429);
      json(res, 200, { ok: true });
      return true;
    }

    const mine = ['GET /api/account/me', 'GET /api/account/devices', 'POST /api/account/devices/out', 'POST /api/account/logout', 'POST /api/account/email', 'POST /api/account/bind', 'POST /api/me/sync'];
    if (!mine.includes(at)) return false;
    const uid = this.authUserId(req);
    if (!uid) {
      const key = req.headers['x-device-key'];
      return bad(typeof key === 'string' && this.store.findAccountByIdentity('device-out', hashKey(key)) ? 'signed-out' : 'auth', 401);
    }
    const key = req.headers['x-device-key'] as string;
    const here = hashKey(key);

    switch (at) {
      case 'GET /api/account/me': {
        const acc = this.store.getAccount(uid)!;
        login.nameDevice(here, deviceName(req.headers['user-agent']));
        json(res, 200, { userId: uid, nickname: acc.nickname, avatar: acc.avatar, email: login.emailOf(uid) }, keyCookie(req, key));
        return true;
      }
      case 'GET /api/account/devices':
        json(res, 200, { devices: login.devices(uid).map((d) => ({ id: d.value.slice(0, 16), name: d.name || '以前的设备', lastUsed: d.lastUsed, here: d.value === here })) });
        return true;
      case 'POST /api/account/devices/out': {
        const { id } = (await readBody(req)) as { id?: unknown };
        if (id === undefined) login.signOutOthers(uid, here);
        else for (const d of login.devices(uid)) if (d.value.slice(0, 16) === id) login.signOut(uid, d.value);
        json(res, 200, { ok: true });
        return true;
      }
      case 'POST /api/account/logout':
        login.signOut(uid, here);
        json(res, 200, { ok: true }, keyCookie(req, ''));
        return true;
      case 'POST /api/account/email': {
        const body = (await readBody(req)) as { code?: unknown; email?: unknown; newCode?: unknown };
        const old = login.emailOf(uid);
        const next = normalizeEmail(body.email);
        if (!this.codes || !old) return bad('先绑邮箱');
        if (!next) return bad('邮箱地址不对');
        if (next === old) return bad('就是现在这个邮箱');
        if (!this.codes.check(old, body.code, true)) return bad(`旧邮箱的${BAD_CODE}`, 401);
        if (!this.codes.check(next, body.newCode)) return bad(`新邮箱的${BAD_CODE}`, 401);
        this.codes.check(old, body.code);
        // 两个验证码都对了才说新邮箱有没有人用，不然谁都能拿来查邮箱
        if (this.store.findAccountByIdentity('email', next)) return bad('这个邮箱已经绑了别的账号');
        login.setEmail(uid, next);
        json(res, 200, { email: next });
        return true;
      }
      // 绑邮箱：没人用过就绑在自己账号上；绑在别的账号上时，这台设备的账号并进那个账号，钥匙不变
      case 'POST /api/account/bind': {
        const body = (await readBody(req)) as { email?: unknown; code?: unknown };
        const email = normalizeEmail(body.email);
        if (!this.codes) return bad('还不能绑邮箱', 404);
        if (!email) return bad('邮箱地址不对');
        if (login.emailOf(uid)) return bad('已经绑过邮箱了');
        if (!this.codes.check(email, body.code)) return bad(BAD_CODE, 401);
        const old = this.store.findAccountByIdentity('email', email);
        if (old) login.merge(uid, old);
        else login.setEmail(uid, email);
        const acc = this.store.getAccount(old ?? uid)!;
        json(res, 200, { userId: acc.id, nickname: acc.nickname, avatar: acc.avatar, email, merged: !!old });
        return true;
      }
      default: {
        if (!login.emailOf(uid)) return bad('先绑邮箱', 403);
        const body = (await readBody(req, 512 * 1024)) as { since?: unknown; items?: unknown };
        const items = syncItems(body.items ?? []);
        if (!items) return bad('格式不对');
        json(res, 200, login.sync(uid, Number.isSafeInteger(body.since) ? (body.since as number) : 0, items));
        return true;
      }
    }
  }
}
