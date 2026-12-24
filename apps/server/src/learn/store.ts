import type { DatabaseSync } from 'node:sqlite';
import type { LearnIndex } from '@renju/core';

/**
 * 学习内容（两张表）。learn_item 每条内容只存最新的草稿，kind 除了课、名词、开局，
 * 还有目录（outline）和开局的分支状态（branch）；learn_release 一行是一次发布时玩家看到的目录。
 */
export interface ItemRow {
  kind: string;
  id: string;
  json: string;
  at: number;
}

export class LearnStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS learn_item (kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, id));
      CREATE TABLE IF NOT EXISTS learn_release (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, note TEXT NOT NULL, json TEXT NOT NULL);
    `);
  }

  items(): ItemRow[] {
    return this.db.prepare('SELECT kind, id, json, at FROM learn_item ORDER BY kind, id').all() as unknown as ItemRow[];
  }

  get(kind: string, id: string): unknown {
    const r = this.db.prepare('SELECT json FROM learn_item WHERE kind = ? AND id = ?').get(kind, id) as { json: string } | undefined;
    return r ? JSON.parse(r.json) : null;
  }

  /** 内容没变就不动时间 */
  put(kind: string, id: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO learn_item (kind, id, json, at) VALUES (?, ?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET json = excluded.json, at = excluded.at WHERE json <> excluded.json')
      .run(kind, id, JSON.stringify(value), Date.now());
  }

  remove(kind: string, id: string): void {
    this.db.prepare('DELETE FROM learn_item WHERE kind = ? AND id = ?').run(kind, id);
  }

  releases(): { id: number; at: number; note: string }[] {
    return this.db.prepare('SELECT id, at, note FROM learn_release ORDER BY id DESC LIMIT 30').all() as { id: number; at: number; note: string }[];
  }

  release(id?: number): LearnIndex | null {
    const r = (id === undefined ? this.db.prepare('SELECT json FROM learn_release ORDER BY id DESC LIMIT 1').get() : this.db.prepare('SELECT json FROM learn_release WHERE id = ?').get(id)) as { json: string } | undefined;
    return r ? (JSON.parse(r.json) as LearnIndex) : null;
  }

  addRelease(note: string, index: LearnIndex): void {
    this.db.prepare('INSERT INTO learn_release (at, note, json) VALUES (?, ?, ?)').run(Date.now(), note, JSON.stringify(index));
  }
}
