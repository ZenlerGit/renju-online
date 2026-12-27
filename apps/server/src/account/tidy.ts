import type { DatabaseSync } from 'node:sqlite';
import { isDefaultNickname } from '@renju/core';

export interface TidyResult {
  accounts: number;
  /** 名字换成自己写的那个 */
  renamed: { id: string; from: string; to: string }[];
  /** 没写过名字、也没留下任何东西的账号 */
  useless: string[];
}

/**
 * 整理玩家数据，只认浏览器编号：
 * 名字换成这个编号最后一次自己写的（默认名不算，从来没写过的不动）；什么都没留下的账号删掉。
 * 删掉的人再来时会带着同一个编号重新注册。write 是 false 时只算不改。
 */
export function tidyPlayers(db: DatabaseSync, write: boolean): TidyResult {
  const all = <T>(sql: string) => db.prepare(sql).all() as T[];
  const last = new Map<string, { name: string; at: number }>();
  const used = new Map<string, Set<string>>();
  const saw = (id: string | null, name: string | null, at: number) => {
    if (!id || !name || isDefaultNickname(name)) return;
    used.set(id, (used.get(id) ?? new Set()).add(name));
    if (at >= (last.get(id)?.at ?? 0)) last.set(id, { name, at });
  };
  const keep = new Set<string>();
  for (const g of all<{ nicknames: string; started_at: number }>('SELECT nicknames, started_at FROM games')) {
    for (const [id, name] of Object.entries(JSON.parse(g.nicknames) as Record<string, string>)) {
      saw(id, name, g.started_at);
      keep.add(id);
    }
  }
  for (const t of ['user_events', 'chat', 'feedback']) {
    for (const r of all<{ user_id: string | null; nickname: string | null; at: number }>(`SELECT user_id, nickname, at FROM ${t}`)) saw(r.user_id, r.nickname, r.at);
  }
  // 哪张表里留着这个编号就算有用；玩家日志只是来过，设备钥匙人人都有，不算
  for (const { name: t } of all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`)) {
    if (t === 'user_events') continue;
    for (const { name: c } of all<{ name: string }>(`PRAGMA table_info("${t}")`)) {
      if (!/^(user|account|author|host|player)_id$/.test(c)) continue;
      const where = t === 'identities' ? `WHERE kind NOT IN ('device', 'device-out')` : '';
      for (const r of all<{ id: string | null }>(`SELECT DISTINCT "${c}" AS id FROM "${t}" ${where}`)) if (r.id) keep.add(r.id);
    }
  }
  const accounts = all<{ id: string; nickname: string; password_hash: string | null; merged_into: string | null }>('SELECT id, nickname, password_hash, merged_into FROM accounts');
  const renamed: TidyResult['renamed'] = [];
  const useless: string[] = [];
  for (const a of accounts) {
    if (a.merged_into) continue;
    const own = last.get(a.id)?.name;
    // 账号上的名字是自己写的、又没在别处出现过：改完名还没来得及用，它才是最新的
    const newest = isDefaultNickname(a.nickname) || used.get(a.id)?.has(a.nickname) ? own : a.nickname;
    if (newest && newest !== a.nickname) renamed.push({ id: a.id, from: a.nickname, to: newest });
    if (!newest && !a.password_hash && !keep.has(a.id)) useless.push(a.id);
  }
  if (write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const rename = db.prepare('UPDATE accounts SET nickname = ? WHERE id = ?');
      for (const r of renamed) rename.run(r.to, r.id);
      const dropKeys = db.prepare('DELETE FROM identities WHERE account_id = ?');
      const drop = db.prepare('DELETE FROM accounts WHERE id = ?');
      for (const id of useless) {
        dropKeys.run(id);
        drop.run(id);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return { accounts: accounts.length, renamed, useless };
}
