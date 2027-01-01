import type { DatabaseSync } from 'node:sqlite';

/** 分身的最高长到几级、好不好说话、爱不爱认输、出没时间、每天盘数、分数上限；缺的列补上 */
const COLUMNS: [column: string, value: number][] = [
  ['peak', 1],
  ['soft', 1],
  ['quit', 2],
  ['from_hour', 0],
  ['to_hour', 24],
  ['daily', 0],
  ['cap', 0],
];

export function up(db: DatabaseSync): void {
  const cols = db.prepare('PRAGMA table_info(personas)').all() as { name: string }[];
  for (const [column, value] of COLUMNS) {
    if (cols.some((c) => c.name === column)) continue;
    db.exec(`ALTER TABLE personas ADD COLUMN ${column} INTEGER NOT NULL DEFAULT ${value}`);
    if (column === 'peak') db.exec('UPDATE personas SET peak = level');
  }
  // 每个分身自己下棋攒的开局心得：在哪个局面下了哪个点，几盘、赢几盘
  db.exec(`
    CREATE TABLE IF NOT EXISTS persona_lessons (
      account_id TEXT NOT NULL,
      spot TEXT NOT NULL,
      cell INTEGER NOT NULL,
      games INTEGER NOT NULL,
      won INTEGER NOT NULL,
      PRIMARY KEY (account_id, spot, cell)
    ) WITHOUT ROWID;
  `);
}
