import type { DatabaseSync } from 'node:sqlite';

/** 谁下过哪一局；表是空的就从历史对局的座位里补（机器人不算） */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS game_players (
      game_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      team INTEGER NOT NULL,
      PRIMARY KEY (game_id, account_id)
    );
    CREATE INDEX IF NOT EXISTS game_players_account ON game_players(account_id, game_id);
  `);
  const count = (db.prepare('SELECT COUNT(*) AS c FROM game_players').get() as { c: number }).c;
  if (count > 0) return;
  const rows = db.prepare('SELECT id, roster FROM games').all() as { id: string; roster: string }[];
  if (rows.length === 0) return;
  const insert = db.prepare('INSERT OR IGNORE INTO game_players (game_id, account_id, team) VALUES (?, ?, ?)');
  for (const r of rows) {
    try {
      const roster = JSON.parse(r.roster) as [string[], string[]];
      for (const team of [0, 1] as const) {
        for (const id of roster[team] ?? []) {
          if (id && !id.startsWith('bot:')) insert.run(r.id, id, team);
        }
      }
    } catch {
      /* 跳过异常记录 */
    }
  }
}
