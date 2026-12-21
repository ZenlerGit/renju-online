import { describe, expect, it } from 'vitest';
import { MY_GAMES_LIMIT, studyKey, type MyGame } from '@renju/core';
import { createLocalStore, type StorageLike } from '../src/store/local.ts';
import { StoreFullError } from '../src/store/store.ts';

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
}

describe('myGames save/update/limit flow', () => {
  it('saves, updates analysis on same id, and enforces 200 limit', async () => {
    const mem = new MemoryStorage();
    const store = createLocalStore<MyGame>('renju.myGames', MY_GAMES_LIMIT, () => mem);
    const id = studyKey('renju', 'h8i9j10');

    await store.put({
      id,
      v: 1,
      title: '摆棋 · 3 手',
      rule: 'renju',
      moves: 'h8i9j10',
      source: 'manual',
      savedAt: 1000,
      updatedAt: 1000,
    });
    expect((await store.get(id))?.analysis).toBeUndefined();

    // 更新同一份棋谱
    await store.put({
      id,
      v: 1,
      title: '摆棋 · 3 手',
      rule: 'renju',
      moves: 'h8i9j10',
      source: 'manual',
      analysis: { v: 1, n: 100, s: [0, 0, 0, 0], l: {} },
      savedAt: 1000,
      updatedAt: 2000,
    });
    expect((await store.list()).length).toBe(1);
    expect((await store.get(id))?.analysis?.n).toBe(100);

    // 填满到 200 份再存应抛 StoreFullError
    for (let i = 1; i < MY_GAMES_LIMIT; i++) {
      await store.put({
        id: `study:fill-${i}`,
        v: 1,
        title: `谱 ${i}`,
        rule: 'freestyle',
        moves: 'h8',
        source: 'manual',
        savedAt: i,
        updatedAt: i,
      });
    }
    expect((await store.list()).length).toBe(MY_GAMES_LIMIT);
    await expect(
      store.put({
        id: 'study:overflow',
        v: 1,
        title: '溢出',
        rule: 'freestyle',
        moves: 'h8',
        source: 'manual',
        savedAt: 9999,
        updatedAt: 9999,
      }),
    ).rejects.toBeInstanceOf(StoreFullError);
  });
});
