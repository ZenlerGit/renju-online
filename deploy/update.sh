#!/usr/bin/env bash
# 自动更新：GitHub main 分支有新提交时，拉取 → 安装依赖 → 测试 → 构建 → 重启。
# 由 renju-update.timer 每分钟运行一次；加 --force 可在没有新提交时强制重新部署。
# 任何一步失败都会回到原来的版本，线上服务不受影响。
set -euo pipefail

# 整个脚本包在函数里：bash 先读完再执行，运行中 git reset 改写本文件也不受影响
main() {

APP=/opt/renju-online
export PATH=/opt/node24/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin
as_app() { runuser -u renju -- env PATH="$PATH" HOME=/var/lib/renju "$@"; }

cd "$APP"
as_app git fetch -q origin main
LOCAL=$(as_app git rev-parse HEAD)
REMOTE=$(as_app git rev-parse origin/main)
if [[ "$LOCAL" == "$REMOTE" && "${1:-}" != "--force" ]]; then exit 0; fi

echo "部署 ${LOCAL:0:7} -> ${REMOTE:0:7}"
build() {
  as_app npm ci --no-audit --no-fund --loglevel=error
  as_app npm test
  as_app npm run build
}

as_app git reset -q --hard "$REMOTE"
if ! build; then
  echo "新版本测试或构建失败，回到 ${LOCAL:0:7}" >&2
  as_app git reset -q --hard "$LOCAL"
  build || true
  exit 1
fi

# 部署脚本本身和服务配置也随仓库更新
for unit in "$APP"/deploy/renju-*.service "$APP"/deploy/renju-*.timer; do
  install -m 644 "$unit" /etc/systemd/system/
done
systemctl daemon-reload
systemctl enable --now renju-backup.timer >/dev/null 2>&1 || true
systemctl restart renju-online
echo "已部署 ${REMOTE:0:7}"
}

main "$@"
exit $?
