import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Persona } from '@renju/core';

type Row = Omit<Persona, 'on'> & { active: number };

/** 分身名单；名字、头像在 accounts 里，和普通账号一样 */
export class PersonaStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS personas (
        account_id TEXT PRIMARY KEY,
        level INTEGER NOT NULL,
        tricky INTEGER NOT NULL,
        pace INTEGER NOT NULL,
        active INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  list(): Persona[] {
    const rows = this.db
      .prepare('SELECT a.id, a.nickname, a.avatar, p.level, p.tricky, p.pace, p.active FROM personas p JOIN accounts a ON a.id = p.account_id ORDER BY p.level, p.created_at')
      .all() as unknown as Row[];
    return rows.map(({ active, ...p }) => ({ ...p, on: active === 1 }));
  }

  /** 存一个；id 空着是新建。没有这个分身返回 false */
  save({ id, nickname, avatar, level, tricky, pace, on }: Persona): boolean {
    const now = Date.now();
    if (!id) {
      const made = randomUUID();
      this.db.prepare('INSERT INTO accounts (id, nickname, avatar, created_at, last_seen) VALUES (?, ?, ?, ?, ?)').run(made, nickname, avatar, now, now);
      this.db.prepare('INSERT INTO personas (account_id, level, tricky, pace, active, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(made, level, tricky, pace, on ? 1 : 0, now);
      return true;
    }
    if (!this.db.prepare('UPDATE personas SET level = ?, tricky = ?, pace = ?, active = ? WHERE account_id = ?').run(level, tricky, pace, on ? 1 : 0, id).changes) return false;
    this.db.prepare('UPDATE accounts SET nickname = ?, avatar = ? WHERE id = ?').run(nickname, avatar, id);
    return true;
  }
}
