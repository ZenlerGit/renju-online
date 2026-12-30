import type { DatabaseSync } from 'node:sqlite';

export interface TidyResult {
  accounts: number;
  /** 没起过名字、也没留下任何东西的账号 */
  useless: string[];
}

/**
 * 整理玩家数据，只认浏览器编号：没起过名字、又什么都没留下的账号删掉。
 * 删掉的人再来时会带着同一个编号重新注册。write 是 false 时只算不改。
 */
export function tidyPlayers(db: DatabaseSync, write: boolean): TidyResult {
  const all = <T>(sql: string) => db.prepare(sql).all() as T[];
  const keep = new Set<string>();
  for (const g of all<{ nicknames: string }>('SELECT nicknames FROM games')) {
    for (const id of Object.keys(JSON.parse(g.nicknames) as Record<string, string>)) keep.add(id);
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
  const useless = accounts.filter((a) => !a.nickname && !a.merged_into && !a.password_hash && !keep.has(a.id)).map((a) => a.id);
  if (write) {
    db.exec('BEGIN IMMEDIATE');
    try {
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
  return { accounts: accounts.length, useless };
}
