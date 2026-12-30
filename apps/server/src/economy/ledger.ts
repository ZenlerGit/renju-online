import type { DatabaseSync } from 'node:sqlite';
import type { Currency, LedgerRow, TxKind } from '@renju/core';

/**
 * 账本：复式记账，数据结构照 TigerBeetle 的账户 + 转账。
 * - 一笔（econ_tx）带一个幂等键 idem，同一个键第二次记直接返回第一次那笔，不再动余额。
 * - 一笔里有几条分录（econ_entries），同一种币加起来必须是 0：玩家多了多少，系统账户就少了多少。
 * - 玩家账户余额不能为负；系统账户（来源和去处，比如充值、商店）可以为负，负多少就是发出去多少。
 * - 只追加不修改：退款、扣回都另记一笔。
 */

export interface Leg {
  account: string;
  currency: Currency;
  amount: number;
}

export interface TxInput {
  kind: TxKind;
  idem: string;
  userId: string | null;
  ref?: string | null;
  note?: string;
  by?: string | null;
  at?: number;
}

export class NotEnough extends Error {
  readonly currency: Currency;
  constructor(currency: Currency) {
    super(`not-enough-${currency}`);
    this.currency = currency;
  }
}

export const userAccount = (uid: string, c: Currency): string => `u:${uid}:${c}`;
/** 系统账户：充值发的钻石记在 sys:pay:diamond，商店收回的记在 sys:shop:<币> */
export const sysAccount = (name: string, c: Currency): string => `sys:${name}:${c}`;

export class Ledger {
  private readonly db: DatabaseSync;
  private depth = 0;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** 里面的读写要么全成要么全不成；可以套着用 */
  atomic<T>(fn: () => T): T {
    const name = `econ${this.depth++}`;
    this.db.exec(`SAVEPOINT ${name}`);
    try {
      const out = fn();
      this.db.exec(`RELEASE ${name}`);
      return out;
    } catch (e) {
      this.db.exec(`ROLLBACK TO ${name}`);
      this.db.exec(`RELEASE ${name}`);
      throw e;
    } finally {
      this.depth--;
    }
  }

  /** 记一笔；idem 记过就返回那一笔、dup 为真。分录可以为空：只占住这个键，表示这件事处理过了 */
  post(tx: TxInput, legs: Leg[]): { id: number; dup: boolean } {
    return this.atomic(() => {
      const old = this.db.prepare('SELECT id FROM econ_tx WHERE idem = ?').get(tx.idem) as { id: number } | undefined;
      if (old) return { id: Number(old.id), dup: true };
      const live = legs.filter((l) => l.amount !== 0);
      const sums = new Map<Currency, number>();
      for (const l of live) {
        if (!Number.isSafeInteger(l.amount)) throw new Error('bad-amount');
        sums.set(l.currency, (sums.get(l.currency) ?? 0) + l.amount);
      }
      for (const [c, s] of sums) if (s !== 0) throw new Error(`unbalanced-${c}`);
      const at = tx.at ?? Date.now();
      const id = Number(
        this.db
          .prepare('INSERT INTO econ_tx (at, kind, idem, user_id, ref, note, by) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(at, tx.kind, tx.idem, tx.userId, tx.ref ?? null, tx.note ?? '', tx.by ?? null).lastInsertRowid,
      );
      const ensure = this.db.prepare('INSERT OR IGNORE INTO econ_accounts (id, owner, currency, balance, system) VALUES (?, ?, ?, 0, ?)');
      const bump = this.db.prepare('UPDATE econ_accounts SET balance = balance + ? WHERE id = ? RETURNING balance, system');
      const entry = this.db.prepare('INSERT INTO econ_entries (tx_id, account, currency, amount) VALUES (?, ?, ?, ?)');
      for (const l of live) {
        const system = l.account.startsWith('sys:');
        ensure.run(l.account, l.account.split(':')[1]!, l.currency, system ? 1 : 0);
        const after = bump.get(l.amount, l.account) as { balance: number; system: number };
        if (!after.system && Number(after.balance) < 0) throw new NotEnough(l.currency);
        entry.run(id, l.account, l.currency, l.amount);
      }
      return { id, dup: false };
    });
  }

  /** 这个键记过没有 */
  has(idem: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM econ_tx WHERE idem = ?').get(idem);
  }

  balance(account: string): number {
    const r = this.db.prepare('SELECT balance FROM econ_accounts WHERE id = ?').get(account) as { balance: number } | undefined;
    return r ? Number(r.balance) : 0;
  }

  /** 这个玩家的流水，新的在前；没动钱的只留通行证（领到东西） */
  history(uid: string, opts: { before?: number; limit?: number; kind?: TxKind } = {}): LedgerRow[] {
    const d = userAccount(uid, 'diamond');
    const p = userAccount(uid, 'points');
    const rows = this.db
      .prepare(
        `SELECT t.id, t.at, t.kind, t.note, t.ref, t.by,
                COALESCE(SUM(CASE WHEN e.account = ? THEN e.amount END), 0) AS diamond,
                COALESCE(SUM(CASE WHEN e.account = ? THEN e.amount END), 0) AS points
         FROM econ_tx t LEFT JOIN econ_entries e ON e.tx_id = t.id
         WHERE t.user_id = ? AND t.id < ? ${opts.kind ? 'AND t.kind = ?' : ''}
         GROUP BY t.id HAVING diamond != 0 OR points != 0 OR t.kind = 'pass' ORDER BY t.id DESC LIMIT ?`,
      )
      .all(d, p, uid, opts.before ?? Number.MAX_SAFE_INTEGER, ...(opts.kind ? [opts.kind] : []), opts.limit ?? 50) as Record<string, unknown>[];
    return rows.map((r) => ({ id: Number(r.id), at: Number(r.at), kind: r.kind as TxKind, diamond: Number(r.diamond), points: Number(r.points), note: String(r.note), ref: (r.ref as string | null) ?? null, by: (r.by as string | null) ?? null }));
  }

  /** 所有玩家的流水（后台看），可以按种类、玩家筛 */
  recent(opts: { kind?: TxKind; userId?: string; limit?: number } = {}): (LedgerRow & { userId: string | null })[] {
    const where: string[] = [];
    const args: string[] = [];
    if (opts.kind) (where.push('t.kind = ?'), args.push(opts.kind));
    if (opts.userId) (where.push('t.user_id = ?'), args.push(opts.userId));
    const rows = this.db
      .prepare(
        `SELECT t.id, t.at, t.kind, t.note, t.ref, t.by, t.user_id,
                COALESCE(SUM(CASE WHEN e.account LIKE 'u:%:diamond' THEN e.amount END), 0) AS diamond,
                COALESCE(SUM(CASE WHEN e.account LIKE 'u:%:points' THEN e.amount END), 0) AS points
         FROM econ_tx t LEFT JOIN econ_entries e ON e.tx_id = t.id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         GROUP BY t.id HAVING diamond != 0 OR points != 0 OR t.kind = 'pass' ORDER BY t.id DESC LIMIT ?`,
      )
      .all(...args, opts.limit ?? 200) as Record<string, unknown>[];
    return rows.map((r) => ({ id: Number(r.id), at: Number(r.at), kind: r.kind as TxKind, diamond: Number(r.diamond), points: Number(r.points), note: String(r.note), ref: (r.ref as string | null) ?? null, by: (r.by as string | null) ?? null, userId: (r.user_id as string | null) ?? null }));
  }

  /** 从 since 起这个玩家某种进账加起来多少（每日上限用） */
  gainedSince(uid: string, kind: TxKind, currency: Currency, since: number): number {
    const r = this.db
      .prepare('SELECT COALESCE(SUM(e.amount), 0) AS n FROM econ_tx t JOIN econ_entries e ON e.tx_id = t.id WHERE t.user_id = ? AND t.kind = ? AND t.at >= ? AND e.account = ?')
      .get(uid, kind, since, userAccount(uid, currency)) as { n: number };
    return Number(r.n);
  }

  /** 对账：每个账户的余额和分录加起来对不对、每种币全账本加起来是不是 0；返回对不上的 */
  verify(): { bad: { account: string; balance: number; sum: number }[]; totals: Record<string, number>; accounts: number; txs: number } {
    const bad = (
      this.db
        .prepare('SELECT a.id AS account, a.balance, COALESCE(SUM(e.amount), 0) AS sum FROM econ_accounts a LEFT JOIN econ_entries e ON e.account = a.id GROUP BY a.id HAVING a.balance != sum')
        .all() as { account: string; balance: number; sum: number }[]
    ).map((r) => ({ account: String(r.account), balance: Number(r.balance), sum: Number(r.sum) }));
    const totals: Record<string, number> = {};
    for (const r of this.db.prepare('SELECT currency, SUM(balance) AS n FROM econ_accounts GROUP BY currency').all() as { currency: string; n: number }[]) totals[r.currency] = Number(r.n);
    const accounts = Number((this.db.prepare('SELECT COUNT(*) AS n FROM econ_accounts').get() as { n: number }).n);
    const txs = Number((this.db.prepare('SELECT COUNT(*) AS n FROM econ_tx').get() as { n: number }).n);
    return { bad, totals, accounts, txs };
  }

  /** 系统账户的余额：发出去和收回来各多少 */
  systemBalances(): { account: string; balance: number }[] {
    return (this.db.prepare("SELECT id AS account, balance FROM econ_accounts WHERE system = 1 ORDER BY id").all() as { account: string; balance: number }[]).map((r) => ({ account: String(r.account), balance: Number(r.balance) }));
  }
}
