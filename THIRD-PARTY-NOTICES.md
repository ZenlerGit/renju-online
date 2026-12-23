# 第三方组件

## Rapfi（五子棋 AI 引擎，GPL-3.0）

- 上游：https://github.com/dhbloo/rapfi ，tag `250615`
- 浏览器版放在 `apps/web/public/rapfi/250615/`，随网页下发到玩家设备，在玩家自己的浏览器里运行；编译脚本 `scripts/rapfi-wasm/build.sh`，对源码的改动和编译参数见该目录的 `NOTICE.txt`。
- 许可正文：`apps/web/public/rapfi/250615/LICENSE-GPL-3.0.txt`；对应源码就是上游这个 tag 加上编译脚本里的改动。
- 服务器上（`deploy/install-engine.sh`）用的是官方发布的 Linux 版，作为独立进程运行。

## Rapfi 神经网络权重（CC0 1.0）

- 上游：https://github.com/dhbloo/rapfi-networks ，提交 `918b757`（Rapfi 250615 引用的版本）
- 文件：`apps/web/public/rapfi/250615/model210901.bin`、`mix9svq*.bin.lz4`；许可正文 `LICENSE-networks-CC0.txt`

## 图片识谱

- 移植自半步五子棋打谱（https://github.com/gugujiao953-ship-it/banbu-gomoku ，MIT），见 `apps/web/src/recognize/`。

## 打谱的棋谱读取

- `.lib`（RenLib）的读法和 SGF 语法解析移植自半步五子棋打谱（https://github.com/gugujiao953-ship-it/banbu-gomoku ，MIT，`src/formats.ts`、`src/compact-index.ts`），见 `packages/core/src/kifu/`。
