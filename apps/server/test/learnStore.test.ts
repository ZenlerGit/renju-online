import { expect, it } from 'vitest';
import { LearnStore } from '../src/learn/store.ts';
import { DatabaseSync } from 'node:sqlite';

it('打开时清掉整份的新手谱，别的开局谱和课留着', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE learn_item (kind TEXT, id TEXT, json TEXT, at INTEGER, PRIMARY KEY (kind, id))');
  const add = (kind: string, id: string, v: unknown) => db.prepare('INSERT INTO learn_item VALUES (?, ?, ?, 0)').run(kind, id, JSON.stringify(v));
  add('opening', 'o-1', { title: '花月', starter: true });
  add('opening', 'o-2', { title: '花月' });
  add('lesson', 'l-1', { title: '课' });
  add('steps', 'starter', { picks: ['花月/甲/F8'] });
  expect(new LearnStore(db).items().map((r) => r.id)).toEqual(['l-1', 'o-2', 'starter']);
});
