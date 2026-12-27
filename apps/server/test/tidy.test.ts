import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createGuestAccountProvider } from '../src/account/guest.ts';
import { tidyPlayers } from '../src/account/tidy.ts';
import { Store } from '../src/db.ts';

it('整理玩家：每个编号取最后一次自己写的名字，什么都没留下的删掉', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'renju-tidy-')), 'a.db');
  const store = new Store(file);
  const p = createGuestAccountProvider(store);
  const id = (s: string) => `player-${s}`;
  const add = (s: string, account: string, ...names: string[]) => {
    p.register(id(s));
    store.updateAccountProfile(id(s), account, '', 1);
    names.forEach((nickname, i) => store.addUserEvent({ event: 'visit', userId: id(s), nickname, roomId: null, mode: null, detail: null, ip: null, ua: null, at: i + 1 }));
  };
  add('covered', '淡定熊猫27', '老张', '老张二', '淡定熊猫27');
  add('once', '棋手', '小李');
  add('stale', '旧名', '旧名', '新名');
  add('fresh', '刚改的', '以前的');
  add('chatty', '快乐企鹅33', '快乐企鹅33');
  store.addFeedback({ userId: id('chatty'), nickname: '快乐企鹅33', text: '好玩', at: 1, unlock: null } as never);
  add('empty', '棋手 0123', '棋手 0123');
  const db = new DatabaseSync(file);
  const names = () => Object.fromEntries(['covered', 'once', 'stale', 'fresh', 'chatty', 'empty'].map((s) => [s, store.getAccount(id(s))?.nickname]));
  const before = names();
  expect(tidyPlayers(db, false).renamed).toHaveLength(3);
  expect(names()).toEqual(before);
  expect(tidyPlayers(db, true).useless).toEqual([id('empty')]);
  expect(names()).toEqual({ covered: '老张二', once: '小李', stale: '新名', fresh: '刚改的', chatty: '快乐企鹅33', empty: undefined });
  expect(tidyPlayers(db, true)).toMatchObject({ renamed: [], useless: [] });
  // 删掉的人再来，编号还是原来的
  expect(p.register(id('empty')).userId).toBe(id('empty'));
  db.close();
});
