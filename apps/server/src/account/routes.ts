import type { IncomingMessage, ServerResponse } from 'node:http';
import { sanitizeAvatar, sanitizeNickname } from '@renju/core';
import type { Store } from '../db.ts';
import { ACCOUNT_MODE } from './config.ts';
import { createGuestAccountProvider } from './guest.ts';
import type { AccountProvider } from './provider.ts';

export type JsonFn = (res: ServerResponse, status: number, body: unknown, headers?: Record<string, string>) => void;
export type ReadBodyFn = (req: IncomingMessage, limit?: number) => Promise<unknown>;

export class AccountService {
  readonly provider: AccountProvider;
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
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
    json: JsonFn,
    readBody: ReadBodyFn,
  ): Promise<boolean> {
    if (req.method === 'GET' && url.pathname === '/api/account/config') {
      json(res, 200, { mode: ACCOUNT_MODE, methods: this.provider.methods() });
      return true;
    }

    if (req.method === 'POST' && url.pathname === '/api/account/register') {
      const body = (await readBody(req)) as { userId?: unknown };
      const requested = typeof body?.userId === 'string' ? body.userId : undefined;
      const result = this.provider.register(requested);
      json(res, 200, result);
      return true;
    }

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
}
