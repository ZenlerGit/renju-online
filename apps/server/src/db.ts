import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { GameConfig, GameRecord } from '@renju/core';

/**
 * 持久化：房间永不删除，每局单独保存（第 1 阶段起就存，供复盘与棋谱使用）。
 * 使用 Node 内置的 SQLite，无需安装数据库或原生依赖。
 */

export interface RoomRow {
  id: string;
  hostId: string;
  config: GameConfig;
  gamesPlayed: number;
  createdAt: number;
}

export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        host_id TEXT NOT NULL,
        config TEXT NOT NULL,
        games_played INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_active INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        number INTEGER NOT NULL,
        config TEXT NOT NULL,
        roster TEXT NOT NULL,
        nicknames TEXT NOT NULL,
        actions TEXT NOT NULL,
        result TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS games_room ON games(room_id, number);
    `);
  }

  roomExists(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM rooms WHERE id = ?').get(id);
  }

  insertRoom(row: RoomRow): void {
    this.db
      .prepare('INSERT INTO rooms (id, host_id, config, games_played, created_at, last_active) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, row.hostId, JSON.stringify(row.config), row.gamesPlayed, row.createdAt, row.createdAt);
  }

  getRoom(id: string): RoomRow | null {
    const r = this.db.prepare('SELECT * FROM rooms WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      hostId: String(r.host_id),
      config: JSON.parse(String(r.config)) as GameConfig,
      gamesPlayed: Number(r.games_played),
      createdAt: Number(r.created_at),
    };
  }

  updateRoom(id: string, fields: { hostId: string; config: GameConfig; gamesPlayed: number }): void {
    this.db
      .prepare('UPDATE rooms SET host_id = ?, config = ?, games_played = ?, last_active = ? WHERE id = ?')
      .run(fields.hostId, JSON.stringify(fields.config), fields.gamesPlayed, Date.now(), id);
  }

  saveGame(g: GameRecord): void {
    this.db
      .prepare(
        `INSERT INTO games (id, room_id, number, config, roster, nicknames, actions, result, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET actions = excluded.actions, result = excluded.result, ended_at = excluded.ended_at`,
      )
      .run(
        g.id,
        g.roomId,
        g.number,
        JSON.stringify(g.config),
        JSON.stringify(g.roster),
        JSON.stringify(g.nicknames),
        JSON.stringify(g.actions),
        g.result ? JSON.stringify(g.result) : null,
        g.startedAt,
        g.endedAt,
      );
  }

  private toRecord(r: Record<string, unknown>): GameRecord {
    return {
      id: String(r.id),
      roomId: String(r.room_id),
      number: Number(r.number),
      config: JSON.parse(String(r.config)),
      roster: JSON.parse(String(r.roster)),
      nicknames: JSON.parse(String(r.nicknames)),
      actions: JSON.parse(String(r.actions)),
      result: r.result ? JSON.parse(String(r.result)) : null,
      startedAt: Number(r.started_at),
      endedAt: r.ended_at == null ? null : Number(r.ended_at),
    };
  }

  /** 房间里最近的一局（进行中或已结束）。 */
  latestGame(roomId: string): GameRecord | null {
    const r = this.db.prepare('SELECT * FROM games WHERE room_id = ? ORDER BY number DESC LIMIT 1').get(roomId) as
      | Record<string, unknown>
      | undefined;
    return r ? this.toRecord(r) : null;
  }

  listGames(roomId: string, limit = 50): GameRecord[] {
    const rows = this.db.prepare('SELECT * FROM games WHERE room_id = ? ORDER BY number DESC LIMIT ?').all(roomId, limit) as Record<
      string,
      unknown
    >[];
    return rows.map((r) => this.toRecord(r));
  }

  close(): void {
    this.db.close();
  }
}
