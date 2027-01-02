#!/usr/bin/env bash
# 每日备份，保留 14 天：
# 数据库用 SQLite 的 VACUUM INTO 生成一致的快照（服务运行中也安全）；
# 数据目录里的文件（题库、开局库和截图、学习内容、头像、语音、开屏、首页图……）用 rsync 做每天一份的快照，
# 没变的文件和前一天的硬链接到同一份，只占一份空间。
set -euo pipefail
DIR=/var/backups/renju
DATA=/var/lib/renju
DB=$DATA/renju.db
STAMP=$(date +%Y%m%d-%H%M)
mkdir -p "$DIR/files"

OUT="$DIR/renju-$STAMP.db"
/opt/node24/bin/node --no-warnings -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
db.exec("VACUUM INTO " + JSON.stringify(process.argv[2]).replace(/"/g, "'"'"'"));
db.close();' "$DB" "$OUT"
gzip -f "$OUT"
find "$DIR" -maxdepth 1 -name 'renju-*.db.gz' -mtime +14 -delete
echo "数据库备份完成：$OUT.gz ($(du -h "$OUT.gz" | cut -f1))"

command -v rsync >/dev/null || apt-get install -y rsync >/dev/null
PREV=$(ls -1d "$DIR"/files/20* 2>/dev/null | tail -1 || true)
# 第一份是整份复制：剩余空间不到数据目录的 1.5 倍就不做，免得把盘写满（以后每天只多出改过的文件）
if [[ -z "$PREV" ]]; then
  need=$(du -sk --exclude="renju.db*" "$DATA" | cut -f1)
  free=$(df -Pk "$DIR" | awk "NR==2{print \$4}")
  if (( free < need * 3 / 2 )); then
    echo "文件备份没做：数据目录 $((need / 1024)) MB，备份盘只剩 $((free / 1024)) MB" >&2
    exit 1
  fi
fi
rsync -a --delete --exclude='renju.db*' --exclude='*.tmp' --exclude='control.sock' ${PREV:+--link-dest="$PREV"} "$DATA"/ "$DIR/files/$STAMP"/
# rsync 把快照目录的修改时间设成数据目录的，不能按 mtime 删；按名字留最新的 14 份
ls -1d "$DIR"/files/20* | head -n -14 | xargs -r rm -rf
echo "文件备份完成：$DIR/files/$STAMP（总共占 $(du -sh "$DIR/files" | cut -f1)）"
