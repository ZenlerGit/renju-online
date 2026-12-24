# 3D 开屏动画：四人落子变成标志

四个人各站棋盘一边，轮流啪啪落子（闪光、冲击波、火花），越落越快；镜头环绕一圈拉到正上方，22 颗子正好拼成 Hz 标志，名字和「赫兹出品 · 必属精品」浮上来停住。成片是普通 MP4（H.264，864×1920，30 帧，4.2 秒，无声）。

- `scene.js`：谁在什么时候落哪几颗（`BEATS`）、特效（`burst`）、镜头路线（`K` 那张表：时间、看向哪、画面多大、方位、俯角、视角）、收尾时间（`LAST`、`FLAT0`、`TEXT`）。
- `render.mjs`：用本机 Edge 逐帧画出来，再交给 ffmpeg。
- 成片不进仓库：`D:\zProject\开屏动画\3D四人落子变标志.mp4`。

重新渲染：把这个文件夹拷到仓库外面，放进 `design/brand/hz-icon.svg` 和一份 Noto Sans SC 可变字体（改名 `font.ttf`），然后

```bash
npm i three@0.180 puppeteer-core
node render.mjs shots 0.3,0.7,1.2,1.8,2.4,3.5 540 1200 6   # 先看几帧，会顺便检查镜头有没有撞到人
node render.mjs film master.mp4 864 1920 10        # 约半分钟
ffmpeg -y -i master.mp4 -vf "scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -preset slow -crf 24 -maxrate 3M -bufsize 3M -profile:v high -level 4.0 -color_range tv -color_primaries bt709 -color_trc bt709 -colorspace bt709 -movflags +faststart -an splash.mp4
```
