import type { DatabaseSync } from 'node:sqlite';
import type { MatchMode, Rating } from '@renju/core';

/** 后台看两种玩法用的数 */
export interface MatchStats {
  mode: MatchMode;
  /** 配上几局、其中几局有分身、几局下完了 */
  matched: number;
  withBot: number;
  done: number;
  /** 没配上就走了的次数 */
  quit: number;
  /** 配上的平均等几秒 */
  waitSeconds: number;
}

/** 匹配记录和段位分 */
export class MatchStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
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
    `);
  }

  /** 这个人的分，键见 ratingMode */
  ratings(accountId: string): Record<string, Rating> {
    const rows = this.db.prepare('SELECT mode, score, rd, vol, games FROM ratings WHERE account_id = ?').all(accountId) as unknown as (Rating & { mode: string })[];
    return Object.fromEntries(rows.map(({ mode, ...r }) => [mode, { ...r }]));
  }

  saveRating(accountId: string, mode: string, r: Rating): void {
    this.db
      .prepare('INSERT INTO ratings (account_id, mode, score, rd, vol, games, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET score = excluded.score, rd = excluded.rd, vol = excluded.vol, games = excluded.games, updated_at = excluded.updated_at')
      .run(accountId, mode, r.score, r.rd, r.vol, r.games, Date.now());
  }

  /** 记一次匹配；没配上就走了的 roomId 是 null。返回记录编号 */
  add(m: { mode: MatchMode; rule: string; size: number; players: string[]; bots: number; waitedMs: number; roomId: string | null }): number {
    const r = this.db
      .prepare('INSERT INTO matches (mode, rule, size, players, bots, waited_ms, room_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(m.mode, m.rule, m.size, JSON.stringify(m.players), m.bots, Math.round(m.waitedMs), m.roomId, Date.now());
    return Number(r.lastInsertRowid);
  }

  finish(id: number, gameId: string): void {
    this.db.prepare('UPDATE matches SET game_id = ? WHERE id = ?').run(gameId, id);
  }

  stats(from: number): MatchStats[] {
    return this.db
      .prepare(
        `SELECT mode, COUNT(room_id) AS matched, COALESCE(SUM(room_id IS NOT NULL AND bots > 0), 0) AS withBot, COUNT(game_id) AS done,
                COALESCE(SUM(room_id IS NULL), 0) AS quit, ROUND(COALESCE(AVG(CASE WHEN room_id IS NOT NULL THEN waited_ms END), 0) / 1000, 1) AS waitSeconds
         FROM matches WHERE created_at >= ? GROUP BY mode`,
      )
      .all(from) as unknown as MatchStats[];
  }
}
