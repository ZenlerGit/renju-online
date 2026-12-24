import type { DatabaseSync } from 'node:sqlite';
import { AbilityBuilder, createMongoAbility, subject } from '@casl/ability';

/**
 * 权限：谁能看锁定的内容。grants 一行是一次发放，写明怎么来的（source）和凭什么（ref）。
 * 内容只问「有没有这个权限」，不问怎么来的；以后加看广告、付费，就是多一种 source。
 */

/** 学习里一把锁要的权限：learn:<目录的键>，锁在哪一级就是哪一级的键 */
export const learnPerm = (key: string): string => `learn:${key}`;
/** 采纳了、但不是为了解锁的意见：只记采纳，不开任何东西 */
export const ADOPTED_PERM = 'adopted';

export type GrantSource = 'feedback';

export class Perms {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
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
    `);
  }

  /** 同一件事只发一次；收回过的再发就恢复。until 是到期时间，空的是永久 */
  give(userId: string, perm: string, source: GrantSource, ref: string, until: number | null = null): void {
    this.db
      .prepare('INSERT INTO grants (user_id, perm, source, ref, at, until) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (source, ref, perm) DO UPDATE SET at = excluded.at, until = excluded.until, revoked = NULL WHERE revoked IS NOT NULL')
      .run(userId, perm, source, ref, Date.now(), until);
  }

  revoke(source: GrantSource, ref: string): void {
    this.db.prepare('UPDATE grants SET revoked = ? WHERE source = ? AND ref = ? AND revoked IS NULL').run(Date.now(), source, ref);
  }

  /** 这个人现在有的权限 */
  held(userId: string | null): string[] {
    return userId
      ? (this.db.prepare('SELECT DISTINCT perm FROM grants WHERE user_id = ? AND revoked IS NULL AND (until IS NULL OR until > ?)').all(userId, Date.now()) as { perm: string }[]).map((r) => r.perm)
      : [];
  }

  /** 这个人能不能看：没锁的都能看，锁了的要有 need 这个权限 */
  canRead(userId: string | null, item: { state: 'open' | 'lock'; need?: string }): boolean {
    const have = this.held(userId);
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can('read', 'Content', { state: 'open' });
    if (have.length) can('read', 'Content', { state: 'lock', need: { $in: have } });
    return build().can('read', subject('Content', { ...item }));
  }
}
