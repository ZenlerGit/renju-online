import type { DatabaseSync } from 'node:sqlite';

/** 玩家自己出的题和收到的答案 */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS custom_puzzles (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      rule TEXT NOT NULL,
      side TEXT NOT NULL,
      black TEXT NOT NULL,
      white TEXT NOT NULL,
      pos_key TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      likes INTEGER NOT NULL DEFAULT 0,
      answers INTEGER NOT NULL DEFAULT 0,
      pending INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      published_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS custom_puzzles_author ON custom_puzzles(author_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS custom_puzzles_new ON custom_puzzles(status, published_at DESC);
    CREATE INDEX IF NOT EXISTS custom_puzzles_hot ON custom_puzzles(status, likes DESC);
    CREATE INDEX IF NOT EXISTS custom_puzzles_pos ON custom_puzzles(pos_key, rule, status);
    CREATE TABLE IF NOT EXISTS puzzle_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      puzzle_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      moves TEXT NOT NULL,
      verdict TEXT NOT NULL DEFAULT '',
      review_line TEXT NOT NULL DEFAULT '',
      seen INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS puzzle_answers_puzzle ON puzzle_answers(puzzle_id, verdict, created_at);
    CREATE INDEX IF NOT EXISTS puzzle_answers_account ON puzzle_answers(account_id, created_at DESC);
  `);
}
