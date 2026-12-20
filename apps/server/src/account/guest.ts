import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Store } from '../db.ts';
import type { AccountProfile, AccountProvider, RegisterResult } from './provider.ts';

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

function generateKey(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * 第一套「游客」账号实现：
 * - 新设备打开网页自动注册，发一把设备钥匙（服务器只存 SHA-256）；
 * - 已有老 userId 且还没注册过账号的，沿用同一个 userId（老对局记录不断）。
 * 按用户 12-21 决定，不做换设备登录码、扫码登录和合并账号。
 */
export function createGuestAccountProvider(store: Store): AccountProvider {
  return {
    methods() {
      return ['device'];
    },

    register(requestedUserId?: string): RegisterResult {
      const now = Date.now();
      const validReq = typeof requestedUserId === 'string' && /^[\w-]{8,64}$/.test(requestedUserId) ? requestedUserId : null;
      const canReuse = validReq !== null && !store.hasAccount(validReq) && !store.accountHasIdentityKind(validReq, 'device');
      const userId = canReuse ? validReq! : randomUUID();
      const key = generateKey();
      const keyHash = hashKey(key);

      store.createAccount({
        id: userId,
        nickname: '棋手',
        avatar: '',
        createdAt: now,
        lastSeen: now,
      });
      store.addIdentity({
        kind: 'device',
        value: keyHash,
        accountId: userId,
        createdAt: now,
        lastUsed: now,
      });

      return { userId, key, nickname: '棋手', avatar: '' };
    },

    verify(userId: string, key: string): boolean {
      if (!userId || !key) return false;
      const keyHash = hashKey(key);
      const id = store.findAccountByIdentity('device', keyHash);
      if (!id || id !== userId) return false;
      store.touchIdentity('device', keyHash, Date.now());
      return true;
    },

    hasDeviceKey(userId: string): boolean {
      return store.accountHasIdentityKind(userId, 'device');
    },

    updateProfile(userId: string, nickname?: string, avatar?: string): AccountProfile | null {
      const acc = store.getAccount(userId);
      if (!acc) return null;
      const nextNick = nickname !== undefined ? nickname : acc.nickname;
      const nextAvatar = avatar !== undefined ? avatar : acc.avatar;
      store.updateAccountProfile(userId, nextNick, nextAvatar, Date.now());
      return { userId, nickname: nextNick, avatar: nextAvatar };
    },
  };
}
