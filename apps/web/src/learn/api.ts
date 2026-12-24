import { useEffect, useState } from 'preact/hooks';
import { KIFU_ROOT, KifuTree, movesFromString, movesToString, unpackBook, type LearnCard, type LearnIndex, type OpeningFile } from '@renju/core';
import { authHeaders, getDeviceKey } from '../identity.ts';

/** 学习内容的读取。文件名跟着内容走，浏览器会一直留着；目录每次重新问 */

export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error(r.status === 404 ? '这里没有内容' : '没有加载出来，检查一下网络');
  return (await r.json()) as T;
}

let index: LearnIndex | null = null;
export async function loadIndex(): Promise<LearnIndex> {
  index = await getJson<LearnIndex>('/learndata/index.json');
  return index;
}

export function useLearnIndex(): { index: LearnIndex | null; error: string } {
  const [got, setGot] = useState(index);
  const [error, setError] = useState('');
  useEffect(() => void loadIndex().then(setGot, (e: Error) => setError(e.message)), []);
  return { index: got, error };
}

/** 这个人解开了哪些锁（目录的键） */
export async function myUnlocks(): Promise<Set<string>> {
  if (!getDeviceKey()) return new Set();
  const r = await fetch('/learndata/mine.json', { headers: authHeaders(), cache: 'no-store' }).catch(() => null);
  const keys = r?.ok ? ((await r.json()) as { keys: string[] }).keys : [];
  return new Set(keys);
}

/** 这个开局里解开了的锁 */
export const opened = (card: LearnCard, keys: ReadonlySet<string>): string[] => Object.keys(card.locks ?? {}).filter((k) => keys.has(k)).sort();

/** 谱里锁着的这一手是哪把锁：锁的着法串是它的前缀，最长的那个 */
export function lockOf(card: LearnCard, moveKey: string): string | null {
  const moves = movesFromString(moveKey);
  let best: [string, number] | null = null;
  for (const [k, m] of Object.entries(card.locks ?? {})) {
    const n = movesFromString(m).length;
    if (n <= moves.length && movesToString(moves.slice(0, n)) === m && (!best || n > best[1])) best = [k, n];
  }
  return best?.[0] ?? null;
}

/** 打开一个开局：解开了锁就拿自己那一份，没解锁拿公开的 */
export async function openBook(card: LearnCard, keys: ReadonlySet<string>): Promise<{ file: OpeningFile; book: OpeningBook }> {
  const init = { headers: authHeaders() };
  if (opened(card, keys).length) {
    const file = await getJson<OpeningFile>(`/learndata/lock/${card.id}.json`, { ...init, cache: 'no-store' }).catch(() => null);
    if (file) return { file, book: new OpeningBook(file, (f) => `/learndata/lock/${f}`, init) };
  }
  const file = await getJson<OpeningFile>(`/learndata/${card.file}`);
  return { file, book: new OpeningBook(file) };
}

/** 一个开局：先只有主干，走到哪一段才下载哪一段 */
export class OpeningBook {
  readonly tree = new KifuTree();
  private readonly waiting = new Map<string, string>();
  private readonly url: (file: string) => string;
  private readonly init?: RequestInit;

  constructor(file: OpeningFile, url = (f: string) => `/learndata/${f}`, init?: RequestInit) {
    for (const [at, f] of Object.entries(file.segs)) this.waiting.set(at, f);
    this.url = url;
    this.init = init;
  }

  /** 停在 node 时，下面还有没有没下载的 */
  pending(node: number): boolean {
    return this.waiting.has(this.tree.moveKey(node));
  }

  async load(node: number): Promise<void> {
    const key = this.tree.moveKey(node);
    const file = this.waiting.get(key);
    if (!file) return;
    const r = await fetch(this.url(file), this.init);
    if (!r.ok) throw new Error('没有加载出来，检查一下网络');
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (this.waiting.delete(key)) unpackBook(this.tree, node, bytes);
  }

  async open(): Promise<void> {
    await this.load(KIFU_ROOT);
  }

  find(key: string): number {
    return this.tree.find(movesFromString(key));
  }
}
