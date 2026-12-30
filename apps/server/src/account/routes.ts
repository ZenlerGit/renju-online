import type { IncomingMessage } from 'node:http';
import { sanitizeAvatar, sanitizeNickname } from '@renju/core';
import type { Store } from '../db.ts';
import { clientIp, readJson, Refuse, router, send, type Ctx } from '../http.ts';
import { EmailCodes, normalizeEmail } from './codes.ts';
import { createGuestAccountProvider, hashKey } from './guest.ts';
import { SYNC_LIMITS, type SyncItem } from './loginStore.ts';
import { NO_MAIL, type Mail } from './mail.ts';
import type { AccountProvider } from './provider.ts';

/** 钥匙也放一份在 HttpOnly Cookie 里：浏览器清掉网页存的东西（苹果 Safari 7 天没来就清）后，凭它认回原来的账号 */
const COOKIE = 'renju_key';
function keyCookie(c: Ctx, key: string): Record<string, string> {
  const secure = c.req.header('x-forwarded-proto') === 'https' ? '; Secure' : '';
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

  private readonly codes: EmailCodes;
  private readonly mail: Mail;

  /** 没配发件邮箱时不能绑邮箱，只有游客 */
  constructor(store: Store, mail: Mail = NO_MAIL) {
    this.store = store;
    this.mail = mail;
    this.codes = new EmailCodes(mail.send);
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

  /** 账号的接口：/api/account/* 和 /api/me 下的战绩、对局、同步 */
  routes() {
    const r = router();
    const login = this.store.login;
    const bad = (c: Ctx, error: string, status = 400) => send(c, status, { error });
    const ua = (c: Ctx) => c.req.header('user-agent');

    r.get('/api/account/config', (c) => send(c, 200, { email: this.mail.ready() }));

    r.post('/api/account/register', async (c) => {
      const body = (await readJson(c)) as { userId?: unknown; key?: unknown };
      const requested = typeof body?.userId === 'string' ? body.userId : undefined;
      const old = /(?:^|;\s*)renju_key=([\w-]+)/.exec(c.req.header('cookie') ?? '')?.[1];
      const oldId = old ? this.store.findAccountByIdentity('device', hashKey(old)) : null;
      const known = oldId && this.provider.verify(oldId, old!) ? this.store.getAccount(oldId) : null;
      const result = known ? { userId: known.id, key: old!, nickname: known.nickname, avatar: known.avatar } : this.provider.register(requested, typeof body?.key === 'string' ? body.key : undefined);
      login.nameDevice(hashKey(result.key), deviceName(ua(c)));
      return send(c, 200, { ...result, email: login.emailOf(result.userId) }, keyCookie(c, result.key));
    });

    r.post('/api/account/code', async (c) => {
      const email = normalizeEmail(((await readJson(c)) as { email?: unknown }).email);
      if (!this.mail.ready()) return bad(c, '还不能绑邮箱', 404);
      if (!email) return bad(c, '邮箱地址不对');
      const err = await this.codes.send(email, clientIp(c));
      if (err) return bad(c, err, 429);
      return send(c, 200, { ok: true });
    });

    r.get('/api/account/me', (c) => {
      const { uid, key, here } = this.signedIn(c);
      const acc = this.store.getAccount(uid)!;
      login.nameDevice(here, deviceName(ua(c)));
      return send(c, 200, { userId: uid, nickname: acc.nickname, avatar: acc.avatar, email: login.emailOf(uid) }, keyCookie(c, key));
    });
    r.get('/api/account/devices', (c) => {
      const { uid, here } = this.signedIn(c);
      return send(c, 200, { devices: login.devices(uid).map((d) => ({ id: d.value.slice(0, 16), name: d.name || '以前的设备', lastUsed: d.lastUsed, here: d.value === here })) });
    });
    r.post('/api/account/devices/out', async (c) => {
      const { uid, here } = this.signedIn(c);
      const { id } = (await readJson(c)) as { id?: unknown };
      if (id === undefined) login.signOutOthers(uid, here);
      else for (const d of login.devices(uid)) if (d.value.slice(0, 16) === id) login.signOut(uid, d.value);
      return send(c, 200, { ok: true });
    });
    r.post('/api/account/logout', (c) => {
      const { uid, here } = this.signedIn(c);
      login.signOut(uid, here);
      return send(c, 200, { ok: true }, keyCookie(c, ''));
    });
    r.post('/api/account/email', async (c) => {
      const { uid } = this.signedIn(c);
      const body = (await readJson(c)) as { code?: unknown; email?: unknown; newCode?: unknown };
      const old = login.emailOf(uid);
      const next = normalizeEmail(body.email);
      if (!this.mail.ready() || !old) return bad(c, '先绑邮箱');
      if (!next) return bad(c, '邮箱地址不对');
      if (next === old) return bad(c, '就是现在这个邮箱');
      if (!this.codes.check(old, body.code, true)) return bad(c, `旧邮箱的${BAD_CODE}`, 401);
      if (!this.codes.check(next, body.newCode)) return bad(c, `新邮箱的${BAD_CODE}`, 401);
      this.codes.check(old, body.code);
      // 两个验证码都对了才说新邮箱有没有人用，不然谁都能拿来查邮箱
      if (this.store.findAccountByIdentity('email', next)) return bad(c, '这个邮箱已经绑了别的账号');
      login.setEmail(uid, next);
      return send(c, 200, { email: next });
    });
    // 绑邮箱：没人用过就绑在自己账号上；绑在别的账号上时，这台设备的账号并进那个账号，钥匙不变
    r.post('/api/account/bind', async (c) => {
      const { uid } = this.signedIn(c);
      const body = (await readJson(c)) as { email?: unknown; code?: unknown };
      const email = normalizeEmail(body.email);
      if (!this.mail.ready()) return bad(c, '还不能绑邮箱', 404);
      if (!email) return bad(c, '邮箱地址不对');
      if (login.emailOf(uid)) return bad(c, '已经绑过邮箱了');
      if (!this.codes.check(email, body.code)) return bad(c, BAD_CODE, 401);
      const old = this.store.findAccountByIdentity('email', email);
      if (old) login.merge(uid, old);
      else login.setEmail(uid, email);
      const acc = this.store.getAccount(old ?? uid)!;
      return send(c, 200, { userId: acc.id, nickname: acc.nickname, avatar: acc.avatar, email, merged: !!old });
    });
    r.post('/api/me/sync', async (c) => {
      const { uid } = this.signedIn(c);
      if (!login.emailOf(uid)) return bad(c, '先绑邮箱', 403);
      const body = (await readJson(c, 512 * 1024)) as { since?: unknown; items?: unknown };
      const items = syncItems(body.items ?? []);
      if (!items) return bad(c, '格式不对');
      return send(c, 200, login.sync(uid, Number.isSafeInteger(body.since) ? (body.since as number) : 0, items));
    });

    r.post('/api/account/profile', async (c) => {
      const uid = this.authUserId(c.env.incoming);
      if (!uid) return bad(c, 'auth', 401);
      const body = (await readJson(c)) as { nickname?: unknown; avatar?: unknown };
      const nick = body.nickname !== undefined ? sanitizeNickname(body.nickname) ?? undefined : undefined;
      const avatar = body.avatar !== undefined ? sanitizeAvatar(body.avatar) : undefined;
      const updated = this.provider.updateProfile(uid, nick, avatar);
      return updated ? send(c, 200, updated) : bad(c, 'not-found', 404);
    });
    r.get('/api/me/stats', (c) => {
      const uid = this.authUserId(c.env.incoming);
      return uid ? send(c, 200, this.store.getPlayerStats(uid)) : bad(c, 'auth', 401);
    });
    r.get('/api/me/games', (c) => {
      const uid = this.authUserId(c.env.incoming);
      if (!uid) return bad(c, 'auth', 401);
      const beforeParam = c.req.query('before');
      const before = beforeParam && /^\d+$/.test(beforeParam) ? Number(beforeParam) : undefined;
      const limitParam = Number(c.req.query('limit') ?? 20);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(50, Math.floor(limitParam)) : 20;
      return send(c, 200, { games: this.store.listPlayerGames(uid, { before, limit }) });
    });
    return r;
  }

  /** 这台设备登着的账号；没登上抛 401，被别的设备退出的说 signed-out */
  private signedIn(c: Ctx): { uid: string; key: string; here: string } {
    const uid = this.authUserId(c.env.incoming);
    const key = c.req.header('x-device-key');
    if (!uid || !key) throw new Refuse(401, key && this.store.findAccountByIdentity('device-out', hashKey(key)) ? 'signed-out' : 'auth');
    return { uid, key, here: hashKey(key) };
  }
}
