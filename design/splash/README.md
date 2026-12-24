# 3D 开屏动画：人群落子变成标志

一群小人在大棋盘上落子、对弈，镜头贴着棋盘从人群里穿过、绕一圈、拉高到正上方；米白和琥珀色衣服的人各自缩成一颗棋子，拼成 Hz 标志，名字和「赫兹出品 · 必属精品」浮上来停住。1080×2400，30 帧，7.8 秒，无声。

- `scene.js`：场景、小人、镜头路线（`K` 那张表：时间、看向哪、画面多大、方位、俯角、视角）、变标志的时间（`MORPH`）、文字（`TEXT`）。
- `render.mjs`：用本机 Edge 逐帧画出来，再交给 ffmpeg。
- 成片不进仓库：`D:\zProject\开屏动画\3D人群变标志.mp4`（1.92 MB）。

重新渲染：把这个文件夹拷到仓库外面，放进 `design/brand/hz-icon.svg` 和一份 Noto Sans SC 可变字体（改名 `font.ttf`），然后

```bash
npm i three@0.180 puppeteer-core
node render.mjs shots 0.5,1.5,2.5,4,5 540 1200 6   # 先看几帧，会顺便检查镜头有没有撞到人
node render.mjs film master.mp4 1080 2400 10       # 约 3 分钟
ffmpeg -y -i master.mp4 -c:v libx264 -preset slow -b:v 1950k -pass 1 -an -f null -
ffmpeg -y -i master.mp4 -c:v libx264 -preset slow -b:v 1950k -maxrate 6M -bufsize 4M -pass 2 -profile:v high -pix_fmt yuv420p -movflags +faststart -an splash.mp4
```
