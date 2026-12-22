import { sanitizeAvatar, sanitizeNickname } from '@renju/core';
import type { Store } from '../db.ts';
import { readJson, Refuse, router, send, type Ctx } from '../http.ts';
import { ACCOUNT_MODE } from './config.ts';
import { createGuestAccountProvider } from './guest.ts';
import type { AccountProvider } from './provider.ts';

export class AccountService {
  readonly provider: AccountProvider;
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    this.provider = createGuestAccountProvider(store);
  }

  /** 从请求头校验身份（x-user-id + x-device-key） */
  authUserId(c: Ctx): string | null {
    const uid = c.req.header('x-user-id');
    const key = c.req.header('x-device-key');
    return uid !== undefined && key !== undefined && this.provider.verify(uid, key) ? uid : null;
  }

  /** WebSocket hello 校验：如果传了 key 必须匹配；如果账号已注册设备钥匙也必须提供正确 key */
  verifyWsHello(userId: string, key?: string): boolean {
    if (key !== undefined && key !== '') return this.provider.verify(userId, key);
    if (this.provider.hasDeviceKey(userId)) return false;
    return true;
  }

  routes() {
    const r = router();
    const need = (c: Ctx): string => {
      const uid = this.authUserId(c);
      if (!uid) throw new Refuse(401, 'auth');
      return uid;
    };

    r.get('/api/account/config', (c) => send(c, 200, { mode: ACCOUNT_MODE, methods: this.provider.methods() }));

    r.post('/api/account/register', async (c) => {
      const body = (await readJson(c)) as { userId?: unknown };
      return send(c, 200, this.provider.register(typeof body?.userId === 'string' ? body.userId : undefined));
    });

    r.post('/api/account/profile', async (c) => {
      const uid = need(c);
      const body = (await readJson(c)) as { nickname?: unknown; avatar?: unknown };
      const nick = body.nickname !== undefined ? sanitizeNickname(body.nickname) ?? undefined : undefined;
      const avatar = body.avatar !== undefined ? sanitizeAvatar(body.avatar) : undefined;
      const updated = this.provider.updateProfile(uid, nick, avatar);
      return updated ? send(c, 200, updated) : send(c, 404, { error: 'not-found' });
    });

    r.get('/api/me/stats', (c) => send(c, 200, this.store.getPlayerStats(need(c))));

    r.get('/api/me/games', (c) => {
      const uid = need(c);
      const beforeParam = c.req.query('before');
      const before = beforeParam && /^\d+$/.test(beforeParam) ? Number(beforeParam) : undefined;
      const limitParam = Number(c.req.query('limit') ?? 20);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(50, Math.floor(limitParam)) : 20;
      return send(c, 200, { games: this.store.listPlayerGames(uid, { before, limit }) });
    });

    return r;
  }
}
