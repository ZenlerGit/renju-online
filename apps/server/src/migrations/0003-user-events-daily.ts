import type { DatabaseSync } from 'node:sqlite';

/** 行为日志记界面模式，明细按天汇总 */
export function up(db: DatabaseSync): void {
  const cols = db.prepare('PRAGMA table_info(user_events)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'ui_mode')) db.exec('ALTER TABLE user_events ADD COLUMN ui_mode TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_events_daily (
      day TEXT NOT NULL,
      event TEXT NOT NULL,
      ui_mode TEXT NOT NULL DEFAULT '',
      n INTEGER NOT NULL,
      users INTEGER NOT NULL,
      PRIMARY KEY (day, event, ui_mode)
    );
  `);
}
