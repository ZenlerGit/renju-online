import type { DatabaseSync } from 'node:sqlite';
import { Umzug } from 'umzug';
import * as base from './0001-base.ts';
import * as oldColumns from './0002-old-columns.ts';
import * as gamePlayers from './0003-game-players.ts';
import * as fairGames from './0004-fair-games.ts';
import * as recognizeReports from './0005-recognize-reports.ts';
import * as personaStyle from './0006-persona-style.ts';
import * as personaLife from './0007-persona-life.ts';

/**
 * 数据库迁移，按顺序跑，跑过的记在 migrations 表里。
 * 要改表结构：新建一个编号文件，在这里加一行；已经上线的迁移不再改。
 */
export const MIGRATIONS: { name: string; up: (db: DatabaseSync) => void }[] = [
  { name: '0001-base', up: base.up },
  { name: '0002-old-columns', up: oldColumns.up },
  { name: '0003-game-players', up: gamePlayers.up },
  { name: '0004-fair-games', up: fairGames.up },
  { name: '0005-recognize-reports', up: recognizeReports.up },
  { name: '0006-persona-style', up: personaStyle.up },
  { name: '0007-persona-life', up: personaLife.up },
];

/** 把没跑过的迁移一次跑完，返回这次跑了哪些；中途出错整批撤销，库保持原样 */
export async function migrate(db: DatabaseSync, migrations = MIGRATIONS): Promise<string[]> {
  const umzug = new Umzug({
    context: db,
    logger: undefined,
    migrations: migrations.map((m) => ({ name: m.name, up: async () => m.up(db) })),
    storage: {
      async executed() {
        return (db.prepare('SELECT name FROM migrations').all() as { name: string }[]).map((r) => r.name);
      },
      async logMigration({ name }) {
        db.prepare('INSERT INTO migrations (name, at) VALUES (?, ?)').run(name, Date.now());
      },
      async unlogMigration({ name }) {
        db.prepare('DELETE FROM migrations WHERE name = ?').run(name);
      },
    },
  });
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    const done = await umzug.up();
    db.exec('COMMIT');
    return done.map((m) => m.name);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
