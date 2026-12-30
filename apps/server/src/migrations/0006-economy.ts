import type { DatabaseSync } from 'node:sqlite';

/**
 * 经济系统的账本（见 economy/ledger.ts）：
 * econ_accounts 每个账户一行（玩家的钻石、积分，系统的来源和去处），balance 是流水加起来的结果；
 * econ_tx 一笔一行，idem 防同一件事记两次；econ_entries 是一笔里每个账户变了多少，同一笔同一种币加起来是 0。
 * 订单、背包、通行证进度各一张表。
 */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS econ_accounts (
      id TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      currency TEXT NOT NULL,
      balance INTEGER NOT NULL DEFAULT 0,
      system INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS econ_tx (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      idem TEXT NOT NULL UNIQUE,
      user_id TEXT,
      ref TEXT,
      note TEXT NOT NULL DEFAULT '',
      by TEXT
    );
    CREATE INDEX IF NOT EXISTS econ_tx_user ON econ_tx(user_id, at);
    CREATE TABLE IF NOT EXISTS econ_entries (
      tx_id INTEGER NOT NULL REFERENCES econ_tx(id),
      account TEXT NOT NULL REFERENCES econ_accounts(id),
      currency TEXT NOT NULL,
      amount INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS econ_entries_tx ON econ_entries(tx_id);
    CREATE INDEX IF NOT EXISTS econ_entries_account ON econ_entries(account, tx_id);
    CREATE TABLE IF NOT EXISTS econ_orders (
      id TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      pack_id TEXT NOT NULL,
      price_fen INTEGER NOT NULL,
      diamonds INTEGER NOT NULL,
      status TEXT NOT NULL,
      provider TEXT NOT NULL,
      provider_ref TEXT,
      platform TEXT NOT NULL,
      paid_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS econ_orders_user ON econ_orders(user_id, at);
    CREATE TABLE IF NOT EXISTS econ_items (
      user_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      count INTEGER NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (user_id, item_id)
    );
    CREATE TABLE IF NOT EXISTS econ_pass (
      user_id TEXT NOT NULL,
      season TEXT NOT NULL,
      xp INTEGER NOT NULL DEFAULT 0,
      paid INTEGER NOT NULL DEFAULT 0,
      claimed TEXT NOT NULL DEFAULT '[]',
      day TEXT NOT NULL DEFAULT '',
      day_xp INTEGER NOT NULL DEFAULT 0,
      day_win INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, season)
    );
  `);
}
