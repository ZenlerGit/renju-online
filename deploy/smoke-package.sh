#!/usr/bin/env bash
# 检查发布包能不能跑：解压到空目录，照 renju-online.service 的方式启动，看接口和网页有没有回应。
# 用法：bash deploy/smoke-package.sh <包.tar.gz>
set -euo pipefail

DIR=$(mktemp -d)
PID=
trap '[[ -z "$PID" ]] || kill "$PID" 2>/dev/null || true; rm -rf "$DIR"' EXIT
mkdir "$DIR/app" "$DIR/data"
tar -xzf "$1" -C "$DIR/app"

if [[ -n "$(find "$DIR/app/node_modules" -name '*.node')" ]]; then
  echo "包里有原生模块，和服务器环境有关，不能直接换上" >&2
  exit 1
fi

cd "$DIR/app/apps/server"
PORT=18787 HOST=127.0.0.1 DB_FILE="$DIR/data/renju.db" NODE_ENV=production \
  node --experimental-strip-types --no-warnings=ExperimentalWarning src/index.ts > "$DIR/log" 2>&1 &
PID=$!

for _ in $(seq 30); do
  sleep 1
  if [[ "$(curl -s --unix-socket "$DIR/data/control.sock" http://localhost/active-games || true)" == 0 ]]; then
    curl -fsS -o /dev/null http://127.0.0.1:18787/
    curl -fsS -o /dev/null http://127.0.0.1:18787/api/site
    curl -fsS -o /dev/null http://127.0.0.1:18787/sanshou/index.json
    curl -fsS -o /dev/null http://127.0.0.1:18787/vcf/manifest.json
    cat "$DIR/log"
    echo "发布包能启动"
    exit 0
  fi
done
cat "$DIR/log"
echo "发布包 30 秒内没启动" >&2
exit 1
