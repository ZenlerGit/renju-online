import type { DatabaseSync } from 'node:sqlite';

/**
 * 全部的表。有迁移记录之前的库表已经在了，所以都写成「没有才建」；
 * 那些老库缺的列由 0002 补。后来加的列放在每张表最后，和老库补列后的顺序一样。
 */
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
      at INTEGER NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0,
      unlock TEXT
    );
    CREATE INDEX IF NOT EXISTS feedback_user ON feedback (user_id);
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
      at INTEGER NOT NULL,
      ui_mode TEXT
    );
    CREATE INDEX IF NOT EXISTS user_events_at ON user_events(at DESC);
    CREATE INDEX IF NOT EXISTS user_events_user ON user_events(user_id, at DESC);
    CREATE TABLE IF NOT EXISTS user_events_daily (
      day TEXT NOT NULL,
      event TEXT NOT NULL,
      ui_mode TEXT NOT NULL DEFAULT '',
      n INTEGER NOT NULL,
      users INTEGER NOT NULL,
      PRIMARY KEY (day, event, ui_mode)
    );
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
      name TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (kind, value)
    );
    CREATE INDEX IF NOT EXISTS identities_account ON identities(account_id);
    CREATE TABLE IF NOT EXISTS game_players (
      game_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      team INTEGER NOT NULL,
      PRIMARY KEY (game_id, account_id)
    );
    CREATE INDEX IF NOT EXISTS game_players_account ON game_players(account_id, game_id);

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
      published_at INTEGER NOT NULL,
      board TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'vcf'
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
      reviewed_at INTEGER,
      opened_at INTEGER,
      judge_note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS puzzle_answers_puzzle ON puzzle_answers(puzzle_id, verdict, created_at);
    CREATE INDEX IF NOT EXISTS puzzle_answers_account ON puzzle_answers(account_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS learn_item (kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, id));
    CREATE TABLE IF NOT EXISTS learn_release (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, note TEXT NOT NULL, json TEXT NOT NULL);

    CREATE TABLE IF NOT EXISTS grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      perm TEXT NOT NULL,
      source TEXT NOT NULL,
      ref TEXT NOT NULL,
      at INTEGER NOT NULL,
      until INTEGER,
      revoked INTEGER,
      UNIQUE (source, ref, perm)
    );
    CREATE INDEX IF NOT EXISTS grants_user ON grants (user_id);

    CREATE TABLE IF NOT EXISTS sync_items (
      account_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      rev INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      data TEXT,
      PRIMARY KEY (account_id, kind, id)
    );
    CREATE INDEX IF NOT EXISTS sync_items_rev ON sync_items(account_id, rev);

    CREATE TABLE IF NOT EXISTS news (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      publish_at INTEGER NOT NULL,
      sort REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS news_list ON news (enabled, publish_at, sort);

    CREATE TABLE IF NOT EXISTS ratings (
      account_id TEXT NOT NULL,
      mode TEXT NOT NULL,
      score REAL NOT NULL,
      rd REAL NOT NULL,
      vol REAL NOT NULL,
      games INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (account_id, mode)
    );
    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mode TEXT NOT NULL,
      rule TEXT NOT NULL,
      size INTEGER NOT NULL,
      players TEXT NOT NULL,
      bots INTEGER NOT NULL,
      waited_ms INTEGER NOT NULL,
      room_id TEXT,
      game_id TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS matches_at ON matches(created_at);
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
