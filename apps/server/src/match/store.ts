import type { DatabaseSync } from 'node:sqlite';
import { quickPoints, type GameResult, type MatchMode, type Rating } from '@renju/core';

/** 后台看各种玩法用的数 */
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
  }

  /** 这个人最近几局快速开局的输赢，从早到晚：1 赢、0 和、-1 输 */
  quickResults(accountId: string, limit = 20): number[] {
    const rows = this.db
      .prepare(`SELECT g.result, gp.team FROM matches m JOIN game_players gp ON gp.game_id = m.game_id AND gp.account_id = ? JOIN games g ON g.id = m.game_id
                WHERE m.mode = 'quick' AND g.result IS NOT NULL ORDER BY m.id DESC LIMIT ?`)
      .all(accountId, limit) as { result: string; team: number }[];
    return rows.reverse().map((r) => {
      const res = JSON.parse(r.result) as GameResult;
      return res.kind === 'draw' ? 0 : res.winner === r.team ? 1 : -1;
    });
  }

  /** 这个人在快速开局里攒了几分 */
  quickPoints(accountId: string): number {
    const r = this.db
      .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(json_extract(g.result, '$.winner') = gp.team), 0) AS wins
                FROM matches m JOIN game_players gp ON gp.game_id = m.game_id AND gp.account_id = ? JOIN games g ON g.id = m.game_id
                WHERE m.mode = 'quick' AND g.result IS NOT NULL`)
      .get(accountId) as { n: number; wins: number };
    return r.wins * quickPoints(true) + (r.n - r.wins) * quickPoints(false);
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
