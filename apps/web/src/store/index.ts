import {
  FAVORITES_LIMIT,
  MY_GAMES_LIMIT,
  type Favorite,
  type LearnProgress,
  type MyGame,
  type PuzzleProgress,
} from '@renju/core';
import { STORAGE_MODE } from './config.ts';
import { createLocalStore } from './local.ts';
import type { Store } from './store.ts';

export { STORAGE_MODE } from './config.ts';
export { StoreFullError, type Store } from './store.ts';

export const MY_GAMES_KEY = 'renju.myGames';
export const FAVORITES_KEY = 'renju.favorites';
export const PUZZLE_PROGRESS_KEY = 'renju.puzzleProgress';
export const LEARN_PROGRESS_KEY = 'renju.learnProgress';

const mode: 'local' | 'server' = STORAGE_MODE;

// 目前只实现了 local 存储；切到 server 时在这里替换实现
void mode;

export const myGames: Store<MyGame> = createLocalStore<MyGame>(MY_GAMES_KEY, MY_GAMES_LIMIT);
export const favorites: Store<Favorite> = createLocalStore<Favorite>(FAVORITES_KEY, FAVORITES_LIMIT);
export const puzzleProgress: Store<PuzzleProgress> = createLocalStore<PuzzleProgress>(PUZZLE_PROGRESS_KEY, 1);
export const learnProgress: Store<LearnProgress> = createLocalStore<LearnProgress>(LEARN_PROGRESS_KEY, 1000);

export function getStore() {
  return { myGames, favorites, puzzleProgress, learnProgress };
}
