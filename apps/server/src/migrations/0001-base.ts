import type { DatabaseSync } from 'node:sqlite';

/** 有迁移记录之前的库也会跑到前四条迁移，所以这四条都写成「没有才建」 */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      host_id TEXT NOT NULL,
      config TEXT NOT NULL,
      games_played INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_active INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      config TEXT NOT NULL,
      roster TEXT NOT NULL,
      nicknames TEXT NOT NULL,
      actions TEXT NOT NULL,
      result TEXT,
      started_at INTEGER NOT NULL,
      ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS games_room ON games(room_id, number);
    CREATE TABLE IF NOT EXISTS chat (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL,
      game_id TEXT,
      channel TEXT NOT NULL,
      user_id TEXT,
      nickname TEXT NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_room ON chat(room_id, id);
    CREATE TABLE IF NOT EXISTS site_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      json TEXT NOT NULL,
      version INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS site_config_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      by TEXT NOT NULL,
      summary TEXT NOT NULL,
      json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      nickname TEXT NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event TEXT NOT NULL,
      user_id TEXT,
      nickname TEXT,
      room_id TEXT,
      mode TEXT,
      detail TEXT,
      ip TEXT,
      ua TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS user_events_at ON user_events(at DESC);
    CREATE INDEX IF NOT EXISTS user_events_user ON user_events(user_id, at DESC);
    CREATE TABLE IF NOT EXISTS analysis (
      key TEXT PRIMARY KEY,
      points TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS game_analysis (
      game_id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      nickname TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      merged_into TEXT,
      password_hash TEXT
    );
    CREATE TABLE IF NOT EXISTS identities (
      kind TEXT NOT NULL,
      value TEXT NOT NULL,
      account_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_used INTEGER NOT NULL,
      PRIMARY KEY (kind, value)
    );
    CREATE INDEX IF NOT EXISTS identities_account ON identities(account_id);
  `);
}
