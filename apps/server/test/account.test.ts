import { describe, expect, it } from 'vitest';
import { Store } from '../src/db.ts';
import { createGuestAccountProvider } from '../src/account/guest.ts';
import { defaultConfig } from '@renju/core';

const DEFAULT_GAME_CONFIG = defaultConfig();

describe('guest account provider & player games', () => {
  it('reuses unregistered userId on first register and issues new id on second register', () => {
    const store = new Store(':memory:');
    const provider = createGuestAccountProvider(store);

    const legacyId = 'legacy-user-1234';
    const first = provider.register(legacyId);
    expect(first.userId).toBe(legacyId);
    expect(first.key.length).toBeGreaterThan(20);
    expect(provider.verify(first.userId, first.key)).toBe(true);
    expect(provider.verify(first.userId, 'wrong-key')).toBe(false);

    // 同一 id 已被注册并绑定设备钥匙，再次注册拿到新 id
    const second = provider.register(legacyId);
    expect(second.userId).not.toBe(legacyId);
    expect(provider.verify(second.userId, second.key)).toBe(true);
  });

  it('注册的回信没收到，带着同一把钥匙再来还是原来的编号；别人的钥匙不行', () => {
    const provider = createGuestAccountProvider(new Store(':memory:'));
    const key = 'k'.repeat(64);
    const first = provider.register('player-a-123456', key);
    expect(first.key).toBe(key);
    expect(provider.register('player-a-123456', key)).toMatchObject({ userId: 'player-a-123456', key });
    expect(provider.register('player-a-123456', 'x'.repeat(64)).userId).not.toBe('player-a-123456');
    const other = provider.register('player-b-123456', key);
    expect(other.key).not.toBe(key);
    expect(provider.verify('player-b-123456', other.key)).toBe(true);
  });

  it('默认名不盖掉自己写的名字，自己改名照常', () => {
    const provider = createGuestAccountProvider(new Store(':memory:'));
    const { userId } = provider.register('player-a-123456');
    const set = (n: string) => provider.updateProfile(userId, n)?.nickname;
    expect(set('淡定熊猫27')).toBe('淡定熊猫27');
    expect(set('老张')).toBe('老张');
    expect(set('快乐企鹅33')).toBe('老张');
    expect(set('老张二')).toBe('老张二');
  });

  it('updates profile and queries only own seated games and stats', () => {
    const store = new Store(':memory:');
    const provider = createGuestAccountProvider(store);
    const a = provider.register('player-a-123456');
    const b = provider.register('player-b-123456');

    const updated = provider.updateProfile(a.userId, '阿棋', '🐼');
    expect(updated).toEqual({ userId: a.userId, nickname: '阿棋', avatar: '🐼' });

    // 插入两局：A 赢一局，B 对机器人赢一局（A 不在场）
    store.saveGame({
      id: 'g1',
      roomId: '100001',
      number: 1,
      config: DEFAULT_GAME_CONFIG,
      roster: [[a.userId], [b.userId]],
      nicknames: { [a.userId]: '阿棋', [b.userId]: '阿强' },
      actions: [],
      result: { kind: 'win', winner: 0, reason: 'five' },
      startedAt: 1000,
      endedAt: 2000,
    });
    store.saveGame({
      id: 'g2',
      roomId: '100002',
      number: 1,
      config: DEFAULT_GAME_CONFIG,
      roster: [[b.userId], ['bot:mid']],
      nicknames: { [b.userId]: '阿强', 'bot:mid': '机器人（中等）' },
      actions: [],
      result: { kind: 'win', winner: 0, reason: 'resign' },
      startedAt: 3000,
      endedAt: 4000,
    });
    // 纯机器人局不应出现在任何真人战绩里
    store.saveGame({
      id: 'g3',
      roomId: '100003',
      number: 1,
      config: DEFAULT_GAME_CONFIG,
      roster: [['bot:a'], ['bot:b']],
      nicknames: { 'bot:a': '甲', 'bot:b': '乙' },
      actions: [],
      result: { kind: 'win', winner: 0, reason: 'five' },
      startedAt: 5000,
      endedAt: 6000,
    });

    expect(store.getPlayerStats(a.userId)).toEqual({ total: 1, wins: 1, losses: 0, draws: 0 });
    expect(store.getPlayerStats(b.userId)).toEqual({ total: 2, wins: 1, losses: 1, draws: 0 });

    const aGames = store.listPlayerGames(a.userId);
    expect(aGames.map((g) => g.id)).toEqual(['g1']);
    expect(aGames[0]?.opponents).toEqual(['阿强']);

    const bPage1 = store.listPlayerGames(b.userId, { limit: 1 });
    expect(bPage1.map((g) => g.id)).toEqual(['g2']);
    const bPage2 = store.listPlayerGames(b.userId, { before: bPage1[0]!.startedAt, limit: 1 });
    expect(bPage2.map((g) => g.id)).toEqual(['g1']);
  });
});
