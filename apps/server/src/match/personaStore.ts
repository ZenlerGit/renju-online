import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Persona } from '@renju/core';

type Row = Omit<Persona, 'on' | 'openings'> & { active: number; openings: string };
/** 一次心得：在哪个局面下了哪个点，这一方最后赢没赢 */
export interface Lesson {
  spot: string;
  cell: number;
  won: boolean;
}

/** personas 表里除编号、时间以外的列，和 Persona 里对应的名字 */
const COLUMNS = { level: 'level', peak: 'peak', tricky: 'tricky', pace: 'pace', attack: 'attack', four: 'four', openings: 'openings', soft: 'soft', quit: 'quit', from: 'from_hour', to: 'to_hour', daily: 'daily', cap: 'cap', active: 'active' } as const;
const KEYS = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];
const NAMES = Object.values(COLUMNS);

/** 分身名单和它们的开局心得；名字、头像在 accounts 里，和普通账号一样 */
export class PersonaStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  list(): Persona[] {
    const rows = this.db
      .prepare(`SELECT a.id, a.nickname, a.avatar, ${KEYS.map((k) => `p.${COLUMNS[k]} AS "${k}"`).join(', ')} FROM personas p JOIN accounts a ON a.id = p.account_id ORDER BY p.level, p.created_at`)
      .all() as unknown as Row[];
    return rows.map(({ active, openings, ...p }) => ({ ...p, openings: JSON.parse(openings) as string[], on: active === 1 }));
  }

  /** 存一个；id 空着是新建。没有这个分身返回 false */
  save({ id, nickname, avatar, on, openings, ...p }: Persona): boolean {
    const now = Date.now();
    const row = { ...p, openings: JSON.stringify(openings), active: on ? 1 : 0 };
    const values = KEYS.map((k) => row[k]);
    if (!id) {
      const made = randomUUID();
      this.db.prepare('INSERT INTO accounts (id, nickname, avatar, created_at, last_seen) VALUES (?, ?, ?, ?, ?)').run(made, nickname, avatar, now, now);
      this.db.prepare(`INSERT INTO personas (account_id, created_at, ${NAMES.join(', ')}) VALUES (?, ?, ${NAMES.map(() => '?').join(', ')})`).run(made, now, ...values);
      return true;
    }
    if (!this.db.prepare(`UPDATE personas SET ${NAMES.map((n) => `${n} = ?`).join(', ')} WHERE account_id = ?`).run(...values, id).changes) return false;
    this.db.prepare('UPDATE accounts SET nickname = ?, avatar = ? WHERE id = ?').run(nickname, avatar, id);
    return true;
  }

  /** 从 from 起开了几盘 */
  gamesSince(id: string, from: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.account_id = ? AND g.started_at >= ?').get(id, from) as { n: number }).n;
  }

  /** 在这个局面下过的点：几盘、赢几盘 */
  lessons(id: string, spot: string): { cell: number; games: number; won: number }[] {
    return this.db.prepare('SELECT cell, games, won FROM persona_lessons WHERE account_id = ? AND spot = ?').all(id, spot) as { cell: number; games: number; won: number }[];
  }

  learn(id: string, list: readonly Lesson[]): void {
    const put = this.db.prepare('INSERT INTO persona_lessons (account_id, spot, cell, games, won) VALUES (?, ?, ?, 1, ?) ON CONFLICT DO UPDATE SET games = games + 1, won = won + excluded.won');
    for (const l of list) put.run(id, l.spot, l.cell, l.won ? 1 : 0);
  }
}
