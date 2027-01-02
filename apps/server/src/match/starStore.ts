import type { DatabaseSync } from 'node:sqlite';
import { carryStar, newStar, segName, type StarConfig, type StarState } from '@renju/core';

const DAY_MS = 86_400_000;
/** 现在第几赛季、几时开始，存在 meta 表里 */
const SEASON_KEY = 'star_season';

export interface Season {
  n: number;
  startedAt: number;
}

/** 赛季和每个人的段位。一人一赛季一行，换赛季不用批量改：新赛季第一次用到时由上一行换算 */
export class StarStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** 现在的赛季：没有就从第 1 个开始，到期了换下一个。排位开着时才调用，关着时赛季不往前走 */
  season(c: StarConfig, now: number): Season & { endsAt: number } {
    const saved = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(SEASON_KEY) as { value: string } | undefined;
    let s = saved ? (JSON.parse(saved.value) as Season) : null;
    if (!s || now >= s.startedAt + c.days * DAY_MS) {
      s = { n: (s?.n ?? 0) + 1, startedAt: now };
      this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(SEASON_KEY, JSON.stringify(s));
    }
    return { ...s, endsAt: s.startedAt + c.days * DAY_MS };
  }

  /** 这个人第 n 赛季的成绩；这赛季还没下过的由最近下过的那季退回，从没下过是 null */
  find(accountId: string, n: number, c: StarConfig): StarState | null {
    const row = this.db.prepare('SELECT season, seg, stars, score, best, games, streak, buffer FROM star_ranks WHERE account_id = ? AND season <= ? ORDER BY season DESC LIMIT 1').get(accountId, n) as (StarState & { season: number }) | undefined;
    if (!row) return null;
    const { season, ...s } = row;
    return season === n ? s : carryStar(s.best, c);
  }

  get(accountId: string, n: number, c: StarConfig): StarState {
    return this.find(accountId, n, c) ?? newStar(c);
  }

  /** 所有赛季一共下过几局算星的 */
  games(accountId: string): number {
    return (this.db.prepare('SELECT COALESCE(SUM(games), 0) AS n FROM star_ranks WHERE account_id = ?').get(accountId) as { n: number }).n;
  }

  save(accountId: string, n: number, s: StarState, c: StarConfig): void {
    this.db
      .prepare('INSERT OR REPLACE INTO star_ranks (account_id, season, seg, stars, score, best, games, streak, buffer, title, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(accountId, n, s.seg, s.stars, s.score, s.best, s.games, s.streak, s.buffer, segName(s.best, c), Date.now());
  }

  /** 第 n 赛季以前的称号，新的在前 */
  history(accountId: string, n: number): { n: number; title: string }[] {
    const rows = this.db.prepare('SELECT season AS n, title FROM star_ranks WHERE account_id = ? AND season < ? ORDER BY season DESC').all(accountId, n) as { n: number; title: string }[];
    return rows.map((r) => ({ ...r }));
  }
}
