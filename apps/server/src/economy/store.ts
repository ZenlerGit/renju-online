import type { DatabaseSync } from 'node:sqlite';
import { beijingDay, WEAR_SLOTS, type CoinEntry, type CoinKind, type PayClient, type TaskKind, type Wear } from '@renju/core';

export interface Order {
  id: string;
  accountId: string;
  client: PayClient;
  yuan: number;
  coins: number;
  provider: string;
  createdAt: number;
  paidAt: number | null;
}
const ORDER = 'id, account_id AS accountId, client, yuan, coins, provider, created_at AS createdAt, paid_at AS paidAt';

/** 余额不够 */
export class NotEnough extends Error {}

/** 金币的账本、今天做过的事、用着的外观、充值订单 */
export class EconomyStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** 几步一起成功或一起不算 */
  tx<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = run();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** 并进别的账号了的，记到那个账号上 */
  resolve(id: string): string {
    const r = this.db.prepare('SELECT merged_into AS into_ FROM accounts WHERE id = ?').get(id) as { into_: string | null } | undefined;
    return r?.into_ ? this.resolve(r.into_) : id;
  }

  balance(id: string): number {
    return (this.db.prepare('SELECT balance FROM coin_ledger WHERE account_id = ? ORDER BY id DESC LIMIT 1').get(id) as { balance: number } | undefined)?.balance ?? 0;
  }

  /** 记一笔；同一件事记过了就不再记，返回 false。不够扣抛 NotEnough */
  post(id: string, kind: CoinKind, ref: string, delta: number, note = '', at = Date.now()): boolean {
    if (delta === 0 || this.db.prepare('SELECT 1 FROM coin_ledger WHERE account_id = ? AND kind = ? AND ref = ?').get(id, kind, ref)) return false;
    const balance = this.balance(id) + delta;
    if (balance < 0) throw new NotEnough();
    this.db.prepare('INSERT INTO coin_ledger (account_id, at, day, kind, ref, delta, balance, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, at, beijingDay(at), kind, ref, delta, balance, note);
    return true;
  }

  /** 这一天这一类一共记了多少 */
  dayTotal(id: string, kind: CoinKind, day: string): number {
    return (this.db.prepare('SELECT COALESCE(SUM(delta), 0) AS n FROM coin_ledger WHERE account_id = ? AND kind = ? AND day = ?').get(id, kind, day) as { n: number }).n;
  }

  /** 一件事一共拿了多少 */
  earned(id: string, kind: CoinKind, ref: string): number {
    return (this.db.prepare('SELECT delta FROM coin_ledger WHERE account_id = ? AND kind = ? AND ref = ?').get(id, kind, ref) as { delta: number } | undefined)?.delta ?? 0;
  }

  /** 签到一共几次、最近一次是哪天 */
  signs(id: string): { count: number; last: string | null } {
    return this.db.prepare(`SELECT COUNT(*) AS count, MAX(ref) AS last FROM coin_events WHERE account_id = ? AND kind = 'sign'`).get(id) as { count: number; last: string | null };
  }

  entries(id: string, before = Number.MAX_SAFE_INTEGER, limit = 30): CoinEntry[] {
    return this.db.prepare('SELECT id, at, kind, delta, balance, note FROM coin_ledger WHERE account_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(id, before, limit) as unknown as CoinEntry[];
  }

  /** 做了一件事；做过的返回 false */
  did(id: string, kind: TaskKind | 'sign', ref: string, day: string, foes = ''): boolean {
    return this.db.prepare('INSERT OR IGNORE INTO coin_events (account_id, kind, ref, day, foes) VALUES (?, ?, ?, ?, ?)').run(id, kind, ref, day, foes).changes > 0;
  }

  /** 这一天做了几次；给 foes 时只数和这些对手的 */
  didToday(id: string, kind: TaskKind, day: string, foes?: string): number {
    const sql = 'SELECT COUNT(*) AS n FROM coin_events WHERE account_id = ? AND kind = ? AND day = ?';
    const r = foes === undefined ? this.db.prepare(sql).get(id, kind, day) : this.db.prepare(`${sql} AND foes = ?`).get(id, kind, day, foes);
    return (r as { n: number }).n;
  }

  wear(id: string): Wear {
    const r = this.db.prepare('SELECT wear FROM outfits WHERE account_id = ?').get(id) as { wear: string } | undefined;
    return r ? (JSON.parse(r.wear) as Wear) : {};
  }

  setWear(id: string, wear: Wear): void {
    const w = Object.fromEntries(WEAR_SLOTS.flatMap((s) => (wear[s] ? [[s, wear[s]]] : [])));
    this.db.prepare('INSERT INTO outfits (account_id, wear) VALUES (?, ?) ON CONFLICT DO UPDATE SET wear = excluded.wear').run(id, JSON.stringify(w));
  }

  /** 下一单；同一个 key 再来返回原来那单 */
  order(o: Omit<Order, 'createdAt' | 'paidAt'>, key: string): Order {
    this.db.prepare('INSERT OR IGNORE INTO recharge_orders (id, account_id, client_key, client, yuan, coins, provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(o.id, o.accountId, key, o.client, o.yuan, o.coins, o.provider, Date.now());
    return this.db.prepare(`SELECT ${ORDER} FROM recharge_orders WHERE account_id = ? AND client_key = ?`).get(o.accountId, key) as unknown as Order;
  }

  getOrder(id: string): Order | null {
    return (this.db.prepare(`SELECT ${ORDER} FROM recharge_orders WHERE id = ?`).get(id) as unknown as Order | undefined) ?? null;
  }

  /** 记成付过了；付过的返回 false */
  markPaid(id: string, providerRef: string): boolean {
    return this.db.prepare('UPDATE recharge_orders SET paid_at = ?, provider_ref = ? WHERE id = ? AND paid_at IS NULL').run(Date.now(), providerRef, id).changes > 0;
  }

  /** 从 from 起付了几元 */
  paidSince(id: string, from: number): number {
    return (this.db.prepare('SELECT COALESCE(SUM(yuan), 0) AS n FROM recharge_orders WHERE account_id = ? AND paid_at >= ?').get(id, from) as { n: number }).n;
  }

  // ---------- 后台看 ----------

  report(from: number) {
    const flows = this.db.prepare('SELECT kind, SUM(MAX(delta, 0)) AS plus, SUM(MIN(delta, 0)) AS minus, COUNT(DISTINCT account_id) AS people FROM coin_ledger WHERE at >= ? GROUP BY kind').all(from) as { kind: CoinKind; plus: number; minus: number; people: number }[];
    const held = this.db.prepare('SELECT COALESCE(SUM(balance), 0) AS coins, COUNT(*) AS people FROM coin_ledger WHERE id IN (SELECT MAX(id) FROM coin_ledger GROUP BY account_id)').get() as { coins: number; people: number };
    const sold = this.db.prepare(`SELECT substr(perm, 6) AS item, COUNT(DISTINCT user_id) AS n FROM grants WHERE source = 'shop' AND revoked IS NULL GROUP BY perm`).all() as { item: string; n: number }[];
    const orders = this.db.prepare(`SELECT o.id, a.nickname, o.yuan, o.coins, o.provider, o.created_at AS createdAt, o.paid_at AS paidAt FROM recharge_orders o LEFT JOIN accounts a ON a.id = o.account_id ORDER BY o.created_at DESC LIMIT 50`).all() as { id: string; nickname: string | null; yuan: number; coins: number; provider: string; createdAt: number; paidAt: number | null }[];
    return { flows, held, sold: Object.fromEntries(sold.map((s) => [s.item, s.n])), orders };
  }

  /** 按名字或编号找人 */
  find(q: string): { id: string; nickname: string; coins: number }[] {
    const rows = this.db.prepare('SELECT id, nickname FROM accounts WHERE merged_into IS NULL AND (id = ? OR nickname = ?) ORDER BY last_seen DESC LIMIT 20').all(q, q) as { id: string; nickname: string }[];
    return rows.map((r) => ({ ...r, coins: this.balance(r.id) }));
  }
}

/** from 并进 to：余额转过去（账本不改，两边各记一笔），做过的事、订单、外观归 to。在合并账号的事务里调用 */
export function mergeCoins(db: DatabaseSync, from: string, to: string): void {
  const s = new EconomyStore(db);
  const left = s.balance(from);
  if (left) {
    s.post(from, 'merge', to, -left);
    s.post(to, 'merge', from, left);
  }
  db.prepare('UPDATE OR IGNORE coin_events SET account_id = ? WHERE account_id = ?').run(to, from);
  db.prepare('UPDATE OR IGNORE recharge_orders SET account_id = ? WHERE account_id = ?').run(to, from);
  db.prepare('UPDATE OR IGNORE outfits SET account_id = ? WHERE account_id = ?').run(to, from);
}
