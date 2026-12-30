import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createGuestAccountProvider } from '../src/account/guest.ts';
import { tidyPlayers } from '../src/account/tidy.ts';
import { Store } from '../src/db.ts';

it('整理玩家：没起过名字又什么都没留下的删掉，其他不动', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'renju-tidy-')), 'a.db');
  const store = await Store.open(file);
  const p = createGuestAccountProvider(store);
  const id = (s: string) => `player-${s}`;
  for (const s of ['named', 'chatty', 'empty']) {
    p.register(id(s));
    store.addUserEvent({ event: 'visit', userId: id(s), nickname: null, roomId: null, mode: null, detail: null, ip: null, ua: null, at: 1 });
  }
  p.updateProfile(id('named'), '老张');
  store.addFeedback({ userId: id('chatty'), nickname: '棋手', text: '好玩', at: 1, unlock: null } as never);
  const db = new DatabaseSync(file);
  const names = () => ['named', 'chatty', 'empty'].map((s) => store.getAccount(id(s))?.nickname);
  expect(tidyPlayers(db, false).useless).toEqual([id('empty')]);
  expect(names()).toEqual(['老张', '', '']);
  expect(tidyPlayers(db, true).useless).toEqual([id('empty')]);
  expect(names()).toEqual(['老张', '', undefined]);
  expect(tidyPlayers(db, true).useless).toEqual([]);
  // 删掉的人再来，编号还是原来的
  expect(p.register(id('empty')).userId).toBe(id('empty'));
  db.close();
});
