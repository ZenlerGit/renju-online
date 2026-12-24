# 3D 开屏动画：四人落子变成标志（3 秒）

| 时间 | 画面 | 声音 |
|---|---|---|
| 0～1.0 秒 | 四个人各站棋盘一边，一人落一次（闪光、冲击波、火花），镜头环绕一圈 | 棋子拍木盘 |
| 1.0～1.4 秒 | 人跳走，镜头拉到正上方，22 颗子拼成 Hz 标志（还没有红圈） | 一声闷响加风声 |
| 1.46 秒 | 红圈闪出来，标志弹一下，边上荡开一圈光；标语「赫兹出品 · 必属精品」同时出现，一直留到最后 | 叮 |
| 1.84 秒 | 标志缩小左移，弹出「群弈五子棋」 | 五个小音 |
| 2.18 秒 | 整组跳一下 | 一声落子 |
| 2.5～2.92 秒 | 底色从标志处扩开变成主页的米白，整组收到左上角，和主页的标志重合 | 风声 |

成片是普通 MP4（H.264 + AAC，864×1920，30 帧，0.93 MB）。最后的位置按 412 宽、状态栏 34 高的手机算，状态栏不一样高的手机会差几个像素，由 App 的淡出盖住。主页标志的位置变了，要改 `scene.js` 里的 `HOME_ICON`、`HOME_TEXT`。

- `scene.js`：谁落哪几颗（`BEATS`）、特效（`burst`）、镜头路线（`K`）、收尾（`flat`）、各段时间（文件开头的常量）。
- `sound.mjs`：音效，全部现算，没用素材；时间要和 `scene.js` 对上。
- `render.mjs`：用本机 Edge 逐帧画出来，再交给 ffmpeg。
- 成片不进仓库：`D:\zProject\开屏动画\3D四人落子3秒.mp4`。

重新渲染：把这个文件夹拷到仓库外面，放进 `design/brand/hz-icon.svg` 和一份 Noto Sans SC 可变字体（改名 `font.ttf`），然后

```bash
npm i three@0.180 puppeteer-core
node render.mjs shots 0.3,0.6,1,1.5,2,2.6,2.9 540 1200 6   # 先看几帧，会顺便检查镜头有没有撞到人
node render.mjs film master.mp4 864 1920 14        # 约半分钟
node sound.mjs
ffmpeg -y -i master.mp4 -i sound.wav -vf "scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -preset slow -crf 24 -maxrate 3M -bufsize 3M -profile:v high -level 4.0 -color_range tv -color_primaries bt709 -color_trc bt709 -colorspace bt709 -c:a aac -b:a 96k -t 3 -movflags +faststart splash.mp4
```

## HTML 现场播放版（`live/`）

不出视频，浏览器直接画，全长 3.25 秒。`scene.js` 里的 `V` 是标志成形以后的节奏；四下落子在 0.2、0.44、0.68、0.92 秒，隔四拍正好是 1.88 秒的扭动和「叮」。`sound.js` 里 旋律（上扬）和「叮」（两声连）已定，`TIMBRES` 是落子的六种音色，待选；全部用代码合成。

运行时把 `three` 包 `build/` 里的 `three.module.min.js`、`three.core.min.js` 和 `examples/jsm/environments/RoomEnvironment.js`（里面的 `from 'three'` 改成 `from './three.module.min.js'`）放到同一个目录，再用任意静态服务器打开 `index.html`。
