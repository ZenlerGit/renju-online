import type { DatabaseSync } from 'node:sqlite';
import { beijingDay, energyAt, type AgeBand, type EconomyConfig, type EnergyState, type LedgerReason, type LedgerRow } from '@renju/core';

export interface Wallet {
  coins: number;
  energy: EnergyState;
  age: AgeBand | null;
}
export interface Order {
  id: string;
  accountId: string;
  pack: string;
  yuan: number;
  coins: number;
  channel: string;
  provider: string;
  state: 'new' | 'paid' | 'refunded';
  createdAt: number;
  paidAt: number | null;
}
interface Entry {
  delta: number;
  reason: LedgerReason;
  /** 哪件事：同一个人、同一种原因、同一件事只记一次；null 是不用防重复的 */
  ref: string | null;
  note?: string;
}

const ORDER = 'id, account_id AS accountId, pack, yuan, coins, channel, provider, state, created_at AS createdAt, paid_at AS paidAt';

/** 账本：余额只能通过记流水改。体力的自然恢复在下一次变动时补记一条 */
export class EconomyStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** 要么都成要么都不成；已经在一个事务里就跟着外面的 */
  tx<T>(run: () => T): T {
    if (this.db.isTransaction) return run();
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

  /** 现在有多少；还没有过钱包的是 0 金币、满体力 */
  wallet(id: string, c: EconomyConfig['energy'], now: number): Wallet {
    const r = this.db.prepare('SELECT coins, energy, energy_at AS at, age FROM economy_wallets WHERE account_id = ?').get(id) as { coins: number; energy: number; at: number; age: AgeBand | null } | undefined;
    return r ? { coins: r.coins, energy: energyAt({ value: r.energy, at: r.at }, now, c), age: r.age } : { coins: 0, energy: { value: c.max, at: now }, age: null };
  }

  /** 建好钱包，把这段时间恢复的体力记进流水 */
  private settle(id: string, c: EconomyConfig['energy'], now: number): Wallet {
    const old = this.db.prepare('SELECT energy FROM economy_wallets WHERE account_id = ?').get(id) as { energy: number } | undefined;
    const w = this.wallet(id, c, now);
    if (!old) {
      this.db.prepare('INSERT INTO economy_wallets (account_id, energy, energy_at) VALUES (?, ?, ?)').run(id, w.energy.value, now);
      this.write(id, 'energy', { delta: w.energy.value, reason: 'start', ref: 'start' }, w.energy.value, now);
    } else {
      this.db.prepare('UPDATE economy_wallets SET energy = ?, energy_at = ? WHERE account_id = ?').run(w.energy.value, w.energy.at, id);
      if (w.energy.value !== old.energy) this.write(id, 'energy', { delta: w.energy.value - old.energy, reason: 'regen', ref: null }, w.energy.value, now);
    }
    return w;
  }

  private write(id: string, kind: 'coin' | 'energy', e: Entry, balance: number, now: number): void {
    this.db
      .prepare('INSERT INTO economy_ledger (account_id, kind, delta, balance, reason, ref, note, day, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, kind, e.delta, balance, e.reason, e.ref, e.note ?? '', beijingDay(now), now);
  }

  has(id: string, kind: 'coin' | 'energy', reason: LedgerReason, ref: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM economy_ledger WHERE account_id = ? AND kind = ? AND reason = ? AND ref = ?').get(id, kind, reason, ref);
  }

  /** 记一笔。done 记上了；again 这件事已经记过；short 不够扣（退款和后台调整能扣成负数） */
  add(id: string, kind: 'coin' | 'energy', e: Entry, c: EconomyConfig['energy'], now: number): 'done' | 'again' | 'short' {
    return this.tx(() => {
      if (e.ref !== null && this.has(id, kind, e.reason, e.ref)) return 'again';
      const w = this.settle(id, c, now);
      const next = (kind === 'coin' ? w.coins : w.energy.value) + e.delta;
      if (e.delta < 0 && next < 0 && !(kind === 'coin' && (e.reason === 'refund' || e.reason === 'admin'))) return 'short';
      this.db.prepare(`UPDATE economy_wallets SET ${kind === 'coin' ? 'coins' : 'energy'} = ? WHERE account_id = ?`).run(next, id);
      this.write(id, kind, e, next, now);
      return 'done';
    });
  }

  /** 这种原因的流水一共几条、加起来多少；给了 day 只算那天 */
  sum(id: string, kind: 'coin' | 'energy', reason: LedgerReason, day?: string): { n: number; total: number } {
    return this.db
      .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(delta), 0) AS total FROM economy_ledger WHERE account_id = ? AND kind = ? AND reason = ?${day ? ' AND day = ?' : ''}`)
      .get(id, kind, reason, ...(day ? [day] : [])) as { n: number; total: number };
  }

  ledger(id: string, limit: number, before?: number): LedgerRow[] {
    return this.db
      .prepare(`SELECT id, kind, delta, balance, reason, ref, note, at FROM economy_ledger WHERE account_id = ?${before ? ' AND id < ?' : ''} ORDER BY id DESC LIMIT ?`)
      .all(id, ...(before ? [before] : []), limit) as unknown as LedgerRow[];
  }

  createdAt(id: string): number {
    return (this.db.prepare('SELECT created_at AS at FROM accounts WHERE id = ?').get(id) as { at: number } | undefined)?.at ?? 0;
  }

  // ---------- 玩了什么 ----------

  opened(id: string, play: string, ref: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM economy_plays WHERE account_id = ? AND play = ? AND ref = ?').get(id, play, ref);
  }
  open(id: string, play: string, ref: string, now: number): void {
    this.db.prepare('INSERT OR IGNORE INTO economy_plays (account_id, play, ref, at) VALUES (?, ?, ?, ?)').run(id, play, ref, now);
  }
  /** 记下赢了；没开始过的、已经记过的返回 false */
  won(id: string, play: string, ref: string, day: string): boolean {
    return this.db.prepare('UPDATE economy_plays SET won_day = ? WHERE account_id = ? AND play = ? AND ref = ? AND won_day IS NULL').run(day, id, play, ref).changes > 0;
  }
  wonToday(id: string, plays: string[], day: string): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM economy_plays WHERE account_id = ? AND won_day = ? AND play IN (${plays.map(() => '?').join(',')})`).get(id, day, ...plays) as { n: number }).n;
  }
  /** 从 from 起下完的对局，不到 minMoves 手的不算 */
  gamesSince(id: string, from: number, minMoves: number): number {
    return (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM game_players p JOIN games g ON g.id = p.game_id WHERE p.account_id = ? AND g.ended_at >= ? AND json_array_length(g.actions) >= ?')
        .get(id, from, minMoves) as { n: number }
    ).n;
  }

  // ---------- 外观 ----------

  items(id: string): { id: string; worn: boolean }[] {
    return (this.db.prepare('SELECT item_id AS id, worn FROM economy_items WHERE account_id = ? ORDER BY at').all(id) as { id: string; worn: number }[]).map((r) => ({ id: r.id, worn: !!r.worn }));
  }
  give(id: string, item: string, now: number): void {
    this.db.prepare('INSERT OR IGNORE INTO economy_items (account_id, item_id, at) VALUES (?, ?, ?)').run(id, item, now);
  }
  /** 换上 on，同一位置的其他几件换下 */
  wear(id: string, sameSlot: string[], on: string | null): void {
    this.tx(() => {
      const set = this.db.prepare('UPDATE economy_items SET worn = ? WHERE account_id = ? AND item_id = ?');
      for (const x of sameSlot) set.run(x === on ? 1 : 0, id, x);
    });
  }

  // ---------- 充值订单 ----------

  newOrder(o: Omit<Order, 'state' | 'paidAt'>): void {
    this.db
      .prepare('INSERT INTO economy_orders (id, account_id, pack, yuan, coins, channel, provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(o.id, o.accountId, o.pack, o.yuan, o.coins, o.channel, o.provider, o.createdAt);
  }
  order(orderId: string): Order | null {
    return (this.db.prepare(`SELECT ${ORDER} FROM economy_orders WHERE id = ?`).get(orderId) as unknown as Order | undefined) ?? null;
  }
  paid(orderId: string, providerRef: string, now: number): boolean {
    return this.db.prepare(`UPDATE economy_orders SET state = 'paid', provider_ref = ?, paid_at = ? WHERE id = ? AND state = 'new'`).run(providerRef, now, orderId).changes > 0;
  }
  refunded(orderId: string): boolean {
    return this.db.prepare(`UPDATE economy_orders SET state = 'refunded' WHERE id = ? AND state = 'paid'`).run(orderId).changes > 0;
  }
  /** 从 from 起充了多少元 */
  yuanSince(id: string, from: number): number {
    return (this.db.prepare(`SELECT COALESCE(SUM(yuan), 0) AS n FROM economy_orders WHERE account_id = ? AND state = 'paid' AND paid_at >= ?`).get(id, from) as { n: number }).n;
  }
  orders(id: string): Order[] {
    return this.db.prepare(`SELECT ${ORDER} FROM economy_orders WHERE account_id = ? AND state <> 'new' ORDER BY created_at DESC LIMIT 20`).all(id) as unknown as Order[];
  }

  // ---------- 后台 ----------

  setAge(id: string, age: AgeBand | null, c: EconomyConfig['energy'], now: number): void {
    this.tx(() => {
      this.settle(id, c, now);
      this.db.prepare('UPDATE economy_wallets SET age = ? WHERE account_id = ?').run(age, id);
    });
  }
  /** 按编号开头或名字找人，最近来过的在前 */
  find(text: string): { id: string; nickname: string }[] {
    const like = text.replace(/[\\%_]/g, '\\$&');
    return this.db
      .prepare(`SELECT id, nickname FROM accounts WHERE merged_into IS NULL AND (id LIKE ? ESCAPE '\\' OR nickname LIKE ? ESCAPE '\\') ORDER BY last_seen DESC LIMIT 20`)
      .all(`${like}%`, `%${like}%`) as { id: string; nickname: string }[];
  }
  /** 从 from 起每种原因一共进出多少、多少人 */
  flow(from: number): { kind: string; reason: LedgerReason; into: number; out: number; people: number }[] {
    return this.db
      .prepare(
        `SELECT kind, reason, SUM(MAX(delta, 0)) AS into_, SUM(MIN(delta, 0)) AS out_, COUNT(DISTINCT account_id) AS people
         FROM economy_ledger WHERE at >= ? GROUP BY kind, reason ORDER BY kind, SUM(ABS(delta)) DESC`,
      )
      .all(from)
      .map((r) => ({ kind: String(r.kind), reason: r.reason as LedgerReason, into: Number(r.into_), out: Number(r.out_), people: Number(r.people) }));
  }

  /** 并号：金币和外观归到 to，体力留 to 自己的；两边的流水都留着，各记一条转出转入 */
  merge(from: string, to: string, now = Date.now()): void {
    const w = this.db.prepare('SELECT coins, energy, energy_at AS at, age FROM economy_wallets WHERE account_id = ?').get(from) as { coins: number; energy: number; at: number; age: string | null } | undefined;
    if (!w) return;
    const run = (sql: string, ...args: (string | number | null)[]) => void this.db.prepare(sql).run(...args);
    if (!this.db.prepare('SELECT 1 FROM economy_wallets WHERE account_id = ?').get(to)) {
      run('INSERT INTO economy_wallets (account_id, energy, energy_at, age) VALUES (?, ?, ?, ?)', to, w.energy, w.at, w.age);
      this.write(to, 'energy', { delta: w.energy, reason: 'start', ref: 'start' }, w.energy, now);
    }
    if (w.coins) {
      const had = (this.db.prepare('SELECT coins FROM economy_wallets WHERE account_id = ?').get(to) as { coins: number }).coins;
      run('UPDATE economy_wallets SET coins = 0 WHERE account_id = ?', from);
      this.write(from, 'coin', { delta: -w.coins, reason: 'merge', ref: to }, 0, now);
      run('UPDATE economy_wallets SET coins = ? WHERE account_id = ?', had + w.coins, to);
      this.write(to, 'coin', { delta: w.coins, reason: 'merge', ref: from }, had + w.coins, now);
    }
    run('UPDATE economy_items SET worn = 0 WHERE account_id = ?', from);
    run('UPDATE OR IGNORE economy_items SET account_id = ? WHERE account_id = ?', to, from);
    run('UPDATE OR IGNORE economy_plays SET account_id = ? WHERE account_id = ?', to, from);
    run('UPDATE economy_orders SET account_id = ? WHERE account_id = ?', to, from);
  }
}
