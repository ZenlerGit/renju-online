import {
  FAVORITES_LIMIT,
  MY_GAMES_LIMIT,
  type Favorite,
  type LearnProgress,
  type MyGame,
  type PuzzleProgress,
} from '@renju/core';
import { createLocalStore } from './local.ts';
import type { Store } from './store.ts';
import { SYNC_KEYS, syncSoon } from './sync.ts';

export { StoreFullError, type Store } from './store.ts';

/** 存在本机；登录了的改动后同步到账号（sync.ts） */
function synced<T extends { id: string; updatedAt: number }>(key: string, limit: number): Store<T> {
  const s = createLocalStore<T>(key, limit);
  return {
    ...s,
    put: (item) => s.put(item).then(syncSoon),
    remove: (id) => s.remove(id).then(syncSoon),
  };
}

export const myGames: Store<MyGame> = synced<MyGame>(SYNC_KEYS.myGames, MY_GAMES_LIMIT);
export const favorites: Store<Favorite> = synced<Favorite>(SYNC_KEYS.favorites, FAVORITES_LIMIT);
export const puzzleProgress: Store<PuzzleProgress> = synced<PuzzleProgress>(SYNC_KEYS.puzzleProgress, 1);
export const learnProgress: Store<LearnProgress> = synced<LearnProgress>(SYNC_KEYS.learnProgress, 1000);

export function getStore() {
  return { myGames, favorites, puzzleProgress, learnProgress };
}
