import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../src/db.ts';
import { MIGRATIONS, migrate } from '../src/migrations/index.ts';

const names = MIGRATIONS.map((m) => m.name);
const all = (db: DatabaseSync, sql: string) => db.prepare(sql).all().map((r) => ({ ...r }));
const tables = (db: DatabaseSync) => all(db, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) => r.name);

let dir = '';
let file = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'renju-migrate-'));
  file = join(dir, 'renju.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 造一个没有迁移记录的老库：只跑前 n 条的建表语句，再放几行数据 */
function oldDb(n: number): DatabaseSync {
  const db = new DatabaseSync(file);
  for (const m of MIGRATIONS.slice(0, n)) m.up(db);
  db.exec(`
    INSERT INTO rooms VALUES ('123456', 'user-aaaa', '{}', 1, 1, 1);
    INSERT INTO games VALUES ('g1', '123456', 1, '{}', '[["user-aaaa"],["bot:1","user-bbbb"]]', '{}', '[]', NULL, 1, 2);
    INSERT INTO games VALUES ('g2', '123456', 2, '{}', '坏数据', '{}', '[]', NULL, 1, 2);
    INSERT INTO user_events (event, user_id, at) VALUES ('login', 'user-aaaa', 5);
  `);
  return db;
}

describe('数据库迁移', () => {
  it('新库从头建好并记下跑过的迁移，再打开不重复跑', async () => {
    (await Store.open(file)).close();
    const db = new DatabaseSync(file);
    expect(all(db, 'SELECT name FROM migrations ORDER BY name').map((r) => r.name)).toEqual(names);
    expect(await migrate(db)).toEqual([]);
    db.close();
  });

  it('只有基础表的老库：数据都在，补出谁下过哪一局、行为日志的界面模式和出题的表', async () => {
    oldDb(1).close();
    (await Store.open(file)).close();
    const db = new DatabaseSync(file);
    expect(all(db, 'SELECT id FROM games ORDER BY id')).toEqual([{ id: 'g1' }, { id: 'g2' }]);
    expect(all(db, 'SELECT * FROM game_players ORDER BY team')).toEqual([
      { game_id: 'g1', account_id: 'user-aaaa', team: 0 },
      { game_id: 'g1', account_id: 'user-bbbb', team: 1 },
    ]);
    expect(all(db, 'SELECT event, ui_mode FROM user_events')).toEqual([{ event: 'login', ui_mode: null }]);
    expect(tables(db)).toEqual(expect.arrayContaining(['user_events_daily', 'custom_puzzles', 'puzzle_answers']));
    db.close();
  });

  it('表已经齐了、只是没有迁移记录的老库：题目、答案、日志汇总原样留着', async () => {
    const old = oldDb(4);
    old.exec(`
      INSERT INTO game_players VALUES ('g1', 'user-aaaa', 0);
      INSERT INTO user_events_daily VALUES ('2026-12-22', 'login', 'full', 3, 2);
      INSERT INTO custom_puzzles VALUES ('10000001', 'user-aaaa', 'renju', 'black', 'h8', 'h9', 'k', '题', '', 'open', 1, 1, 1, 1, 1);
      INSERT INTO puzzle_answers (puzzle_id, account_id, moves, created_at) VALUES ('10000001', 'user-bbbb', 'i9', 2);
    `);
    const dump = (db: DatabaseSync) => tables(db).filter((t) => t !== 'migrations').map((t) => [t, all(db, `SELECT * FROM ${t}`)]);
    const before = dump(old);
    old.close();
    (await Store.open(file)).close();
    const db = new DatabaseSync(file);
    expect(dump(db)).toEqual(before);
    db.close();
  });

  it('中途出错：这一批全部撤销，库保持原样', async () => {
    const db = oldDb(1);
    const before = tables(db);
    const bad = { name: '9999-bad', up: (d: DatabaseSync) => { d.exec('CREATE TABLE half (id INTEGER)'); d.exec('不是 SQL'); } };
    await expect(migrate(db, [...MIGRATIONS, bad])).rejects.toThrow();
    expect(tables(db)).toEqual(before);
    expect(await migrate(db)).toEqual(names);
    db.close();
  });
});
