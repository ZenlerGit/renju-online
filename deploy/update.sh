#!/usr/bin/env bash
# 自动更新：由 renju-update.timer 每分钟运行一次。GitHub main 有新提交时：
# 1. 在旁边的目录（$NEXT）装依赖 → 测试 → 构建，线上目录不动；失败就丢掉，这个提交不再重试，等 main 有新提交。
# 2. 构建好了先问对局服务有没有进行中的对局（有真人在线的），有就不重启，下一分钟再问；
#    等没有了，把新目录换到线上目录、重启服务。构建期间 main 又有新提交就重新构建最新的。
# 3. 换上时 deploy/ 里的 systemd 服务和 nginx 配置也一起更新（nginx 配置检查不过就保留原来的）。
# 4. 每成功部署一次，部署次数加 1，打包时写进网页版本号的最后一位（首页底部显示）。
# 加 --force 可在没有新提交时也重新部署（新装服务器时用），有对局时照样等。
set -euo pipefail

# 整个脚本包在函数里：bash 先读完再执行，运行中 git reset 改写本文件也不受影响
main() {

APP=/opt/renju-online
NEXT=/opt/renju-online-next
DATA=/var/lib/renju
DB_FILE=$DATA/renju.db
# 部署次数（网页版本号最后一位）；没有这个文件时从 2 开始数（之前手动编号到 v1.0.2）
COUNT_FILE=$DATA/deploy-count
# 已经构建好、等着换上的「提交号 部署次数」
READY_FILE=$DATA/deploy-ready
# 测试或构建失败的提交号，main 没有新提交前不再重试
FAILED_FILE=$DATA/deploy-failed
# 对局服务的本机控制接口
CONTROL_SOCKET=$DATA/control.sock
export PATH=/opt/node24/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin
as_app() { runuser -u renju -- env PATH="$PATH" HOME=/var/lib/renju "$@"; }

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

cd "$APP"
as_app git fetch -q origin main
LOCAL=$(as_app git rev-parse HEAD)
REMOTE=$(as_app git rev-parse origin/main)
FORCE=${1:-}
if [[ "$LOCAL" == "$REMOTE" && "$FORCE" != "--force" ]]; then
  rm -rf "$NEXT" "$READY_FILE"
  exit 0
fi
if [[ "$REMOTE" == "$(cat "$FAILED_FILE" 2>/dev/null)" && "$FORCE" != "--force" ]]; then exit 0; fi

NUM=$(( $(cat "$COUNT_FILE" 2>/dev/null || echo 2) + 1 ))

if [[ "$(cat "$READY_FILE" 2>/dev/null)" != "$REMOTE $NUM" || ! -d "$NEXT" ]]; then
  echo "构建 ${REMOTE:0:7}（线上 ${LOCAL:0:7}）"
  rm -rf "$NEXT" "$READY_FILE"
  cp -a "$APP" "$NEXT"
  cd "$NEXT"
  as_app git reset -q --hard "$REMOTE"
  if ! { as_app npm ci --no-audit --no-fund --loglevel=error &&
         as_app npm test &&
         as_app env VITE_DEPLOY_NUMBER="$NUM" VITE_DEPLOY_COMMIT="${REMOTE:0:7}" npm run build; }; then
    cd /
    rm -rf "$NEXT"
    echo "$REMOTE" > "$FAILED_FILE"
    notify "❌ renju-online 新版本测试或构建失败（${REMOTE:0:7}），线上还是 ${LOCAL:0:7}"
    exit 1
  fi
  echo "$REMOTE $NUM" > "$READY_FILE"
  cd /
fi

# 有真人在线的进行中对局就先不重启；问不到（服务没在跑）就直接换
GAMES=$(curl -s -m 5 --unix-socket "$CONTROL_SOCKET" http://localhost/active-games || true)
if [[ "$GAMES" =~ ^[0-9]+$ && "$GAMES" -gt 0 ]]; then
  echo "有 $GAMES 局进行中，等对局结束再部署 ${REMOTE:0:7}"
  exit 0
fi

echo "部署 ${LOCAL:0:7} -> ${REMOTE:0:7}"
cd /
rm -rf "$APP.old"
mv "$APP" "$APP.old"
mv "$NEXT" "$APP"
# 部署脚本本身和服务配置也随仓库更新
for unit in "$APP"/deploy/renju-*.service "$APP"/deploy/renju-*.timer; do
  install -m 644 "$unit" /etc/systemd/system/
done
systemctl daemon-reload
systemctl enable --now renju-backup.timer >/dev/null 2>&1 || true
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
systemctl restart renju-online
echo "$NUM" > "$COUNT_FILE"
rm -rf "$APP.old" "$READY_FILE" "$FAILED_FILE"
notify "✅ renju-online 已部署（第 $NUM 次）：$(cd "$APP" && as_app git log -1 --format='%h %s' | cut -c1-120)"
}

main "$@"
exit $?
