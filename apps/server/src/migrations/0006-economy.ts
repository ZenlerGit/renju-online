import type { DatabaseSync } from 'node:sqlite';

/**
 * 金币和商城。coin_ledger 是账本：只能往后加，不能改、不能删，余额对不上的写不进来，错账用反向的一笔冲掉。
 * 同一件事（account_id + kind + ref）只能记一次。买到的东西记在 grants（source 是 shop）。
 */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS coin_ledger (
      id INTEGER PRIMARY KEY,
      account_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      day TEXT NOT NULL,
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      delta INTEGER NOT NULL CHECK (delta <> 0),
      balance INTEGER NOT NULL CHECK (balance >= 0),
      note TEXT NOT NULL DEFAULT '',
      UNIQUE (account_id, kind, ref)
    );
    CREATE INDEX IF NOT EXISTS coin_ledger_account ON coin_ledger(account_id, id);
    CREATE INDEX IF NOT EXISTS coin_ledger_at ON coin_ledger(at);
    CREATE TRIGGER IF NOT EXISTS coin_ledger_no_update BEFORE UPDATE ON coin_ledger BEGIN SELECT RAISE(ABORT, '账本不能改'); END;
    CREATE TRIGGER IF NOT EXISTS coin_ledger_no_delete BEFORE DELETE ON coin_ledger BEGIN SELECT RAISE(ABORT, '账本不能删'); END;
    CREATE TRIGGER IF NOT EXISTS coin_ledger_balance BEFORE INSERT ON coin_ledger
      WHEN NEW.balance <> NEW.delta + COALESCE((SELECT balance FROM coin_ledger WHERE account_id = NEW.account_id ORDER BY id DESC LIMIT 1), 0)
      BEGIN SELECT RAISE(ABORT, '余额对不上'); END;

    CREATE TABLE IF NOT EXISTS coin_events (
      account_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      day TEXT NOT NULL,
      foes TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (account_id, kind, ref)
    );
    CREATE INDEX IF NOT EXISTS coin_events_day ON coin_events(account_id, day);

    CREATE TABLE IF NOT EXISTS outfits (account_id TEXT PRIMARY KEY, wear TEXT NOT NULL);

    CREATE TABLE IF NOT EXISTS recharge_orders (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      client_key TEXT NOT NULL,
      client TEXT NOT NULL,
      yuan INTEGER NOT NULL,
      coins INTEGER NOT NULL,
      provider TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      paid_at INTEGER,
      provider_ref TEXT,
      UNIQUE (account_id, client_key),
      UNIQUE (provider, provider_ref)
    );
  `);
}
