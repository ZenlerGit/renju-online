#!/usr/bin/env bash
# 装在广州 /usr/local/sbin/renju-gz-update，由 renju-gz-update.timer 每分钟以 root 运行。
# 新加坡正式站换了新版，就从它那里下载同一个包，核对、解压到旁边，没有进行中的对局时换上；30 秒没起来换回旧版。
set -euo pipefail

main() {

RELAY=${RENJU_RELAY:-https://herzking.qd.je/relay}
APP=/opt/renju-online
NEXT=$APP-next
DATA=/var/lib/renju
# 已经解压好、等着换上的「提交号 部署次数」
READY_FILE=$DATA/deploy-ready
# 起不来或包有问题的提交号，有新版前不再试
FAILED_FILE=$DATA/deploy-failed
export PATH=/opt/node24/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin
as_app() { runuser -u renju -- env PATH="$PATH" HOME="$DATA" "$@"; }
fetch() { as_app curl -fsS -m 900 --speed-limit 1000 --speed-time 60 -o "$2" "$RELAY/$1"; }
active_games() { curl -s -m 5 --unix-socket "$DATA/control.sock" http://localhost/active-games || true; }

fail() {
  cd /
  rm -rf "$NEXT" "$READY_FILE"
  echo "$REMOTE" > "$FAILED_FILE"
  echo "❌ ${REMOTE:0:7} 没换上，还是 ${LOCAL:0:7}：$1" >&2
  exit 1
}

restart_service() {
  for unit in renju-online.service renju-backup.service renju-backup.timer; do
    install -m 644 "$APP/deploy/$unit" /etc/systemd/system/
  done
  systemctl daemon-reload
  systemctl restart renju-online || true
}

started() {
  for _ in $(seq 30); do
    sleep 1
    if [[ "$(active_games)" =~ ^[0-9]+$ ]]; then return 0; fi
  done
  return 1
}

LATEST=$(curl -fsS -m 20 "$RELAY/latest") || { echo "连不上中转，下一轮再看"; exit 0; }
[[ "$LATEST" =~ ^([0-9a-f]{40})\ ([0-9]+)$ ]] || { echo "中转给的版本号不对" >&2; exit 1; }
REMOTE=${BASH_REMATCH[1]}
NUM=${BASH_REMATCH[2]}
LOCAL=$(cat "$APP/COMMIT")
if [[ "$LOCAL" == "$REMOTE" || "$(cat "$FAILED_FILE" 2>/dev/null)" == "$REMOTE" ]]; then exit 0; fi

if [[ "$(cat "$READY_FILE" 2>/dev/null)" != "$LATEST" || ! -d "$NEXT" ]]; then
  rm -rf "$NEXT" "$READY_FILE"
  install -d -o renju -g renju "$NEXT" "$NEXT/.download"
  PKG=renju-$REMOTE.tar.gz
  echo "下载 ${REMOTE:0:7}（现在 ${LOCAL:0:7}）"
  if ! fetch "$PKG.sha256" "$NEXT/.download/$PKG.sha256" || ! fetch "$PKG" "$NEXT/.download/$PKG"; then
    rm -rf "$NEXT"
    echo "没下完，下一轮再试"
    exit 0
  fi
  cd "$NEXT/.download"
  as_app sha256sum -c --quiet "$PKG.sha256" || fail "包的校验和不对"
  cd "$NEXT"
  as_app tar -xzf ".download/$PKG" || fail "包解压失败"
  if [[ "$(cat COMMIT 2>/dev/null)" != "$REMOTE" ]]; then fail "包里的提交号对不上"; fi
  rm -rf .download
  as_app find apps/web/dist/assets -name '*.js' -exec sed -i "s/__DEPLOY_NUMBER__/$NUM/g" {} +
  echo "$LATEST" > "$READY_FILE"
fi

GAMES=$(active_games)
if [[ "$GAMES" =~ ^[0-9]+$ && "$GAMES" -gt 0 ]]; then
  echo "有 $GAMES 局进行中，等对局结束再换 ${REMOTE:0:7}"
  exit 0
fi

cd /
rm -rf "$APP.old"
mv "$APP" "$APP.old"
mv "$NEXT" "$APP"
restart_service
if ! started; then
  mv "$APP" "$NEXT"
  mv "$APP.old" "$APP"
  restart_service
  fail "新版本 30 秒没起来，已换回旧版"
fi
rm -rf "$APP.old" "$READY_FILE" "$FAILED_FILE"
echo "✅ 已换上 ${REMOTE:0:7}（v1.0.$NUM）"
}

main "$@"
exit $?
