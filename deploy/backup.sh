#!/usr/bin/env bash
# 每日备份数据库：用 SQLite 的 VACUUM INTO 生成一致的快照（服务运行中也安全），保留 14 天。
set -euo pipefail
DIR=/var/backups/renju
DB=/var/lib/renju/renju.db
mkdir -p "$DIR"
OUT="$DIR/renju-$(date +%Y%m%d-%H%M).db"
/opt/node24/bin/node --no-warnings -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
db.exec("VACUUM INTO " + JSON.stringify(process.argv[2]).replace(/"/g, "'"'"'"));
db.close();' "$DB" "$OUT"
gzip -f "$OUT"
find "$DIR" -name 'renju-*.db.gz' -mtime +14 -delete
echo "备份完成：$OUT.gz ($(du -h "$OUT.gz" | cut -f1))"
