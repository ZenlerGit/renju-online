import type { DatabaseSync } from 'node:sqlite';

/**
 * 金币和体力，见 economy/。
 * economy_ledger 只能加，不能改、不能删：钱包里的数永远等于这个人各条流水加起来；同一件事（reason + ref）只记一次。
 */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS economy_wallets (
      account_id TEXT PRIMARY KEY,
      coins INTEGER NOT NULL DEFAULT 0,
      energy INTEGER NOT NULL DEFAULT 0,
      energy_at INTEGER NOT NULL,
      age TEXT
    );
    CREATE TABLE IF NOT EXISTS economy_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('coin', 'energy')),
      delta INTEGER NOT NULL,
      balance INTEGER NOT NULL,
      reason TEXT NOT NULL,
      ref TEXT,
      note TEXT NOT NULL DEFAULT '',
      day TEXT NOT NULL,
      at INTEGER NOT NULL,
      UNIQUE (account_id, kind, reason, ref)
    );
    CREATE INDEX IF NOT EXISTS economy_ledger_day ON economy_ledger(account_id, day, reason);
    CREATE INDEX IF NOT EXISTS economy_ledger_at ON economy_ledger(at);
    CREATE TRIGGER IF NOT EXISTS economy_ledger_no_update BEFORE UPDATE ON economy_ledger BEGIN SELECT RAISE(ABORT, '流水不能改'); END;
    CREATE TRIGGER IF NOT EXISTS economy_ledger_no_delete BEFORE DELETE ON economy_ledger BEGIN SELECT RAISE(ABORT, '流水不能删'); END;
    CREATE TABLE IF NOT EXISTS economy_plays (
      account_id TEXT NOT NULL,
      play TEXT NOT NULL,
      ref TEXT NOT NULL,
      at INTEGER NOT NULL,
      won_day TEXT,
      PRIMARY KEY (account_id, play, ref)
    );
    CREATE INDEX IF NOT EXISTS economy_plays_won ON economy_plays(account_id, won_day, play);
    CREATE TABLE IF NOT EXISTS economy_items (
      account_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      worn INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account_id, item_id)
    );
    CREATE TABLE IF NOT EXISTS economy_orders (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      pack TEXT NOT NULL,
      yuan INTEGER NOT NULL,
      coins INTEGER NOT NULL,
      channel TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_ref TEXT,
      state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'paid', 'refunded')),
      created_at INTEGER NOT NULL,
      paid_at INTEGER,
      UNIQUE (provider, provider_ref)
    );
    CREATE INDEX IF NOT EXISTS economy_orders_account ON economy_orders(account_id, created_at);
  `);
}
