import type { DatabaseSync } from 'node:sqlite';
import type { OrderRow, PassSlot, Platform } from '@renju/core';
import { Ledger } from './ledger.ts';

export interface PassRow {
  xp: number;
  paid: boolean;
  claimed: PassSlot[];
  day: string;
  dayXp: number;
  dayWin: boolean;
}

/** 经济系统的表：账本、订单、背包、通行证进度；配置存在 meta 表的 economy 键 */
export class EconStore {
  readonly ledger: Ledger;
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.ledger = new Ledger(db);
  }

  // ---------- 订单 ----------

  addOrder(o: OrderRow): void {
    this.db
      .prepare('INSERT INTO econ_orders (id, at, user_id, pack_id, price_fen, diamonds, status, provider, platform, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(o.id, o.at, o.userId, o.packId, o.priceFen, o.diamonds, o.status, o.provider, o.platform, o.paidAt);
  }

  order(id: string): OrderRow | null {
    const r = this.db.prepare('SELECT * FROM econ_orders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? orderOf(r) : null;
  }

  setOrder(id: string, status: OrderRow['status'], fields: { paidAt?: number; providerRef?: string } = {}): void {
    this.db.prepare('UPDATE econ_orders SET status = ?, paid_at = COALESCE(?, paid_at), provider_ref = COALESCE(?, provider_ref) WHERE id = ?').run(status, fields.paidAt ?? null, fields.providerRef ?? null, id);
  }

  orders(opts: { userId?: string; limit?: number } = {}): OrderRow[] {
    const rows = opts.userId
      ? this.db.prepare('SELECT * FROM econ_orders WHERE user_id = ? ORDER BY at DESC LIMIT ?').all(opts.userId, opts.limit ?? 200)
      : this.db.prepare('SELECT * FROM econ_orders ORDER BY at DESC LIMIT ?').all(opts.limit ?? 200);
    return (rows as Record<string, unknown>[]).map(orderOf);
  }

  /** 这个玩家从 since 起付了多少分（未成年人月限额用） */
  paidSince(uid: string, since: number): number {
    const r = this.db.prepare("SELECT COALESCE(SUM(price_fen), 0) AS n FROM econ_orders WHERE user_id = ? AND status = 'paid' AND paid_at >= ?").get(uid, since) as { n: number };
    return Number(r.n);
  }

  /** 这个玩家买过这一档没有（首充加送用） */
  boughtPack(uid: string, packId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM econ_orders WHERE user_id = ? AND pack_id = ? AND status IN ('paid', 'refunded')").get(uid, packId);
  }

  // ---------- 背包 ----------

  items(uid: string): Map<string, number> {
    const rows = this.db.prepare('SELECT item_id, count FROM econ_items WHERE user_id = ?').all(uid) as { item_id: string; count: number }[];
    return new Map(rows.map((r) => [String(r.item_id), Number(r.count)]));
  }

  addItem(uid: string, itemId: string, n: number, at: number): void {
    this.db.prepare('INSERT INTO econ_items (user_id, item_id, count, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, item_id) DO UPDATE SET count = count + excluded.count').run(uid, itemId, n, at);
  }

  // ---------- 通行证 ----------

  pass(uid: string, season: string): PassRow {
    const r = this.db.prepare('SELECT * FROM econ_pass WHERE user_id = ? AND season = ?').get(uid, season) as Record<string, unknown> | undefined;
    if (!r) return { xp: 0, paid: false, claimed: [], day: '', dayXp: 0, dayWin: false };
    return { xp: Number(r.xp), paid: !!r.paid, claimed: JSON.parse(String(r.claimed)) as PassSlot[], day: String(r.day), dayXp: Number(r.day_xp), dayWin: !!r.day_win };
  }

  savePass(uid: string, season: string, p: PassRow): void {
    this.db
      .prepare(
        `INSERT INTO econ_pass (user_id, season, xp, paid, claimed, day, day_xp, day_win) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, season) DO UPDATE SET xp = excluded.xp, paid = excluded.paid, claimed = excluded.claimed, day = excluded.day, day_xp = excluded.day_xp, day_win = excluded.day_win`,
      )
      .run(uid, season, p.xp, p.paid ? 1 : 0, JSON.stringify(p.claimed), p.day, p.dayXp, p.dayWin ? 1 : 0);
  }
}

function orderOf(r: Record<string, unknown>): OrderRow {
  return {
    id: String(r.id),
    at: Number(r.at),
    userId: String(r.user_id),
    packId: String(r.pack_id),
    priceFen: Number(r.price_fen),
    diamonds: Number(r.diamonds),
    status: r.status as OrderRow['status'],
    provider: String(r.provider),
    platform: r.platform as Platform,
    paidAt: r.paid_at == null ? null : Number(r.paid_at),
  };
}
