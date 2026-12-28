import type { DatabaseSync } from 'node:sqlite';

/** 赛季星级段位：每人每个赛季一行，title 是这赛季到过的最高段位名 */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS star_ranks (
      account_id TEXT NOT NULL,
      season INTEGER NOT NULL,
      stars INTEGER NOT NULL,
      best INTEGER NOT NULL,
      games INTEGER NOT NULL,
      streak INTEGER NOT NULL,
      shield INTEGER NOT NULL,
      title TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, season)
    )
  `);
}
