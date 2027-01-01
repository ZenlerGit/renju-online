import type { DatabaseSync } from 'node:sqlite';

/** 分身的风格设置：进攻性、冲四习惯、爱下的开局（JSON 数组）；缺的列补上 */
const COLUMNS: [column: string, type: string][] = [
  ['attack', 'INTEGER NOT NULL DEFAULT 0'],
  ['four', 'INTEGER NOT NULL DEFAULT 1'],
  ['openings', "TEXT NOT NULL DEFAULT '[]'"],
];

export function up(db: DatabaseSync): void {
  const cols = db.prepare('PRAGMA table_info(personas)').all() as { name: string }[];
  for (const [column, type] of COLUMNS) {
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE personas ADD COLUMN ${column} ${type}`);
  }
}
