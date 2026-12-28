import type { DatabaseSync } from 'node:sqlite';

/** 每局排位的防刷判断，见 fairPlay.ts */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS fair_games (
      game_id TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      teams TEXT NOT NULL,
      winner INTEGER,
      verdict TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS fair_games_at ON fair_games(at);
  `);
}
