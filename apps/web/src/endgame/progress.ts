import {
  WRONG_PUZZLES_LIMIT,
  beijingDay,
  emptyPuzzleProgress,
  type PuzzleProgress,
  type WrongPuzzle,
} from '@renju/core';
import { getStore } from '../store/index.ts';

const LEGACY_KEYS = [
  'eg_solved',
  'eg_best_level',
  'eg_best_score',
  'eg_ans_quota_by_lvl',
  'eg_ans_correct_by_lvl',
  'eg_ans_seen',
] as const;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function readIntMap(key: string): Record<string, number> {
  const raw = readJson<Record<string, unknown>>(key, {});
  const out: Record<string, number> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) out[k] = Math.floor(n);
    }
  }
  return out;
}

/** 若北京时间已跨天，清零今日统计 */
export function normalizePuzzleDay(p: PuzzleProgress, now = Date.now()): PuzzleProgress {
  const today = beijingDay(now);
  if (p.day === today) return p;
  return { ...p, day: today, todayTried: 0, todayCorrect: 0, sanshouSeenToday: [] };
}

/** 一次性把旧的 eg_* 键迁入 puzzleProgress，并删除旧键 */
export function migrateLegacyPuzzleProgress(now = Date.now()): PuzzleProgress | null {
  let hasLegacy = false;
  try {
    hasLegacy = LEGACY_KEYS.some((k) => localStorage.getItem(k) !== null);
  } catch {
    return null;
  }
  if (!hasLegacy) return null;

  const base = emptyPuzzleProgress(now);
  const solvedRaw = readJson<unknown>('eg_solved', []);
  base.solved = Array.isArray(solvedRaw) ? solvedRaw.filter((x): x is string => typeof x === 'string') : [];
  const bestLvl = Number(localStorage.getItem('eg_best_level'));
  if (Number.isFinite(bestLvl) && bestLvl >= 1) {
    base.bestLevel = Math.floor(bestLvl);
    base.level = Math.floor(bestLvl);
  }
  const bestScore = Number(localStorage.getItem('eg_best_score'));
  if (Number.isFinite(bestScore) && bestScore > 0) base.bestScore = Math.floor(bestScore);
  base.answerQuota = readIntMap('eg_ans_quota_by_lvl');
  base.answerCorrect = readIntMap('eg_ans_correct_by_lvl');
  const seenRaw = readJson<unknown>('eg_ans_seen', []);
  base.answerSeen = Array.isArray(seenRaw) ? seenRaw.filter((x): x is string => typeof x === 'string') : [];
  base.totalCorrect = base.solved.length;
  base.totalTried = base.solved.length;
  base.updatedAt = now;

  try {
    for (const k of LEGACY_KEYS) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
  return base;
}

/** 把收藏里的残局题搬进错题本，标成自己加的；放得下几道搬几道，存好以后才从收藏里去掉 */
async function moveFavoritePuzzles(p: PuzzleProgress): Promise<PuzzleProgress> {
  const favorites = getStore().favorites;
  const list = (await favorites.list()).filter((x) => x.kind === 'puzzle');
  if (!list.length) return p;
  const wrong = [...p.wrong];
  const moved: string[] = [];
  for (const f of list) {
    const i = wrong.findIndex((x) => x.id === f.puzzleId);
    if (i >= 0) wrong[i] = { ...wrong[i]!, added: true };
    else if (wrong.length < WRONG_PUZZLES_LIMIT) wrong.push({ id: f.puzzleId, at: f.savedAt, added: true, title: f.title, ...(p.solved.includes(f.puzzleId) ? { solved: true } : {}) });
    else continue;
    moved.push(f.id);
  }
  if (!moved.length) return p;
  const next = { ...p, wrong: wrong.sort((a, b) => b.at - a.at) };
  await getStore().puzzleProgress.put(next);
  for (const id of moved) await favorites.remove(id);
  return next;
}

/** 读取残局进度（自动迁移旧键 + 跨天清零 + 收藏的残局题搬进错题本） */
export async function loadPuzzleProgress(now = Date.now()): Promise<PuzzleProgress> {
  const store = getStore().puzzleProgress;
  const existing = await store.get('me');
  if (existing) {
    const normalized = normalizePuzzleDay(existing, now);
    if (normalized !== existing) {
      normalized.updatedAt = now;
      await store.put(normalized);
    }
    return moveFavoritePuzzles(normalized);
  }
  const migrated = migrateLegacyPuzzleProgress(now);
  const initial = migrated ?? emptyPuzzleProgress(now);
  await store.put(initial);
  return moveFavoritePuzzles(initial);
}

/** 保存残局进度（自动带上 updatedAt 和今日日期） */
export async function savePuzzleProgress(p: PuzzleProgress, now = Date.now()): Promise<PuzzleProgress> {
  const next = { ...normalizePuzzleDay(p, now), id: 'me' as const, v: 1 as const, updatedAt: now };
  await getStore().puzzleProgress.put(next);
  return next;
}

/** 进错题本时记下的题目信息 */
export type PuzzleInfo = Pick<WrongPuzzle, 'id' | 'title' | 'side' | 'code'>;

/** 记录做对一题：累加统计、标记已解；在错题本里的标成「已解开」 */
export function applyPuzzleSolved(p: PuzzleProgress, puzzleId: string, now = Date.now()): PuzzleProgress {
  const base = normalizePuzzleDay(p, now);
  return {
    ...markPuzzleSolved(base, puzzleId),
    todayTried: base.todayTried + 1,
    todayCorrect: base.todayCorrect + 1,
    totalTried: base.totalTried + 1,
    totalCorrect: base.totalCorrect + 1,
    solved: [...new Set([...base.solved, puzzleId])],
    updatedAt: now,
  };
}

/** 记录做错一题：累加尝试次数、放到错题本最前面 */
export function applyPuzzleWrong(p: PuzzleProgress, puzzle: PuzzleInfo, now = Date.now()): PuzzleProgress {
  const base = normalizePuzzleDay(p, now);
  return { ...putInWrongBook(base, puzzle, {}, now), todayTried: base.todayTried + 1, totalTried: base.totalTried + 1, updatedAt: now };
}

/** 放到错题本最前面，最多留 500 题；by.added 是自己点「加入错题本」加的 */
export function putInWrongBook(p: PuzzleProgress, puzzle: PuzzleInfo, by: { added?: boolean }, now = Date.now()): PuzzleProgress {
  const old = p.wrong.find((x) => x.id === puzzle.id);
  const added = by.added || old?.added;
  const item: WrongPuzzle = { id: puzzle.id, at: now, title: puzzle.title, side: puzzle.side, code: puzzle.code, ...(added ? { added } : {}) };
  return { ...p, wrong: [item, ...p.wrong.filter((x) => x.id !== puzzle.id)].slice(0, WRONG_PUZZLES_LIMIT) };
}

export function dropFromWrongBook(p: PuzzleProgress, puzzleId: string): PuzzleProgress {
  return { ...p, wrong: p.wrong.filter((x) => x.id !== puzzleId) };
}

export function markPuzzleSolved(p: PuzzleProgress, puzzleId: string): PuzzleProgress {
  return { ...p, wrong: p.wrong.map((x) => (x.id === puzzleId ? { ...x, solved: true } : x)) };
}

/** 改一次残局进度：读出来、改、存回去 */
export async function updatePuzzleProgress(change: (p: PuzzleProgress) => PuzzleProgress): Promise<PuzzleProgress> {
  return savePuzzleProgress(change(await loadPuzzleProgress()));
}
