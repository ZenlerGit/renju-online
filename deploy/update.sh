#!/usr/bin/env bash
# 自动更新：由 systemd 定时器每分钟运行一次。GitHub 上对应分支有新提交时：
# 1. 下载 GitHub Actions（.github/workflows/package.yml）给这个提交打好的包，核对后解压到旁边的目录（$NEXT），线上目录不动。
#    包还没打好就下一分钟再看；GitHub 上没通过、或等了 30 分钟还没有包，通知一次，线上不动；之后包出来了照样换上。
#    包本身是坏的，这个提交不再重试，等新提交。
# 2. 解压好了先问对局服务有没有进行中的对局（有真人在线的），有就不重启，下一分钟再问；
#    等没有了，把新目录换到线上目录、重启服务。新版本 30 秒没起来就换回旧版。
# 3. 每成功部署一次，部署次数加 1，写进网页版本号的最后一位（首页底部显示）。
# 加 --force 可在没有新提交时也重新部署（新装服务器时用），有对局时照样等。
#
# 不设环境变量就是线上（main）。测试环境在它的 systemd 服务里设：
#   RENJU_BRANCH  RENJU_APP（代码目录）  RENJU_DB_FILE  RENJU_SERVICE（对局服务名）  RENJU_USER（运行账号）
set -euo pipefail

# 整个脚本包在函数里：bash 先读完再执行，运行中换掉本文件也不受影响
main() {

BRANCH=${RENJU_BRANCH:-main}
APP=${RENJU_APP:-/opt/renju-online}
DB_FILE=${RENJU_DB_FILE:-/var/lib/renju/renju.db}
SERVICE=${RENJU_SERVICE:-renju-online}
RUN_USER=${RENJU_USER:-renju}
if [[ "$BRANCH" != main && ( "$APP" == /opt/renju-online || "$DB_FILE" == /var/lib/renju/renju.db || "$SERVICE" == renju-online ) ]]; then
  echo "分支 $BRANCH 不能用线上的目录、数据库或服务，RENJU_APP、RENJU_DB_FILE、RENJU_SERVICE 都要设" >&2
  exit 1
fi

NEXT=$APP-next
DATA=$(dirname "$DB_FILE")
PACKAGES=https://github.com/ZenlerGit/renju-online/releases/download/builds
# 部署次数（网页版本号最后一位）；没有这个文件时从 2 开始数（之前手动编号到 v1.0.2）
COUNT_FILE=$DATA/deploy-count
# 已经解压好、等着换上的「提交号 部署次数」
READY_FILE=$DATA/deploy-ready
# 在等包的「提交号 开始等的时间」
WAITING_FILE=$DATA/deploy-waiting
# 失败的提交号，分支没有新提交前不再重试；后面带 nopkg 的是没等到包，只是不再通知，包出来了照样换上
FAILED_FILE=$DATA/deploy-failed
# 对局服务的本机控制接口
CONTROL_SOCKET=$DATA/control.sock
export PATH=/opt/node24/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin
as_app() { runuser -u "$RUN_USER" -- env PATH="$PATH" HOME="$DATA" "$@"; }
fetch() { as_app curl -fsSL -m 900 --speed-limit 1000 --speed-time 60 -o "$2" "$PACKAGES/$1" 2>/dev/null; }
active_games() { curl -s -m 5 --unix-socket "$CONTROL_SOCKET" http://localhost/active-games || true; }

notify() {
  local msg="$1"
  echo "$msg"
  local creds tok chat
  creds=$(node --input-type=module -e '
    import { DatabaseSync } from "node:sqlite";
    try {
      const db = new DatabaseSync(process.argv[1], { readOnly: true });
      const get = (k) => db.prepare("SELECT value FROM meta WHERE key = ?").get(k)?.value ?? "";
      console.log(String(get("tg_token")).trim());
      console.log(String(get("tg_chat_id")).trim());
      db.close();
    } catch {}
  ' "$DB_FILE" 2>/dev/null || true)
  tok=$(printf '%s\n' "$creds" | sed -n '1p')
  chat=$(printf '%s\n' "$creds" | sed -n '2p')
  if [[ -n "$tok" && -n "$chat" ]]; then
    curl -s -m 10 "https://api.telegram.org/bot${tok}/sendMessage" \
      -d chat_id="$chat" --data-urlencode text="$msg" >/dev/null || true
  fi
}

# fail <写进失败标记的内容> <原因>
fail() {
  cd /
  rm -rf "$NEXT" "$READY_FILE" "$WAITING_FILE"
  echo "$1" > "$FAILED_FILE"
  notify "❌ $SERVICE 新版本没换上（${REMOTE:0:7}），线上还是 ${LOCAL:0:7}。$2"
  exit 1
}

no_package() {
  local sha="" since="" reason
  if [[ "$FAILED" == "$REMOTE nopkg" ]]; then rm -rf "$NEXT"; exit 0; fi
  if [[ -f "$WAITING_FILE" ]]; then read -r sha since < "$WAITING_FILE" || true; fi
  if [[ "$sha" != "$REMOTE" ]]; then
    since=$(date +%s)
    echo "$REMOTE $since" > "$WAITING_FILE"
  fi
  if fetch "renju-$REMOTE.failed" "$NEXT/.download/failed"; then
    reason="GitHub 上$(head -c 300 "$NEXT/.download/failed")"
  elif (( $(date +%s) - since < 1800 )); then
    echo "${REMOTE:0:7} 的包还没打好，下一轮再看"
    rm -rf "$NEXT"
    exit 0
  else
    reason="等了 30 分钟没下载到包，到 GitHub 的 Actions 页看看"
  fi
  fail "$REMOTE nopkg" "$reason"
}

# 部署脚本本身和服务配置也随仓库更新；仓库里只有线上的服务配置
restart_service() {
  if [[ "$SERVICE" == renju-online ]]; then
    for unit in "$APP"/deploy/renju-*.service "$APP"/deploy/renju-*.timer; do
      install -m 644 "$unit" /etc/systemd/system/
    done
    systemctl daemon-reload
    systemctl enable --now renju-backup.timer >/dev/null 2>&1 || true
  fi
  systemctl restart "$SERVICE" || true
}

started() {
  for _ in $(seq 30); do
    sleep 1
    if [[ "$(active_games)" =~ ^[0-9]+$ ]]; then return 0; fi
  done
  return 1
}

cd "$APP"
as_app git fetch -q origin "$BRANCH"
LOCAL=$(as_app git rev-parse HEAD)
REMOTE=$(as_app git rev-parse FETCH_HEAD)
FORCE=${1:-}
if [[ "$LOCAL" == "$REMOTE" && -d "$APP/apps/web/dist" && "$FORCE" != "--force" ]]; then
  rm -rf "$NEXT" "$READY_FILE" "$WAITING_FILE"
  exit 0
fi
FAILED=$(cat "$FAILED_FILE" 2>/dev/null || true)
if [[ "$FORCE" == "--force" ]]; then FAILED=; fi
if [[ "$FAILED" == "$REMOTE" ]]; then exit 0; fi

NUM=$(( $(cat "$COUNT_FILE" 2>/dev/null || echo 2) + 1 ))

if [[ "$(cat "$READY_FILE" 2>/dev/null)" != "$REMOTE $NUM" || ! -d "$NEXT" ]]; then
  rm -rf "$NEXT" "$READY_FILE"
  mkdir -p "$NEXT/.download"
  chown -R "$RUN_USER:" "$NEXT"
  PKG=renju-$REMOTE.tar.gz
  fetch "$PKG.sha256" "$NEXT/.download/$PKG.sha256" || no_package
  echo "下载 ${REMOTE:0:7} 的包（线上 ${LOCAL:0:7}）"
  fetch "$PKG" "$NEXT/.download/$PKG" || no_package
  cd "$NEXT/.download"
  as_app sha256sum -c --quiet "$PKG.sha256" || fail "$REMOTE" "包的校验和不对"
  cd "$NEXT"
  as_app tar -xzf ".download/$PKG" || fail "$REMOTE" "包解压失败"
  if [[ "$(cat COMMIT 2>/dev/null)" != "$REMOTE" ]]; then fail "$REMOTE" "包里的提交号对不上"; fi
  rm -rf .download
  as_app find apps/web/dist/assets -name '*.js' -exec sed -i "s/__DEPLOY_NUMBER__/$NUM/g" {} +
  # 带上 git 记录，下次才知道线上是哪个提交
  cp -a "$APP/.git" .git
  as_app git reset -q "$REMOTE"
  echo "$REMOTE $NUM" > "$READY_FILE"
  rm -f "$WAITING_FILE"
  cd /
fi

# 有真人在线的进行中对局就先不重启；问不到（服务没在跑）就直接换
GAMES=$(active_games)
if [[ "$GAMES" =~ ^[0-9]+$ && "$GAMES" -gt 0 ]]; then
  echo "有 $GAMES 局进行中，等对局结束再部署 ${REMOTE:0:7}"
  exit 0
fi

echo "部署 ${LOCAL:0:7} -> ${REMOTE:0:7}"
cd /
rm -rf "$APP.old"
mv "$APP" "$APP.old"
mv "$NEXT" "$APP"
# nginx 配置也随仓库更新：和线上不一样才换，nginx -t 不过就换回原来的并发通知
NGINX_CONF=/etc/nginx/sites-enabled/renju-online
if [[ -f "$NGINX_CONF" ]] && ! cmp -s "$APP/deploy/nginx-renju.conf" "$NGINX_CONF"; then
  cp -a "$NGINX_CONF" "$DATA/nginx-renju.conf.prev"
  install -m 644 "$APP/deploy/nginx-renju.conf" "$NGINX_CONF"
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx
  else
    cp -a "$DATA/nginx-renju.conf.prev" "$NGINX_CONF"
    notify "⚠️ renju-online 新的 nginx 配置没通过 nginx -t，还用原来的（${REMOTE:0:7}）"
  fi
fi
restart_service
if ! started; then
  mv "$APP" "$NEXT"
  mv "$APP.old" "$APP"
  restart_service
  fail "$REMOTE" "新版本 30 秒没起来，已换回旧版，看 journalctl -u $SERVICE"
fi
echo "$NUM" > "$COUNT_FILE"
rm -rf "$APP.old" "$READY_FILE" "$FAILED_FILE"
notify "✅ $SERVICE 已部署（第 $NUM 次）：$(cd "$APP" && as_app git log -1 --format='%h %s' | cut -c1-120)"
}

main "$@"
exit $?
