import type { KifuFormat } from '@renju/core';

/**
 * 打谱的本地存储：导入的谱（原文件）和自己写的备注，存在这台设备的 IndexedDB。
 * 账号系统做好后换成服务器实现，页面只认 KifuStore 接口。
 */

export interface KifuFile {
  id: string;
  title: string;
  format: KifuFormat;
  /** 原文件，打开时重新解析 */
  bytes: ArrayBuffer;
  /** 节点数（列表里显示谱有多大） */
  nodes: number;
  addedAt: number;
  openedAt: number;
  /** 上次看到的局面（着法串），下次打开接着看 */
  lastKey?: string;
}

export type KifuSummary = Omit<KifuFile, 'bytes'>;

/** 备注挂在局面上：哪份谱 + 着法串（h8i9j10） */
export interface KifuNote {
  kifuId: string;
  key: string;
  text: string;
  updatedAt: number;
}

export interface KifuStore {
  list(): Promise<KifuSummary[]>;
  get(id: string): Promise<KifuFile | null>;
  put(file: KifuFile): Promise<void>;
  touch(id: string, lastKey: string): Promise<void>;
  remove(id: string): Promise<void>;
  notes(kifuId: string): Promise<KifuNote[]>;
  /** text 为空就删掉这条备注 */
  setNote(kifuId: string, key: string, text: string): Promise<void>;
}

const DB_NAME = 'renju_kifu';
const FILES = 'files';
const NOTES = 'notes';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('这个浏览器不能本地存谱'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore(FILES, { keyPath: 'id' });
      db.createObjectStore(NOTES, { keyPath: ['kifuId', 'key'] }).createIndex('kifuId', 'kifuId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('打不开本地存储'));
  });
  return dbPromise;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
        tx.onerror = () => reject(tx.error ?? new Error('本地存储出错'));
        tx.onabort = () => reject(tx.error ?? new Error('本地存储空间不够'));
      }),
  );
}

export const localKifuStore: KifuStore = {
  async list() {
    const all = await run<KifuFile[]>(FILES, 'readonly', (s) => s.getAll());
    return all
      .map(({ bytes: _bytes, ...rest }) => rest)
      .sort((a, b) => b.openedAt - a.openedAt);
  },
  async get(id) {
    return (await run<KifuFile | undefined>(FILES, 'readonly', (s) => s.get(id))) ?? null;
  },
  async put(file) {
    await run(FILES, 'readwrite', (s) => s.put(file));
  },
  async touch(id, lastKey) {
    const f = await this.get(id);
    if (f) await this.put({ ...f, openedAt: Date.now(), lastKey });
  },
  async remove(id) {
    const notes = await this.notes(id);
    await run(FILES, 'readwrite', (s) => s.delete(id));
    await run(NOTES, 'readwrite', (s) => {
      for (const n of notes) s.delete([n.kifuId, n.key]);
    });
  },
  async notes(kifuId) {
    return run<KifuNote[]>(NOTES, 'readonly', (s) => s.index('kifuId').getAll(kifuId));
  },
  async setNote(kifuId, key, text) {
    const t = text.trim();
    await run(NOTES, 'readwrite', (s) => {
      if (t) s.put({ kifuId, key, text: t, updatedAt: Date.now() });
      else s.delete([kifuId, key]);
    });
  },
};

export const kifuStore: KifuStore = localKifuStore;
