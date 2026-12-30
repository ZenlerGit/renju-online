#!/usr/bin/env bash
# 首次安装（在服务器上以 root 运行一次）。之后的更新全部由 renju-update.timer 自动完成。
set -euo pipefail

NODE_VERSION=${NODE_VERSION:-v24.24.0}
DOMAIN=herzking.qd.je  # 和门禁卡工坊共用：它的 /admin 与 /api/* 由 nginx 转到 3100，见 nginx-renju.conf
APP=/opt/renju-online

# 1. 专用的 Node 24，不动系统里其他项目用的 Node
if [[ ! -x /opt/node24/bin/node ]]; then
  tmp=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz" -o "$tmp/node.tar.xz"
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  (cd "$tmp" && grep " node-$NODE_VERSION-linux-x64.tar.xz\$" SHASUMS256.txt | sed "s/node-$NODE_VERSION-linux-x64.tar.xz/node.tar.xz/" | sha256sum -c -)
  mkdir -p /opt/node24
  tar -xJf "$tmp/node.tar.xz" -C /opt/node24 --strip-components=1
  rm -rf "$tmp"
fi

# 2. 运行账号与数据目录（数据库在 /var/lib/renju，和代码分开）
id renju >/dev/null 2>&1 || useradd --system --home /var/lib/renju --shell /usr/sbin/nologin renju
install -d -o renju -g renju /var/lib/renju

# 3. 代码
# 仓库是私有的，用服务器上的只读 Deploy key 走 SSH 拉。钥匙要先放到 $KEY（只放服务器上，不进仓库）
KEY=/var/lib/renju/.ssh/deploy_key
SSH_OPTS="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
if [[ ! -d $APP/.git ]]; then
  [[ -f $KEY ]] || { echo "缺少只读 Deploy key：$KEY" >&2; exit 1; }
  install -d -o renju -g renju "$APP"
  runuser -u renju -- env HOME=/var/lib/renju GIT_SSH_COMMAND="$SSH_OPTS" \
    git clone -q git@github.com:ZenlerGit/renju-online.git "$APP"
  runuser -u renju -- git -C "$APP" config core.sshCommand "$SSH_OPTS"
fi

# 4. 服务与自动更新
install -m 644 $APP/deploy/renju-online.service /etc/systemd/system/
install -m 644 $APP/deploy/renju-update.service /etc/systemd/system/
install -m 644 $APP/deploy/renju-update.timer /etc/systemd/system/
systemctl daemon-reload
bash $APP/deploy/update.sh --force
systemctl enable --now renju-online renju-update.timer

# 5. nginx：先只开 80 端口签证书，两个域名的证书都有了再换成完整配置。以后 update.sh 不改 nginx
install -d /var/www/letsencrypt
for d in $DOMAIN renju.ccwu.cc; do
  if [[ ! -f /etc/letsencrypt/live/$d/fullchain.pem ]]; then
    cat > /etc/nginx/sites-enabled/renju-online <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name $d;
    location /.well-known/acme-challenge/ { root /var/www/letsencrypt; }
}
NGINX
    nginx -t && systemctl reload nginx
    certbot certonly --webroot -w /var/www/letsencrypt -d $d --non-interactive --keep-until-expiring
  fi
done
install -m 644 $APP/deploy/nginx-renju.conf /etc/nginx/sites-enabled/renju-online
nginx -t && systemctl reload nginx

# 证书续期后让 nginx 重新加载
install -d /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
chmod +x /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh

echo "完成：https://$DOMAIN"
