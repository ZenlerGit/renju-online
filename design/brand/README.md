# 群弈五子棋 标志

主名「群弈五子棋」，标志 Hz（来自赫兹）。图形是「墨框胡桃盘」：墨黑外框，深胡桃木 9 路棋盘配金色棋线和星位，米白子摆 H（两竖各是一条五连），琥珀子摆 z（上下各四颗、斜笔两颗），最后一颗子带红色落子圈。

| 文件 | 用途 |
|---|---|
| `hz-icon.svg` / `hz-icon-1024.png` | 方形图标原图 |
| `hz-avatar.svg` / `hz-avatar-512.png` | 小程序头像：正方形图，棋盘画成圆的，平台裁成圆形后不缺角 |
| `apps/web/public/favicon.svg` | 浏览器标签图标 |
| `apps/web/public/apple-touch-icon.png` | iPhone 加到桌面（180，直角，系统自己切圆角） |
| `apps/web/public/icon-192.png`、`icon-512-maskable.png` | 安卓加到桌面；maskable 版内容往中间收，留出裁切余量 |
| `android-shell/app/src/main/res/drawable/ic_launcher.xml` | 安卓 App 启动图标 |

以上文件都由 `scripts/brand-icons.py` 生成（需要 Pillow）。改颜色或摆子位置时改脚本再重跑。

## 配色

| 名字 | 色值 |
|---|---|
| 墨 | `#1C1B19` |
| 胡桃木 | `#5C3A1E` |
| 金线 | `#C9A46A` |
| 米白子 | `#FBF8F1` |
| 琥珀子 | `#F2B84B` |
| 落子红 | `#FF6B4F` |

## 字体

「群弈五子棋」文字用 Noto Sans SC 黑体 900。
