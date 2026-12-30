import type { DatabaseSync } from 'node:sqlite';

/** 图片识谱「识别不准」的上报，见 recognizeReports.ts；原图存在数据目录，这里只记文件名 */
export function up(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS recognize_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      user_id TEXT,
      ip TEXT,
      ua TEXT,
      image TEXT NOT NULL UNIQUE,
      reason TEXT NOT NULL,
      read TEXT,
      edited TEXT,
      meta TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new',
      label TEXT
    );
    CREATE INDEX IF NOT EXISTS recognize_reports_user ON recognize_reports(user_id, at);
    CREATE INDEX IF NOT EXISTS recognize_reports_ip ON recognize_reports(ip, at);
  `);
}
