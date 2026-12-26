# 3D 开屏动画：四人落子变成标志（3.25 秒）

| 时间 | 画面 | 声音 |
|---|---|---|
| 0～1.0 秒 | 四个人各站棋盘一边，一人落一次，镜头环绕一圈；落子在 0.2、0.44、0.68、0.92 秒，等距 | 四个音往上走（上扬） |
| 1.0～1.4 秒 | 人跳走，镜头拉到正上方，22 颗子拼成 Hz 标志（还没有红圈），标语浮出来 | |
| 1.52～1.9 秒 | 「群弈五子棋」从右边进来，贴着标志把它推到左边 | |
| 1.88 秒 | 整组扭一下，红圈亮起；正好是第四下落子后的第四拍 | 「叮」两声连 |
| 2.65～3.15 秒 | 底色从标志处扩开变成主页的米白，整组收到左上角，和主页的标志重合 | |

画面是浏览器现场算的，改快慢、声音不用重新出视频就能看：

- `index.html`：预览页，能切三种落子音色。
- `scene.js`：谁落哪几颗（`BEATS`）、镜头路线（`K`）、标志成形以后的节奏（`V`）、收尾落点（`HOME_ICON`、`HOME_TEXT`，主页标志位置变了要跟着改）。
- `sound.js`：声音，全部用代码合成；`TIMBRES` 是落子音色。
- `render.mjs`：导出成片，用本机 Edge 逐帧画（带运动模糊），再交给 ffmpeg。出四条：App 用的软木琴、木鱼、轻落子，和网页用的一条（没声音，落点不留状态栏）。

成片在 `data/splash/`，文件名是内容 SHA-256 的前 16 位，对应关系在 `packages/core/src/splash.ts` 的 `SPLASH_BUILTIN`、`BUILTIN_WEB`。网页放的是动图：没声音那条导出后跑 `npm run splash:anim -- 那条.mp4 data/splash`（要装 ffmpeg 和 img2webp），把打印的文件名和毫秒数填进 `BUILTIN_WEB`，视频本身不进仓库。

预览或重新导出：把这个文件夹拷到仓库外面，放进 `three` 0.180 包 `build/` 里的 `three.module.min.js`、`three.core.min.js` 和 `examples/jsm/environments/RoomEnvironment.js`（里面的 `from 'three'` 改成 `from './three.module.min.js'`），然后

```bash
npm i puppeteer-core
node render.mjs out     # 约一分钟；预览用任意静态服务器打开 index.html
```
