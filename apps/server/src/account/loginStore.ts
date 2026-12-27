import type { DatabaseSync } from 'node:sqlite';
import { NICKNAME_MAX } from '@renju/core';

/** 存到账号里的东西和各自最多几条 */
export const SYNC_LIMITS: Record<string, number> = { myGames: 200, favorites: 500, puzzleProgress: 1, learnProgress: 1000 };
const DELETED_KEEP_MS = 90 * 24 * 60 * 60_000;

export interface SyncItem {
  kind: string;
  id: string;
  updatedAt: number;
  /** null 是删掉了 */
  data: unknown;
}
/** same：就是刚传上来的那份，不再带内容 */
export type SyncReply = SyncItem | { kind: string; id: string; updatedAt: number; same: true };

export interface DeviceRow {
  value: string;
  name: string;
  lastUsed: number;
}

/** 比名字用：不分大小写、全角半角，空格不算 */
export const nameKey = (name: string): string => name.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** 登录账号用的表：邮箱、名字、扫码连过（link）和设备在 identities，密码在 accounts，棋谱收藏进度在 sync_items */
export class LoginStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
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
    `);
    const cols = db.prepare('PRAGMA table_info(identities)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'name')) db.exec(`ALTER TABLE identities ADD COLUMN name TEXT NOT NULL DEFAULT ''`);
  }

  private tx<T>(run: () => T): T {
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

  emailOf(accountId: string): string | null {
    const r = this.db.prepare(`SELECT value FROM identities WHERE account_id = ? AND kind = 'email'`).get(accountId) as { value: string } | undefined;
    return r?.value ?? null;
  }

  private has(accountId: string, kind: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM identities WHERE account_id = ? AND kind = ? LIMIT 1').get(accountId, kind);
  }

  /** 这个账号每种只有一个：换成 value */
  private setOne(accountId: string, kind: string, value: string): void {
    const now = Date.now();
    this.tx(() => {
      this.db.prepare('DELETE FROM identities WHERE account_id = ? AND kind = ?').run(accountId, kind);
      this.db.prepare('INSERT INTO identities (kind, value, account_id, created_at, last_used) VALUES (?, ?, ?, ?, ?)').run(kind, value, accountId, now, now);
    });
  }

  /** 换成这个邮箱（一个账号一个） */
  setEmail(accountId: string, email: string): void {
    this.setOne(accountId, 'email', email);
  }

  /** 名字归这个账号了没有（设过密码的才归） */
  ownsName(accountId: string): boolean {
    return this.has(accountId, 'name');
  }

  /** 这个名字归谁；没人占是 null */
  nameOwner(name: string): string | null {
    const r = this.db.prepare(`SELECT account_id FROM identities WHERE kind = 'name' AND value = ?`).get(nameKey(name)) as { account_id: string } | undefined;
    return r?.account_id ?? null;
  }

  /** 名字给这个账号；别人占着返回 false */
  claimName(accountId: string, name: string): boolean {
    const owner = this.nameOwner(name);
    if (owner && owner !== accountId) return false;
    this.setOne(accountId, 'name', nameKey(name));
    return true;
  }

  /** 被占了的名字换几个能用的：后面加数字 */
  freeNames(name: string, n = 3): string[] {
    const out: string[] = [];
    for (let i = 2; out.length < n; i++) {
      const tail = String(i);
      const next = Array.from(name).slice(0, NICKNAME_MAX - tail.length).join('') + tail;
      if (!this.nameOwner(next)) out.push(next);
    }
    return out;
  }

  /** 扫码连过别的设备 */
  setLinked(accountId: string): void {
    this.setOne(accountId, 'link', accountId);
  }

  /** 登录过的账号（不是游客） */
  isMember(accountId: string): boolean {
    return this.has(accountId, 'email') || this.has(accountId, 'name') || this.has(accountId, 'link');
  }

  /** 所有设备都退出了还能不能再登录 */
  canReturn(accountId: string): boolean {
    return this.has(accountId, 'email') || this.has(accountId, 'name');
  }

  passwordOf(accountId: string): string | null {
    const r = this.db.prepare('SELECT password_hash FROM accounts WHERE id = ?').get(accountId) as { password_hash: string | null } | undefined;
    return r?.password_hash ?? null;
  }

  setPassword(accountId: string, hash: string): void {
    this.db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(hash, accountId);
  }

  devices(accountId: string): DeviceRow[] {
    return this.db.prepare(`SELECT value, name, last_used AS lastUsed FROM identities WHERE account_id = ? AND kind = 'device' ORDER BY last_used DESC`).all(accountId) as unknown as DeviceRow[];
  }

  nameDevice(value: string, name: string): void {
    this.db.prepare(`UPDATE identities SET name = ? WHERE kind = 'device' AND value = ?`).run(name, value);
  }

  /** 退出一台设备：钥匙记成已退出，那台设备下次打开就知道自己被退出了 */
  signOut(accountId: string, value: string): void {
    this.db.prepare(`UPDATE identities SET kind = 'device-out' WHERE kind = 'device' AND account_id = ? AND value = ?`).run(accountId, value);
  }

  signOutOthers(accountId: string, keep: string): void {
    this.db.prepare(`UPDATE identities SET kind = 'device-out' WHERE kind = 'device' AND account_id = ? AND value <> ?`).run(accountId, keep);
  }

  /** 游客的对局、出的题、答案、解锁、反馈都归到登录的账号 */
  merge(from: string, to: string): void {
    this.tx(() => {
      const run = (sql: string, ...args: string[]) => void this.db.prepare(sql).run(...args);
      const mine = 'WHERE id IN (SELECT game_id FROM game_players WHERE account_id = ?)';
      run(`UPDATE games SET roster = replace(roster, ?, ?), nicknames = replace(nicknames, ?, ?), actions = replace(actions, ?, ?) ${mine}`, from, to, from, to, from, to, from);
      run('UPDATE OR IGNORE game_players SET account_id = ? WHERE account_id = ?', to, from);
      run('DELETE FROM game_players WHERE account_id = ?', from);
      run('UPDATE custom_puzzles SET author_id = ? WHERE author_id = ?', to, from);
      run('UPDATE puzzle_answers SET account_id = ? WHERE account_id = ?', to, from);
      run('UPDATE grants SET user_id = ? WHERE user_id = ?', to, from);
      run('UPDATE feedback SET user_id = ? WHERE user_id = ?', to, from);
      run('UPDATE accounts SET merged_into = ? WHERE id = ?', to, from);
      run(`UPDATE identities SET kind = 'device-out' WHERE kind = 'device' AND account_id = ?`, from);
    });
  }

  /**
   * 同步：先收下传上来的，再给出 since 之后变过的。
   * 同一条留改得晚的；残局进度别的设备先改过（rev 比 since 大）就不收，由网页合并好再传。
   */
  sync(accountId: string, since: number, items: SyncItem[]): { rev: number; items: SyncReply[] } {
    return this.tx(() => {
      this.db.prepare('DELETE FROM sync_items WHERE account_id = ? AND data IS NULL AND updated_at < ?').run(accountId, Date.now() - DELETED_KEEP_MS);
      const last = (this.db.prepare('SELECT COALESCE(MAX(rev), 0) AS r FROM sync_items WHERE account_id = ?').get(accountId) as { r: number }).r;
      const rev = last + 1;
      const get = this.db.prepare('SELECT rev, updated_at, data IS NULL AS gone FROM sync_items WHERE account_id = ? AND kind = ? AND id = ?');
      const count = this.db.prepare('SELECT COUNT(*) AS n FROM sync_items WHERE account_id = ? AND kind = ? AND data IS NOT NULL');
      const put = this.db.prepare('INSERT INTO sync_items (account_id, kind, id, rev, updated_at, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET rev = excluded.rev, updated_at = excluded.updated_at, data = excluded.data');
      const took = new Set<string>();
      for (const it of items) {
        const old = get.get(accountId, it.kind, it.id) as { rev: number; updated_at: number; gone: number } | undefined;
        if (old && (old.updated_at > it.updatedAt || (it.kind === 'puzzleProgress' && old.rev > since))) continue;
        if (it.data !== null && (!old || old.gone) && (count.get(accountId, it.kind) as { n: number }).n >= SYNC_LIMITS[it.kind]!) continue;
        put.run(accountId, it.kind, it.id, rev, it.updatedAt, it.data === null ? null : JSON.stringify(it.data));
        took.add(`${it.kind}/${it.id}`);
      }
      const rows = this.db.prepare('SELECT kind, id, updated_at, data FROM sync_items WHERE account_id = ? AND rev > ?').all(accountId, since) as { kind: string; id: string; updated_at: number; data: string | null }[];
      return {
        rev: took.size ? rev : last,
        items: rows.map((r) => {
          const base = { kind: r.kind, id: r.id, updatedAt: r.updated_at };
          return took.has(`${r.kind}/${r.id}`) ? { ...base, same: true as const } : { ...base, data: r.data === null ? null : (JSON.parse(r.data) as unknown) };
        }),
      };
    });
  }
}
