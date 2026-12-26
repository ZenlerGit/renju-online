# 开屏动画

三版 Lottie 动画，都带标语「赫兹出品 · 必属精品」，结尾图标缩小停到首页顶栏图标的位置。预览页：https://claude.ai/artifact/M56cFMJSnL12gNChASB5ia （只有 herz 能打开）。

| 文件 | 内容 | 时长 |
|---|---|---|
| `v1-gather.json` | 多人汇聚：四路棋子从四边进来，绕中心转一圈，落进棋盘拼成 Hz；标语一个字一个字弹出 | 2.6 秒 |
| `v2-moves.json` | 轮流落子：棋盘先出来，几方轮流落子摆出 Hz，最后一手亮红圈；标语跟着弹出 | 2.6 秒 |
| `v3-four.json` | 四方来客：四颗大子从四边撞到中心，炸开成 Hz 图标；「赫兹出品」「必属精品」从两边合拢 | 2.0 秒 |

## 规格

- Lottie 5.7 格式，lottie-web 和 lottie-android 都能播；没有图片、没有文字层，标语是矢量字，不用带字体文件。
- 画面 390×844，60 帧/秒，对应 App 里网页内容区（不含状态栏），按宽度铺满，上下多出的地方用第一帧的底色 `#1C1B19` 补。
- 第一帧底色墨黑 `#1C1B19`，最后一帧底色是首页底色 `#F5F2EB`，图标 30px、中心在 (31, 34)：首页顶栏左边距 16、上边距 12、顶栏高 44 时图标的位置。放完直接换成首页，图标对得上。
- 右上角给一个「跳过」，点了直接进首页。

## 改动画

- `make.py`：三版的时间、颜色、终点位置（`TARGET`、`SMALL`）都在这里，改完 `python3 design/brand/splash/make.py` 重新生成三个 JSON。首页顶栏图标位置变了就改 `TARGET`。
- `glyphs.py`：从字体里取标语的字形存进 `slogan-glyphs.json`。现在用的是文泉驿正黑（GPL 加字体嵌入例外）；想换成 Noto Sans SC 等字体，下载 .ttf 后跑 `python3 design/brand/splash/glyphs.py 字体文件`，再跑 make.py。
