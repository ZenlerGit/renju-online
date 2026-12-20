import { describe, expect, it } from 'vitest';
import {
  favoriteGameId,
  favoritePositionId,
  favoritePuzzleId,
  studyKey,
  type Favorite,
} from '@renju/core';
import { createLocalStore, type StorageLike } from '../src/store/local.ts';
import { StoreFullError } from '../src/store/store.ts';

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

interface Item {
  id: string;
  label: string;
  updatedAt: number;
}

describe('createLocalStore', () => {
  it('supports put, get, list sorted by updatedAt desc, and remove', async () => {
    const mem = new MemoryStorage();
    const store = createLocalStore<Item>('test.items', 10, () => mem);

    await store.put({ id: 'a', label: 'A', updatedAt: 100 });
    await store.put({ id: 'b', label: 'B', updatedAt: 300 });
    await store.put({ id: 'c', label: 'C', updatedAt: 200 });

    const list = await store.list();
    expect(list.map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(await store.get('c')).toEqual({ id: 'c', label: 'C', updatedAt: 200 });
    expect(await store.get('missing')).toBeNull();

    await store.remove('c');
    expect((await store.list()).map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('overwrites existing id without hitting limit and throws StoreFullError when full', async () => {
    const mem = new MemoryStorage();
    const store = createLocalStore<Item>('test.limit', 2, () => mem);

    await store.put({ id: 'a', label: 'A1', updatedAt: 1 });
    await store.put({ id: 'b', label: 'B1', updatedAt: 2 });
    await store.put({ id: 'a', label: 'A2', updatedAt: 3 });

    expect((await store.list()).map((x) => x.id)).toEqual(['a', 'b']);
    expect((await store.get('a'))?.label).toBe('A2');

    await expect(store.put({ id: 'c', label: 'C', updatedAt: 4 })).rejects.toBeInstanceOf(StoreFullError);
  });

  it('treats corrupt JSON as empty array', async () => {
    const mem = new MemoryStorage();
    mem.setItem('test.bad', '{not-json');
    const store = createLocalStore<Item>('test.bad', 10, () => mem);

    expect(await store.list()).toEqual([]);
    await store.put({ id: 'x', label: 'X', updatedAt: 10 });
    expect((await store.list()).map((x) => x.id)).toEqual(['x']);
  });
});

describe('mine key helpers', () => {
  it('generates deterministic studyKey varying by rule and moves', () => {
    const k1 = studyKey('freestyle', '7,7;7,8;8,8');
    const k2 = studyKey('freestyle', '7,7;7,8;8,8');
    const k3 = studyKey('renju', '7,7;7,8;8,8');
    const k4 = studyKey('freestyle', '7,7;7,8;8,7');

    expect(k1.startsWith('study:')).toBe(true);
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).not.toBe(k4);
  });

  it('generates deduplicated favorite ids for all three kinds', async () => {
    const mem = new MemoryStorage();
    const favStore = createLocalStore<Favorite>('renju.favorites', 500, () => mem);
    const gid = favoriteGameId('g123');
    const pid = favoritePositionId('renju', '7,7;8,8', 2);
    const zid = favoritePuzzleId('p456');

    expect(gid).toBe('game:g123');
    expect(pid.startsWith('pos:')).toBe(true);
    expect(pid).toBe(favoritePositionId('renju', '7,7;8,8', 2));
    expect(pid).not.toBe(favoritePositionId('renju', '7,7;8,8', 1));
    expect(zid).toBe('puzzle:p456');

    await favStore.put({ id: gid, kind: 'game', gameId: 'g123', roomId: '100001', number: 1, title: '测试对局', savedAt: 1, updatedAt: 1 });
    await favStore.put({ id: gid, kind: 'game', gameId: 'g123', roomId: '100001', number: 1, title: '更新标题', savedAt: 1, updatedAt: 2 });
    expect((await favStore.list()).length).toBe(1);
    expect((await favStore.get(gid))?.title).toBe('更新标题');
  });
});
