#!/usr/bin/env bash
# 打发布包：在 GitHub Actions 上 npm run build 之后运行（.github/workflows/package.yml），服务器不跑这个脚本。
# 用法：bash deploy/package.sh <提交号> <输出目录>
# 产出 renju-<提交号>.tar.gz 和同名 .sha256。包里是服务端跑起来要的全部东西，deploy/update.sh 解压后直接换上。
set -euo pipefail

COMMIT=$1
mkdir -p "$2"
OUT=$(cd "$2" && pwd)
cd "$(dirname "$0")/.."

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
STAGE=$TMP/app
mkdir "$STAGE"

# 代码、题库、部署脚本、打包好的网页；开局知识库服务端直接从 public 读
tar -cf - --exclude=node_modules --exclude=test --exclude=apps/server/data \
  package.json package-lock.json data deploy packages apps/server \
  apps/web/package.json apps/web/public/opening-book apps/web/dist | tar -xf - -C "$STAGE"

# 只装服务端的生产依赖（纯 JS，没有原生模块）
(cd "$STAGE" && npm ci --omit=dev --workspace=@renju/server --ignore-scripts --no-audit --no-fund --loglevel=error)

echo "$COMMIT" > "$STAGE/COMMIT"
PKG=renju-$COMMIT.tar.gz
tar -czf "$OUT/$PKG" -C "$STAGE" .
(cd "$OUT" && sha256sum "$PKG" > "$PKG.sha256")
echo "$PKG $(du -h "$OUT/$PKG" | cut -f1)"
