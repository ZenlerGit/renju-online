import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isDefaultNickname } from '@renju/core';
import type { Store } from '../db.ts';
import type { AccountProfile, AccountProvider, RegisterResult } from './provider.ts';

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function generateKey(): string {
  return randomBytes(32).toString('base64url');
}

const IDLE_MS = 180 * 24 * 60 * 60_000;

/**
 * 第一套「游客」账号实现：
 * - 新设备打开网页自动注册，发一把设备钥匙（服务器只存 SHA-256）；
 * - 已有老 userId 且还没注册过账号的，沿用同一个 userId（老对局记录不断）。
 * 登录过邮箱的账号可以有多把钥匙，一台设备一把，180 天没用过的失效。
 */
export function createGuestAccountProvider(store: Store): AccountProvider {
  return {
    register(requestedUserId?: string, newKey?: string): RegisterResult {
      const known = requestedUserId && newKey && this.verify(requestedUserId, newKey) ? store.getAccount(requestedUserId) : null;
      if (known) return { userId: known.id, key: newKey!, nickname: known.nickname, avatar: known.avatar };
      const now = Date.now();
      const validReq = typeof requestedUserId === 'string' && /^[\w-]{8,64}$/.test(requestedUserId) ? requestedUserId : null;
      const canReuse = validReq !== null && !store.hasAccount(validReq) && !store.accountHasIdentityKind(validReq, 'device');
      const userId = canReuse ? validReq! : randomUUID();
      const usable = typeof newKey === 'string' && /^[\w-]{32,128}$/.test(newKey) && !store.login.keyUsed(hashKey(newKey));
      const key = usable ? newKey : generateKey();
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
      const now = Date.now();
      if (store.lastUsedOf('device', keyHash) < now - IDLE_MS && store.login.emailOf(userId)) {
        store.login.signOut(userId, keyHash);
        return false;
      }
      store.touchIdentity('device', keyHash, now);
      return true;
    },

    hasDeviceKey(userId: string): boolean {
      return store.hasAccount(userId);
    },

    updateProfile(userId: string, nickname?: string, avatar?: string): AccountProfile | null {
      const acc = store.getAccount(userId);
      if (!acc) return null;
      // 默认名不盖掉自己写的名字
      const keep = nickname === undefined || (isDefaultNickname(nickname) && !isDefaultNickname(acc.nickname));
      const nextNick = keep ? acc.nickname : nickname;
      const nextAvatar = avatar !== undefined ? avatar : acc.avatar;
      store.updateAccountProfile(userId, nextNick, nextAvatar, Date.now());
      return { userId, nickname: nextNick, avatar: nextAvatar };
    },
  };
}
