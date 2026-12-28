import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../src/db.ts';
import { MIGRATIONS, migrate } from '../src/migrations/index.ts';

const names = MIGRATIONS.map((m) => m.name);
const all = (db: DatabaseSync, sql: string) => db.prepare(sql).all().map((r) => ({ ...r }));
const tables = (db: DatabaseSync) => all(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name as string);
const columns = (db: DatabaseSync, t: string) => all(db, `PRAGMA table_info(${t})`).map((c) => c.name as string);
const dump = (db: DatabaseSync) => tables(db).filter((t) => t !== 'migrations').map((t) => [t, columns(db, t), all(db, `SELECT * FROM ${t}`)]);

let dir = '';
let file = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'renju-migrate-'));
  file = join(dir, 'renju.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 有迁移记录之前的老库：表是早先的样子，缺后来加的列，还没有谁下过哪一局 */
function oldDb(): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE rooms (id TEXT PRIMARY KEY, host_id TEXT NOT NULL, config TEXT NOT NULL, games_played INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_active INTEGER NOT NULL);
    CREATE TABLE games (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, number INTEGER NOT NULL, config TEXT NOT NULL, roster TEXT NOT NULL, nicknames TEXT NOT NULL, actions TEXT NOT NULL, result TEXT, started_at INTEGER NOT NULL, ended_at INTEGER);
    CREATE TABLE feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, nickname TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE user_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, user_id TEXT, nickname TEXT, room_id TEXT, mode TEXT, detail TEXT, ip TEXT, ua TEXT, at INTEGER NOT NULL);
    CREATE TABLE identities (kind TEXT NOT NULL, value TEXT NOT NULL, account_id TEXT NOT NULL, created_at INTEGER NOT NULL, last_used INTEGER NOT NULL, PRIMARY KEY (kind, value));
    CREATE TABLE custom_puzzles (id TEXT PRIMARY KEY, author_id TEXT NOT NULL, rule TEXT NOT NULL, side TEXT NOT NULL, black TEXT NOT NULL, white TEXT NOT NULL, pos_key TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, likes INTEGER NOT NULL DEFAULT 0, answers INTEGER NOT NULL DEFAULT 0, pending INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, published_at INTEGER NOT NULL);
    CREATE TABLE puzzle_answers (id INTEGER PRIMARY KEY AUTOINCREMENT, puzzle_id TEXT NOT NULL, account_id TEXT NOT NULL, moves TEXT NOT NULL, verdict TEXT NOT NULL DEFAULT '', review_line TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, reviewed_at INTEGER);
    INSERT INTO rooms VALUES ('123456', 'user-aaaa', '{}', 2, 1, 1);
    INSERT INTO games VALUES ('g1', '123456', 1, '{}', '[["user-aaaa"],["bot:1","user-bbbb"]]', '{}', '[]', NULL, 1, 2);
    INSERT INTO games VALUES ('g2', '123456', 2, '{}', '坏数据', '{}', '[]', NULL, 1, 2);
    INSERT INTO feedback (user_id, nickname, text, at) VALUES ('user-aaaa', '甲', '好玩', 3);
    INSERT INTO user_events (event, user_id, at) VALUES ('visit', 'user-aaaa', 5);
    INSERT INTO identities VALUES ('device', 'k', 'user-aaaa', 1, 1);
    INSERT INTO custom_puzzles (id, author_id, rule, side, black, white, pos_key, status, created_at, published_at) VALUES ('10000000', 'user-aaaa', 'renju', 'black', 'h8', 'i9', 'k', 'open', 1, 1);
    INSERT INTO puzzle_answers (puzzle_id, account_id, moves, created_at) VALUES ('10000000', 'user-bbbb', 'i9', 2);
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

  it('老库：数据都在，缺的列补上并带默认值，补出谁下过哪一局', async () => {
    oldDb().close();
    const store = await Store.open(file);
    expect(store.listFeedback()[0]).toMatchObject({ text: '好玩', hidden: false });
    expect(store.puzzles.get('10000000')).toMatchObject({ board: '', kind: 'vcf', black: 'h8' });
    store.close();
    const db = new DatabaseSync(file);
    expect(all(db, 'SELECT id FROM games ORDER BY id')).toEqual([{ id: 'g1' }, { id: 'g2' }]);
    expect(all(db, 'SELECT * FROM game_players ORDER BY team')).toEqual([
      { game_id: 'g1', account_id: 'user-aaaa', team: 0 },
      { game_id: 'g1', account_id: 'user-bbbb', team: 1 },
    ]);
    expect(all(db, 'SELECT event, ui_mode FROM user_events')).toEqual([{ event: 'visit', ui_mode: null }]);
    expect(all(db, 'SELECT name FROM identities')).toEqual([{ name: '' }]);
    expect(all(db, 'SELECT opened_at, judge_note FROM puzzle_answers')).toEqual([{ opened_at: null, judge_note: '' }]);
    expect(tables(db)).toEqual(expect.arrayContaining(['learn_item', 'grants', 'sync_items', 'news', 'ratings', 'matches', 'personas']));
    db.close();
  });

  it('补过列的老库和新建的库表结构一样', async () => {
    oldDb().close();
    (await Store.open(file)).close();
    const fresh = join(dir, 'fresh.db');
    (await Store.open(fresh)).close();
    const a = new DatabaseSync(file);
    const b = new DatabaseSync(fresh);
    expect(tables(a)).toEqual(tables(b));
    for (const t of tables(b)) expect(columns(a, t)).toEqual(columns(b, t));
    a.close();
    b.close();
  });

  it('表已经齐了、只是没有迁移记录的库：结构和数据原样留着', async () => {
    const full = new DatabaseSync(file);
    for (const m of MIGRATIONS) m.up(full);
    full.exec(`
      INSERT INTO games VALUES ('g1', 'r', 1, '{}', '[["user-aaaa"],[]]', '{}', '[]', NULL, 1, 2);
      INSERT INTO game_players VALUES ('g1', 'user-zzzz', 0);
      INSERT INTO user_events_daily VALUES ('2026-12-22', 'visit', 'full', 3, 2);
      INSERT INTO news VALUES ('n-000000000001', '{}', 1, 1, 1);
    `);
    const before = dump(full);
    full.close();
    (await Store.open(file)).close();
    const db = new DatabaseSync(file);
    expect(dump(db)).toEqual(before);
    db.close();
  });

  it('中途出错：这一批全部撤销，库保持原样', async () => {
    const db = oldDb();
    const before = dump(db);
    const bad = { name: '9999-bad', up: (d: DatabaseSync) => { d.exec('CREATE TABLE half (id INTEGER)'); d.exec('不是 SQL'); } };
    await expect(migrate(db, [...MIGRATIONS, bad])).rejects.toThrow();
    expect(dump(db)).toEqual(before);
    expect(tables(db)).not.toContain('migrations');
    expect(await migrate(db)).toEqual(names);
    db.close();
  });
});
