# 第三方组件

## Rapfi（五子棋 AI 引擎，GPL-3.0）

- 上游：https://github.com/dhbloo/rapfi ，tag `250615`
- 浏览器版放在 `apps/web/public/rapfi/250615/`，随网页下发到玩家设备，在玩家自己的浏览器里运行；编译脚本 `scripts/rapfi-wasm/build.sh`，对源码的改动和编译参数见该目录的 `NOTICE.txt`。
- 许可正文：`apps/web/public/rapfi/250615/LICENSE-GPL-3.0.txt`；对应源码就是上游这个 tag 加上编译脚本里的改动。
- 安卓 App 里的版本是独立的可执行文件，GitHub Actions 打包时现编，编译脚本 `scripts/rapfi-android/build.sh`，说明见 `scripts/rapfi-android/NOTICE.txt`。
- 服务器上（`deploy/install-engine.sh`）用的是官方发布的 Linux 版，作为独立进程运行。

## Rapfi 认墙版（搅局的机器人用，GPL-3.0）

- 源码：https://github.com/ZenlerGit/rapfi ，`walls-0.43` 分支，提交 `d163141`（上游 Rapfi 加上棋盘里的墙）
- 放在 `apps/web/public/rapfi/walls-1/`，在玩家自己的浏览器里运行；编译脚本 `scripts/rapfi-walls/build.sh`，改动见该目录的 `NOTICE.txt`。许可正文、权重许可（CC0 1.0）和校验值都在这个目录里。

## Rapfi 神经网络权重（CC0 1.0）

- 上游：https://github.com/dhbloo/rapfi-networks ，提交 `918b757`（Rapfi 250615 引用的版本）
- 文件：`apps/web/public/rapfi/250615/model210901.bin`、`mix9svq*.bin.lz4`；许可正文 `LICENSE-networks-CC0.txt`

## 安卓 App 的引擎桥

- `android-shell` 的 `EngineBridge.java` 参考了半步五子棋（https://github.com/gugujiao953-ship-it/banbu-gomoku ，MIT，Copyright (c) 2026 gugujiao953-ship-it）的 `NativeEnginePlugin.java`。

## 图片识谱

- 移植自半步五子棋打谱（https://github.com/gugujiao953-ship-it/banbu-gomoku ，MIT），见 `apps/web/src/recognize/`。

## 打谱的棋谱读取

- `.lib`（RenLib）的读法和 SGF 语法解析移植自半步五子棋打谱（https://github.com/gugujiao953-ship-it/banbu-gomoku ，MIT，`src/formats.ts`、`src/compact-index.ts`），见 `packages/core/src/kifu/`。
