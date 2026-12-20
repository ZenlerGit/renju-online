#!/usr/bin/env bash
# 安装 AI 引擎 Rapfi（在服务器上以 root 运行；可重复运行）。只给后台生成平衡开局用，复盘分析和机器人在玩家浏览器里算。
# - 下载官方发布包，核对 SHA-256，只解出 Linux AVX2 版本和权重
# - 安装到 /opt/rapfi，给 renju-online 服务加上 RAPFI_CMD 与资源上限，然后重启服务
# Rapfi：https://github.com/dhbloo/rapfi ，GPL-3.0。只在服务器上作为独立进程运行，不向用户分发。
set -euo pipefail

RAPFI_TAG=250615
RAPFI_URL="https://github.com/dotb1ue/rapfi/releases/download/$RAPFI_TAG/Rapfi-engine.7z"
RAPFI_SHA256=1a3e24024062a153ac079060ee9589a37c6bdd1ecc54fed3908793c519594e05
APP=/opt/renju-online
DEST=/opt/rapfi

if ! grep -qw avx2 /proc/cpuinfo; then
  echo "CPU 不支持 AVX2，请把下面的 avx2 换成 sse 版本" >&2
  exit 1
fi

# 解压 .7z 需要 7z
if ! command -v 7z >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq p7zip-full >/dev/null
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "下载 Rapfi $RAPFI_TAG …"
curl -fsSL "$RAPFI_URL" -o "$tmp/rapfi.7z"
echo "$RAPFI_SHA256  $tmp/rapfi.7z" | sha256sum -c -

files=(pbrain-rapfi-linux-clang-avx2 config.toml model210901.bin AUTHORS
  mix9svqfreestyle_bsmix.bin.lz4 mix9svqstandard_bs15.bin.lz4
  mix9svqrenju_bs15_black.bin.lz4 mix9svqrenju_bs15_white.bin.lz4)
7z x -y -bd -o"$tmp/x" "$tmp/rapfi.7z" "${files[@]}" >/dev/null

# 先装到新目录再整体替换，运行中的引擎不受影响
install -d "$DEST.new"
for f in "${files[@]}"; do install -m 644 "$tmp/x/$f" "$DEST.new/$f"; done
mv "$DEST.new/pbrain-rapfi-linux-clang-avx2" "$DEST.new/pbrain-rapfi"
chmod 755 "$DEST.new/pbrain-rapfi"
cat > "$DEST.new/SOURCE.txt" <<TXT
Rapfi $RAPFI_TAG（GPL-3.0）
发布包：$RAPFI_URL
SHA-256：$RAPFI_SHA256
源码：https://github.com/dhbloo/rapfi/tree/$RAPFI_TAG
TXT
rm -rf "$DEST.old"
[[ -d $DEST ]] && mv "$DEST" "$DEST.old"
mv "$DEST.new" "$DEST"
rm -rf "$DEST.old"

# 冒烟测试：空棋盘应回答天元附近的一个点
echo "检查引擎 …"
reply=$(cd "$DEST" && { printf 'START 15\nINFO max_memory 67108864\nINFO timeout_turn 500\nBEGIN\n'; sleep 5; printf 'END\n'; } | timeout 30 ./pbrain-rapfi 2>/dev/null | grep -E '^[0-9]+,[0-9]+$' | head -1 || true)
if [[ -z $reply ]]; then
  echo "引擎没有正常回答，未接入服务" >&2
  exit 1
fi
echo "引擎回答：$reply"

install -d /etc/systemd/system/renju-online.service.d
install -m 644 "$APP/deploy/renju-online-engine.conf" /etc/systemd/system/renju-online.service.d/engine.conf
systemctl daemon-reload
systemctl restart renju-online
sleep 2
journalctl -u renju-online -n 20 --no-pager | grep -E 'AI 引擎|已启动' || true
echo "完成：机器人使用 Rapfi。卸载：删除 /etc/systemd/system/renju-online.service.d/engine.conf 后 daemon-reload 并重启服务"
