import type { DatabaseSync } from 'node:sqlite';

/** 赛季段位：每人每个赛季一行。seg 第几小段，score 是进了最高一段以后的积分，best 这赛季到过的最高小段，title 是它的名字 */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS star_ranks (
      account_id TEXT NOT NULL,
      season INTEGER NOT NULL,
      seg INTEGER NOT NULL,
      stars INTEGER NOT NULL,
      score REAL NOT NULL,
      best INTEGER NOT NULL,
      games INTEGER NOT NULL,
      streak INTEGER NOT NULL,
      buffer INTEGER NOT NULL,
      title TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, season)
    )
  `);
}
