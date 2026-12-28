import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { oldNames } from '../src/account/oldNames.ts';
import { migrate } from '../src/migrations/index.ts';

it('只列名字是系统起的账号，自己起的、空的、分身、并掉的都不列，数据不动', async () => {
  const db = new DatabaseSync(':memory:');
  await migrate(db);
  const names = ['棋手', '棋手 0123', '淡定熊猫27', '棋手老张', '淡定熊猫', '棋手 12', '小明', '', '机灵白鹤11', '安静考拉30'];
  names.forEach((n, i) => db.prepare('INSERT INTO accounts (id, nickname, created_at, last_seen) VALUES (?, ?, 1, ?)').run(`p${i}`, n, i));
  db.prepare(`INSERT INTO personas (account_id, level, tricky, pace, active, created_at) VALUES ('p8', 1, 0, 1, 1, 1)`).run();
  db.prepare(`UPDATE accounts SET merged_into = 'p6' WHERE id = 'p9'`).run();
  db.prepare(`INSERT INTO game_players VALUES ('g1', 'p1', 0)`).run();
  db.prepare(`INSERT INTO identities (kind, value, account_id, created_at, last_used) VALUES ('email', 'a@x.com', 'p1', 1, 1)`).run();
  const before = JSON.stringify(db.prepare('SELECT * FROM accounts').all());
  const r = oldNames(db);
  expect(r).toMatchObject({ total: 8, empty: 1 });
  expect(r.list.map((a) => [a.id, a.games, a.email])).toEqual([['p2', 0, false], ['p1', 1, true], ['p0', 0, false]]);
  expect(JSON.stringify(db.prepare('SELECT * FROM accounts').all())).toBe(before);
});
