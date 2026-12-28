import type { DatabaseSync } from 'node:sqlite';

/** 有迁移记录之前的库，表是老样子：缺的列补上（新库建表时已经有，这里什么都不做） */
const COLUMNS: [table: string, column: string, type: string][] = [
  ['user_events', 'ui_mode', 'TEXT'],
  ['feedback', 'hidden', 'INTEGER NOT NULL DEFAULT 0'],
  ['feedback', 'unlock', 'TEXT'],
  ['identities', 'name', "TEXT NOT NULL DEFAULT ''"],
  ['custom_puzzles', 'board', "TEXT NOT NULL DEFAULT ''"],
  // 以前出的题都是只摆自己一方的，算 VCF
  ['custom_puzzles', 'kind', "TEXT NOT NULL DEFAULT 'vcf'"],
  ['puzzle_answers', 'opened_at', 'INTEGER'],
  ['puzzle_answers', 'judge_note', "TEXT NOT NULL DEFAULT ''"],
];

export function up(db: DatabaseSync): void {
  for (const [table, column, type] of COLUMNS) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}
