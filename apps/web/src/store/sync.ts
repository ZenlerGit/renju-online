import { useEffect, useState } from 'preact/hooks';
import { mergePuzzleProgress, type PuzzleProgress } from '@renju/core';
import { authHeaders, getLogin } from '../identity.ts';

/**
 * 登录后把棋谱、收藏、残局进度、学习进度和账号对齐。
 * 本机一份（断网也能看），记着每条上次对齐时的修改时间：和它不一样的就是本机改过的，少了的就是本机删掉的。
 */
export const SYNC_KEYS = {
  myGames: 'renju.myGames',
  favorites: 'renju.favorites',
  puzzleProgress: 'renju.puzzleProgress',
  learnProgress: 'renju.learnProgress',
} as const;
type Kind = keyof typeof SYNC_KEYS;
const KINDS = Object.keys(SYNC_KEYS) as Kind[];
export const SYNC_STATE_KEY = 'renju.sync';
const SYNCED_EVENT = 'renju:synced';
/** 一次最多传这么多字符 */
const CHUNK = 200_000;

interface Item {
  id: string;
  updatedAt: number;
}
interface State {
  rev: number;
  known: Record<string, number>;
}
interface Push {
  kind: Kind;
  id: string;
  updatedAt: number;
  data: Item | null;
}
type Pull = { kind: Kind; id: string; updatedAt: number } & ({ same: true } | { same?: undefined; data: Item | null });

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
const list = (k: Kind): Item[] => {
  const v = read<unknown>(SYNC_KEYS[k], []);
  return Array.isArray(v) ? (v as Item[]) : [];
};
const readState = (): State => read<State>(SYNC_STATE_KEY, { rev: 0, known: {} });

/** 本机改过、还没传上去的 */
export function pending(now = Date.now()): Push[] {
  const { known } = readState();
  const out: Push[] = [];
  const seen = new Set<string>();
  for (const kind of KINDS)
    for (const it of list(kind)) {
      const k = `${kind}/${it.id}`;
      seen.add(k);
      if (known[k] !== it.updatedAt) out.push({ kind, id: it.id, updatedAt: it.updatedAt, data: it });
    }
  for (const [k, at] of Object.entries(known)) {
    if (seen.has(k)) continue;
    const i = k.indexOf('/');
    out.push({ kind: k.slice(0, i) as Kind, id: k.slice(i + 1), updatedAt: Math.max(now, at + 1), data: null });
  }
  return out;
}

/** 收下服务器给的，返回本机的内容变没变 */
function apply(rev: number, items: Pull[], sent: Push[]): boolean {
  const st = readState();
  st.rev = rev;
  let changed = false;
  const before = new Map(sent.map((p) => [`${p.kind}/${p.id}`, p]));
  for (const kind of KINDS) {
    const got = items.filter((x) => x.kind === kind);
    if (!got.length) continue;
    const local = new Map(list(kind).map((x) => [x.id, x]));
    let write = false;
    for (const it of got) {
      const k = `${kind}/${it.id}`;
      if (it.same) {
        if (before.get(k)?.data === null) delete st.known[k];
        else st.known[k] = it.updatedAt;
        continue;
      }
      const mine = local.get(it.id);
      const dirty = mine && st.known[k] !== mine.updatedAt;
      if (it.data === null) delete st.known[k];
      else st.known[k] = it.updatedAt;
      if (kind === 'puzzleProgress' && dirty && it.data) local.set(it.id, mergePuzzleProgress(mine as PuzzleProgress, it.data as PuzzleProgress));
      else if (dirty && mine.updatedAt > it.updatedAt) continue;
      else if (it.data) local.set(it.id, it.data);
      else local.delete(it.id);
      write = true;
    }
    if (write) {
      localStorage.setItem(SYNC_KEYS[kind], JSON.stringify([...local.values()].sort((a, b) => b.updatedAt - a.updatedAt)));
      changed = true;
    }
  }
  localStorage.setItem(SYNC_STATE_KEY, JSON.stringify(st));
  return changed;
}

let running: Promise<boolean> | null = null;

/** 对齐一次；全对上了返回 true，没登录、断网返回 false */
export function syncNow(): Promise<boolean> {
  running ??= run().finally(() => (running = null));
  return running;
}

async function run(): Promise<boolean> {
  let changed = false;
  let ok = false;
  try {
    const tried = new Set<string>();
    while (getLogin()) {
      const batch: Push[] = [];
      let size = 0;
      const rest = pending().filter((p) => !tried.has(`${p.kind}/${p.id}/${p.data ? p.updatedAt : ''}`));
      for (const p of rest) {
        size += JSON.stringify(p).length;
        if (batch.length && (size > CHUNK || batch.length >= 500)) break;
        batch.push(p);
      }
      for (const p of batch) tried.add(`${p.kind}/${p.id}/${p.data ? p.updatedAt : ''}`);
      const who = getLogin();
      const r = await fetch('/api/me/sync', { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders() }, body: JSON.stringify({ since: readState().rev, items: batch }) });
      if (!r.ok || getLogin() !== who) break;
      const d = (await r.json()) as { rev: number; items: Pull[] };
      if (apply(d.rev, d.items, batch)) changed = true;
      if (!pending().some((p) => !tried.has(`${p.kind}/${p.id}/${p.data ? p.updatedAt : ''}`))) {
        ok = true;
        break;
      }
    }
  } catch {
    /* 断网：下次再传 */
  }
  if (changed) dispatchEvent(new Event(SYNCED_EVENT));
  return ok;
}

let timer = 0;
export function syncSoon(): void {
  if (!getLogin()) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => void syncNow(), 1500);
}

/** 打开网页、连上网、切回来时对齐一次 */
export function startSync(): void {
  void syncNow();
  addEventListener('online', syncSoon);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncSoon());
}

/** 别的设备的改动同步过来后加一，给页面当 key 重新读 */
export function useSynced(): number {
  const [n, set] = useState(0);
  useEffect(() => {
    const on = () => set((x) => x + 1);
    addEventListener(SYNCED_EVENT, on);
    return () => removeEventListener(SYNCED_EVENT, on);
  }, []);
  return n;
}
