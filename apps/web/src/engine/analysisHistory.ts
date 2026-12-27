import { BOARD_SIZE, movesFromString, movesToString, packAnalysis, unpackAnalysis, wallsToString, type GameAnalysis, type PackedAnalysis, type Point, type RuleId } from '@renju/core';
import { canonicalPositionKey, transformGameAnalysis, transformPoint } from './symmetry.ts';

const DB_NAME = 'renju_analysis_history';
const STORE_NAME = 'entries';
const DB_VERSION = 1;
const MAX_ENTRIES = 100;

export interface SavedAnalysisEntry {
  /** canonical key: `${rule}:${canonCode}` */
  id: string;
  rule: RuleId;
  /** 规范方向的手顺代码（用于对称匹配与反变换） */
  canonCode: string;
  /** 最初保存时的手顺代码（用于列表缩略图与默认打开） */
  code: string;
  /** 禁点，方向和 code 一样；没有就不写 */
  walls?: string;
  /** 几路棋盘，不写就是 15 */
  size?: number;
  /** 手数 */
  count: number;
  /** 按 canonCode 方向打包的整盘分析 */
  analysis: PackedAnalysis;
  savedAt: number;
}

const memFallback = new Map<string, SavedAnalysisEntry>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readAllRaw(): Promise<SavedAnalysisEntry[]> {
  const db = await openDb();
  if (!db) return [...memFallback.values()];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as SavedAnalysisEntry[]) ?? []);
      req.onerror = () => resolve([...memFallback.values()]);
    } catch {
      resolve([...memFallback.values()]);
    }
  });
}

async function writeEntryRaw(entry: SavedAnalysisEntry): Promise<void> {
  memFallback.set(entry.id, entry);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function deleteEntryRaw(id: string): Promise<void> {
  memFallback.delete(id);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listAnalysisHistory(): Promise<SavedAnalysisEntry[]> {
  const all = await readAllRaw();
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function saveAnalysisHistory(rule: RuleId, moves: readonly Point[], analysis: GameAnalysis, walls: readonly Point[] = [], size = BOARD_SIZE): Promise<void> {
  if (!moves.length) return;
  const ck = canonicalPositionKey(rule, moves, walls, size);
  const canonCode = ck.key.slice(rule.length + 1);
  const canonAnalysis = transformGameAnalysis(analysis, ck.transform, false, size);
  const entry: SavedAnalysisEntry = {
    id: ck.key,
    rule,
    canonCode,
    code: movesToString(moves, size),
    ...(walls.length ? { walls: wallsToString(walls, size) } : {}),
    ...(size === BOARD_SIZE ? {} : { size }),
    count: moves.length,
    analysis: packAnalysis(canonAnalysis, size),
    savedAt: Date.now(),
  };
  await writeEntryRaw(entry);
  const all = await listAnalysisHistory();
  if (all.length > MAX_ENTRIES) {
    const extras = all.slice(MAX_ENTRIES);
    for (const old of extras) await deleteEntryRaw(old.id);
  }
}

export async function deleteAnalysisHistory(id: string): Promise<void> {
  await deleteEntryRaw(id);
}

export async function findAnalysisHistory(
  rule: RuleId,
  moves: readonly Point[],
  walls: readonly Point[] = [],
  size = BOARD_SIZE,
): Promise<{ entry: SavedAnalysisEntry; analysis: GameAnalysis } | null> {
  if (!moves.length) return null;
  const ck = canonicalPositionKey(rule, moves, walls, size);
  let entry: SavedAnalysisEntry | null = memFallback.get(ck.key) ?? null;
  if (!entry) {
    const db = await openDb();
    if (db) {
      entry = await new Promise<SavedAnalysisEntry | null>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(ck.key);
          req.onsuccess = () => resolve((req.result as SavedAnalysisEntry) ?? null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
  }
  if (!entry) return null;
  const canonMoves = moves.map((m) => transformPoint(m, ck.transform, size));
  const unpacked = unpackAnalysis(rule, canonMoves, entry.analysis, size);
  if (!unpacked) return null;
  return {
    entry,
    analysis: transformGameAnalysis(unpacked, ck.transform, true, size),
  };
}

/** 将保存记录的规范分析转换到其自身 code 对应的方向 */
export function unpackEntryAnalysis(entry: SavedAnalysisEntry): { moves: Point[]; walls: Point[]; size: number; analysis: GameAnalysis } | null {
  try {
    const size = entry.size ?? BOARD_SIZE;
    const moves = movesFromString(entry.code, size);
    const walls = movesFromString(entry.walls ?? '', size);
    const ck = canonicalPositionKey(entry.rule, moves, walls, size);
    const canonMoves = moves.map((m) => transformPoint(m, ck.transform, size));
    const unpacked = unpackAnalysis(entry.rule, canonMoves, entry.analysis, size);
    if (!unpacked) return null;
    return { moves, walls, size, analysis: transformGameAnalysis(unpacked, ck.transform, true, size) };
  } catch {
    return null;
  }
}
