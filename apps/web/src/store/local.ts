import { StoreFullError, type Store } from './store.ts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readArray<T>(storage: StorageLike | null, key: string): T[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeArray<T>(storage: StorageLike | null, key: string, items: T[]): void {
  if (!storage) return;
  storage.setItem(key, JSON.stringify(items));
}

/** 基于 localStorage 的本地异步存储实现 */
export function createLocalStore<T extends { id: string; updatedAt: number }>(
  key: string,
  limit: number,
  getStorage: () => StorageLike | null = defaultStorage,
): Store<T> {
  const sortItems = (items: T[]): T[] => [...items].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  return {
    async list(): Promise<T[]> {
      return sortItems(readArray<T>(getStorage(), key));
    },

    async get(id: string): Promise<T | null> {
      const items = readArray<T>(getStorage(), key);
      return items.find((item) => item.id === id) ?? null;
    },

    async put(item: T): Promise<void> {
      const storage = getStorage();
      const items = readArray<T>(storage, key);
      const idx = items.findIndex((x) => x.id === item.id);
      if (idx >= 0) {
        items[idx] = item;
      } else {
        if (items.length >= limit) throw new StoreFullError(limit);
        items.push(item);
      }
      writeArray(storage, key, sortItems(items));
    },

    async remove(id: string): Promise<void> {
      const storage = getStorage();
      const items = readArray<T>(storage, key);
      const next = items.filter((x) => x.id !== id);
      if (next.length !== items.length) {
        writeArray(storage, key, next);
      }
    },
  };
}
