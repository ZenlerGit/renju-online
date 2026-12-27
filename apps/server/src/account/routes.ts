import type { IncomingMessage, ServerResponse } from 'node:http';
import { ACCOUNT_PLANS, DEFAULT_SITE_CONFIG, sanitizeAvatar, sanitizeNickname, type AccountPlan, type LoginMethod } from '@renju/core';
import type { Store } from '../db.ts';
import { hashPassword, verifyPassword } from '../admin.ts';
import { RateLimiter } from '../ratelimit.ts';
import { EmailCodes, normalizeEmail } from './codes.ts';
import { createGuestAccountProvider, generateKey, hashKey } from './guest.ts';
import { nameKey, SYNC_LIMITS, type SyncItem } from './loginStore.ts';
import type { SendMail } from './mail.ts';
import type { AccountProvider } from './provider.ts';
import { LoginTickets } from './tickets.ts';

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

const PASSWORD_MIN = 8;
const validPassword = (v: unknown): v is string => typeof v === 'string' && v.length >= PASSWORD_MIN && v.length <= 100;
const BAD_CODE = '验证码不对或过期了';
const BAD_TICKET = '这个码不对或过期了，让新设备换一个';
const TAKEN = '这个名字有人用了';

function syncItems(v: unknown): SyncItem[] | null {
  if (!Array.isArray(v) || v.length > 1000) return null;
  const ok = v.every((x: Partial<SyncItem> | null) => !!x && typeof x.kind === 'string' && Object.hasOwn(SYNC_LIMITS, x.kind) && typeof x.id === 'string' && x.id.length > 0 && x.id.length <= 100 && Number.isSafeInteger(x.updatedAt) && typeof x.data === 'object');
  return ok ? (v as SyncItem[]) : null;
}

export class AccountService {
  readonly provider: AccountProvider;
  private readonly store: Store;

  private readonly codes: EmailCodes | null;
  private readonly tries = new RateLimiter(10, 15 * 60_000);
  private readonly tickets = new LoginTickets();
  private readonly newTickets = new RateLimiter(60, 60 * 60_000);
  private readonly plan: () => AccountPlan;

  /** mail 是 null（没配发信邮箱）时没有邮箱登录；plan 是后台选的账号方案 */
  constructor(store: Store, mail: SendMail | null = null, plan: () => AccountPlan = () => DEFAULT_SITE_CONFIG.account.plan) {
    this.store = store;
    this.plan = plan;
    this.codes = mail ? new EmailCodes(mail) : null;
    this.provider = createGuestAccountProvider(store);
  }

  /** 现在能用的登录方式 */
  private methods(): LoginMethod[] {
    return ACCOUNT_PLANS[this.plan()].methods.filter((m) => m !== 'email' || !!this.codes);
  }

  /** 「我的」里显示的登录身份：邮箱、名字，或「已登录」；游客是 null */
  private loginLabel(id: string): string | null {
    const login = this.store.login;
    if (!login.isMember(id)) return null;
    return login.emailOf(id) ?? (login.ownsName(id) ? this.store.getAccount(id)!.nickname : '已登录');
  }

  /** 进房间显示的名字：名字归了别人的，后面加数字 */
  shownName(userId: string, nickname: string): string {
    if (!this.methods().includes('name')) return nickname;
    const owner = this.store.login.nameOwner(nickname);
    return owner && owner !== userId ? this.store.login.freeNames(nickname, 1)[0]! : nickname;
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
      json(res, 200, { methods: this.methods() });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/account/register') {
      const body = (await readBody(req)) as { userId?: unknown };
      const requested = typeof body?.userId === 'string' ? body.userId : undefined;
      const old = /(?:^|;\s*)renju_key=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
      const oldId = old ? this.store.findAccountByIdentity('device', hashKey(old)) : null;
      const known = oldId && this.provider.verify(oldId, old!) ? this.store.getAccount(oldId) : null;
      const result = known ? { userId: known.id, key: old!, nickname: known.nickname, avatar: known.avatar } : this.provider.register(requested);
      this.store.login.nameDevice(hashKey(result.key), deviceName(req.headers['user-agent']));
      json(res, 200, { ...result, login: this.loginLabel(result.userId) }, keyCookie(req, result.key));
      return true;
    }

    if (await this.handleLogin(req, res, url, ip, json, readBody)) return true;

    if (req.method === 'POST' && url.pathname === '/api/account/profile') {
      const uid = this.authUserId(req);
      if (!uid) {
        json(res, 401, { error: 'auth' });
        return true;
      }
      const body = (await readBody(req)) as { nickname?: unknown; avatar?: unknown };
      const nick = body.nickname !== undefined ? sanitizeNickname(body.nickname) ?? undefined : undefined;
      const avatar = body.avatar !== undefined ? sanitizeAvatar(body.avatar) : undefined;
      const login = this.store.login;
      if (nick !== undefined && (this.methods().includes('name') || login.ownsName(uid))) {
        const owner = login.nameOwner(nick);
        if (owner && owner !== uid) {
          json(res, 409, { error: TAKEN, suggest: login.freeNames(nick) });
          return true;
        }
        if (login.ownsName(uid)) login.claimName(uid, nick);
      }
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

  /** 给这台设备发一把账号 id 的钥匙，登录就算好了 */
  private signInHere(req: IncomingMessage, res: ServerResponse, json: JsonFn, id: string, created = false): string {
    const key = generateKey();
    const value = hashKey(key);
    const now = Date.now();
    const login = this.store.login;
    this.store.addIdentity({ kind: 'device', value, accountId: id, createdAt: now, lastUsed: now });
    login.nameDevice(value, deviceName(req.headers['user-agent']));
    if (this.authUserId(req) === id) login.signOut(id, hashKey(req.headers['x-device-key'] as string));
    const acc = this.store.getAccount(id)!;
    json(res, 200, { userId: id, key, nickname: acc.nickname, avatar: acc.avatar, login: this.loginLabel(id), created }, keyCookie(req, key));
    return value;
  }

  /** 登录、设备、同步 */
  private async handleLogin(req: IncomingMessage, res: ServerResponse, url: URL, ip: string, json: JsonFn, readBody: ReadBodyFn): Promise<boolean> {
    const at = `${req.method} ${url.pathname}`;
    const login = this.store.login;
    const bad = (error: string, status = 400) => (json(res, status, { error }), true);

    if (at === 'POST /api/account/code') {
      const email = normalizeEmail(((await readBody(req)) as { email?: unknown }).email);
      if (!this.codes) return bad('还不能用邮箱登录', 404);
      if (!email) return bad('邮箱地址不对');
      const err = await this.codes.send(email, ip);
      if (err) return bad(err, 429);
      json(res, 200, { ok: true });
      return true;
    }

    // 新设备要登录：发一张票，页面显示二维码和 8 位码
    if (at === 'POST /api/account/ticket') {
      if (!this.methods().includes('scan')) return bad('还不能扫码登录', 404);
      const t = this.newTickets.hit(ip) ? this.tickets.create(deviceName(req.headers['user-agent'])) : null;
      if (!t) return bad('换得太多了，过一会再试', 429);
      json(res, 200, t);
      return true;
    }
    if (at === 'POST /api/account/ticket/take') {
      const got = this.tickets.take(((await readBody(req)) as { ticket?: unknown }).ticket);
      if (typeof got === 'string') json(res, 200, { state: got });
      else this.signInHere(req, res, json, got.accountId);
      return true;
    }

    // 验证码登录；只有密码是密码登录（邮箱或名字）；验证码和密码都有是设新密码，其他设备要重新登录
    if (at === 'POST /api/account/login') {
      const body = (await readBody(req)) as { email?: unknown; name?: unknown; code?: unknown; password?: unknown };
      if (body.name !== undefined) {
        if (!this.methods().includes('name')) return bad('还不能用名字登录', 404);
        const name = sanitizeNickname(body.name) ?? '';
        if (!this.tries.hit(`ip:${ip}`) || !this.tries.hit(`name:${nameKey(name)}`)) return bad('试得太多了，15 分钟后再试', 429);
        const owner = login.nameOwner(name);
        const pw = typeof body.password === 'string' ? body.password.slice(0, 100) : '';
        if (!owner || !verifyPassword(pw, login.passwordOf(owner) ?? undefined)) return bad('名字或密码不对', 401);
        this.signInHere(req, res, json, owner);
        return true;
      }
      const email = normalizeEmail(body.email);
      if (!this.codes) return bad('还不能用邮箱登录', 404);
      if (!email) return bad('邮箱地址不对');
      let id = this.store.findAccountByIdentity('email', email);
      let created = false;
      if (body.code !== undefined) {
        if (body.password !== undefined && !validPassword(body.password)) return bad(`密码至少 ${PASSWORD_MIN} 位`);
        if (!this.codes.check(email, body.code)) return bad(BAD_CODE, 401);
        if (!id) {
          // 新邮箱：现在的游客账号直接变成它的账号
          const guest = this.authUserId(req);
          id = guest && !login.isMember(guest) ? guest : this.provider.register().userId;
          login.setEmail(id, email);
          created = true;
        }
      } else {
        if (!this.tries.hit(`ip:${ip}`) || !this.tries.hit(email)) return bad('试得太多了，15 分钟后再试，或用验证码登录', 429);
        const pw = typeof body.password === 'string' ? body.password.slice(0, 100) : '';
        if (!id || !verifyPassword(pw, login.passwordOf(id) ?? undefined)) return bad('邮箱或密码不对', 401);
      }
      const here = this.signInHere(req, res, json, id, created);
      if (body.code !== undefined && validPassword(body.password)) {
        login.setPassword(id, hashPassword(body.password));
        login.signOutOthers(id, here);
      }
      return true;
    }

    const mine = ['GET /api/account/me', 'GET /api/account/devices', 'POST /api/account/devices/out', 'POST /api/account/logout', 'POST /api/account/email', 'POST /api/account/name', 'POST /api/account/ticket/look', 'POST /api/account/ticket/ok', 'POST /api/account/merge', 'POST /api/me/sync'];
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
        json(res, 200, { userId: uid, nickname: acc.nickname, avatar: acc.avatar, login: this.loginLabel(uid), email: login.emailOf(uid), ownsName: login.ownsName(uid), hasPassword: !!login.passwordOf(uid), methods: this.methods() }, keyCookie(req, key));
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
        if (!this.codes || !login.isMember(uid)) return bad('先登录');
        if (!next) return bad('邮箱地址不对');
        if (this.store.findAccountByIdentity('email', next)) return bad('这个邮箱已经有账号了');
        if (old && !this.codes.check(old, body.code, true)) return bad(`旧邮箱的${BAD_CODE}`, 401);
        if (!this.codes.check(next, body.newCode)) return bad(`新邮箱的${BAD_CODE}`, 401);
        if (old) this.codes.check(old, body.code);
        login.setEmail(uid, next);
        json(res, 200, { email: next });
        return true;
      }
      // 给名字设密码（或改密码）：名字归这个账号，其他设备要重新登录
      case 'POST /api/account/name': {
        const body = (await readBody(req)) as { name?: unknown; password?: unknown };
        const name = sanitizeNickname(body.name);
        if (!this.methods().includes('name')) return bad('还不能用名字登录', 404);
        if (!name) return bad('名字不对');
        if (!validPassword(body.password)) return bad(`密码至少 ${PASSWORD_MIN} 位`);
        if (!login.claimName(uid, name)) {
          json(res, 409, { error: TAKEN, suggest: login.freeNames(name) });
          return true;
        }
        this.provider.updateProfile(uid, name);
        login.setPassword(uid, hashPassword(body.password));
        login.signOutOthers(uid, here);
        json(res, 200, { nickname: name, login: this.loginLabel(uid) });
        return true;
      }
      // 登录着的设备看是哪台要登录，再点同意
      case 'POST /api/account/ticket/look':
      case 'POST /api/account/ticket/ok': {
        const { code } = (await readBody(req)) as { code?: unknown };
        if (!this.methods().includes('scan')) return bad('还不能扫码登录', 404);
        const device = this.tickets.deviceOf(code);
        if (!device && !this.tries.hit(`ticket:${ip}`)) return bad('试得太多了，15 分钟后再试', 429);
        if (!device) return bad(BAD_TICKET, 404);
        if (at === 'POST /api/account/ticket/ok') {
          login.setLinked(uid);
          this.tickets.approve(code, uid);
        }
        json(res, 200, { device, login: this.loginLabel(uid) });
        return true;
      }
      // 把这台设备登录前的游客并进来：要拿得出游客的钥匙，登录过的账号不能并
      case 'POST /api/account/merge': {
        const body = (await readBody(req)) as { userId?: unknown; key?: unknown };
        const from = typeof body.userId === 'string' ? body.userId : '';
        if (!login.isMember(uid) || from === uid || typeof body.key !== 'string' || !this.provider.verify(from, body.key) || login.isMember(from)) return bad('合不了');
        login.merge(from, uid);
        json(res, 200, { ok: true });
        return true;
      }
      default: {
        if (!login.isMember(uid)) return bad('先登录', 403);
        const body = (await readBody(req, 512 * 1024)) as { since?: unknown; items?: unknown };
        const items = syncItems(body.items ?? []);
        if (!items) return bad('格式不对');
        json(res, 200, login.sync(uid, Number.isSafeInteger(body.since) ? (body.since as number) : 0, items));
        return true;
      }
    }
  }
}
