import {
  WRONG_PUZZLES_LIMIT,
  beijingDay,
  emptyPuzzleProgress,
  type PuzzleProgress,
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

/** 读取残局进度（自动迁移旧键 + 跨天清零） */
export async function loadPuzzleProgress(now = Date.now()): Promise<PuzzleProgress> {
  const store = getStore().puzzleProgress;
  const existing = await store.get('me');
  if (existing) {
    const normalized = normalizePuzzleDay(existing, now);
    if (normalized !== existing) {
      normalized.updatedAt = now;
      await store.put(normalized);
    }
    return normalized;
  }
  const migrated = migrateLegacyPuzzleProgress(now);
  const initial = migrated ?? emptyPuzzleProgress(now);
  await store.put(initial);
  return initial;
}

/** 保存残局进度（自动带上 updatedAt 和今日日期） */
export async function savePuzzleProgress(p: PuzzleProgress, now = Date.now()): Promise<PuzzleProgress> {
  const next = { ...normalizePuzzleDay(p, now), id: 'me' as const, v: 1 as const, updatedAt: now };
  await getStore().puzzleProgress.put(next);
  return next;
}

/** 记录做对一题：累加统计、标记已解、若在错题本中则自动移除 */
export function applyPuzzleSolved(p: PuzzleProgress, puzzleId: string, now = Date.now()): PuzzleProgress {
  const base = normalizePuzzleDay(p, now);
  const solvedSet = new Set(base.solved);
  solvedSet.add(puzzleId);
  const wrong = base.wrong.filter((item) => item.id !== puzzleId);
  return {
    ...base,
    todayTried: base.todayTried + 1,
    todayCorrect: base.todayCorrect + 1,
    totalTried: base.totalTried + 1,
    totalCorrect: base.totalCorrect + 1,
    solved: [...solvedSet],
    wrong,
    updatedAt: now,
  };
}

/** 记录做错一题：累加尝试次数、写入错题本（去重并置顶，最多保留 300 题） */
export function applyPuzzleWrong(p: PuzzleProgress, puzzleId: string, now = Date.now()): PuzzleProgress {
  const base = normalizePuzzleDay(p, now);
  const rest = base.wrong.filter((item) => item.id !== puzzleId);
  const wrong = [{ id: puzzleId, at: now }, ...rest].slice(0, WRONG_PUZZLES_LIMIT);
  return {
    ...base,
    todayTried: base.todayTried + 1,
    totalTried: base.totalTried + 1,
    wrong,
    updatedAt: now,
  };
}
