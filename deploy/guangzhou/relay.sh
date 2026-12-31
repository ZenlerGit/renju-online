#!/usr/bin/env bash
# 装在新加坡 /usr/local/sbin/renju-relay，由 renju-relay.timer 每分钟以 renju 账号运行。
# 正式站换上新版后，把同一个发布包放到 /var/www/relay，nginx 从 /relay/ 发给广州。只留最新的一个。
set -euo pipefail
DIR=/var/www/relay
PACKAGES=https://github.com/ZenlerGit/renju-online/releases/download/builds

SHA=$(cat /opt/renju-online/COMMIT)
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]]
# latest 的内容是「提交号 部署次数」，广州照着显示同一个版本号
LATEST="$SHA $(cat /var/lib/renju/deploy-count)"
if [[ "$(cat "$DIR/latest" 2>/dev/null)" == "$LATEST" ]]; then exit 0; fi

cd "$DIR"
PKG=renju-$SHA.tar.gz
if [[ ! -f "$PKG" || ! -f "$PKG.sha256" ]]; then
  tmp=$(mktemp -d -p "$DIR" .tmp.XXXXXX)
  trap 'rm -rf "$tmp"' EXIT
  for f in "$PKG.sha256" "$PKG"; do
    curl -fsSL -m 900 --speed-limit 1000 --speed-time 60 -o "$tmp/$f" "$PACKAGES/$f"
  done
  (cd "$tmp" && sha256sum -c --quiet "$PKG.sha256")
  chmod 644 "$tmp/$PKG" "$tmp/$PKG.sha256"
  mv "$tmp/$PKG" "$tmp/$PKG.sha256" "$DIR/"
fi
echo "$LATEST" > latest.new
mv latest.new latest
find "$DIR" -maxdepth 1 -name 'renju-*' ! -name "$PKG" ! -name "$PKG.sha256" -delete
echo "中转包换成 ${SHA:0:7}"
