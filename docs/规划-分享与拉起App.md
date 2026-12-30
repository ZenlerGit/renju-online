# 分享到微信、从微信回到 App

herz 12-24 定：先用系统分享，加「在浏览器打开」的引导；微信 OpenSDK 和开放标签等开放平台下来再做（最后一节）。

## 1. App 里的分享走系统分享面板

- 安卓 WebView 没有 `navigator.share`。App 挂了 `window.RenjuShare`（`android-shell/.../ShareBridge.java`），弹安卓自己的分享面板，选微信、QQ、保存图片都在里面，不用接微信 SDK。
- 网页 `apps/web/src/appShare.ts` 在启动时把它包成标准的 `navigator.share` / `navigator.canShare`，所以邀请海报、对局链接、复盘局面、残局求助这些分享按钮都不用改，浏览器里照旧是 Web Share API 或复制链接。
- 能发：文字 + 链接（`text/plain`），或一张 PNG / JPEG / WebP / GIF 图片。图片写进 App 缓存目录的 `share/`，用 AndroidX 的 `FileProvider` 给出 `content://` 地址、临时授权读（安卓官方做法）。
- 安卓不告诉 App 用户最后发没发，所以面板关掉、回到 App 就算分享完了。
- 微信收到的链接是一行文字，不是带标题和缩略图的卡片；发海报图片时微信不带文字。要卡片得接 OpenSDK（最后一节）。
- 没有 `RenjuShare` 的旧版 App 什么都不装，分享照旧退回复制链接。
- 分享页的「保存」：App 里走 `RenjuShare.saveImage` 直接存进相册（`appShare.ts` 的 `saveToAlbum`）；WebView 下不了网页自己生成的 `blob:` 图片，交给系统浏览器也打不开。没有这个接口的旧 App 提示更新。浏览器里是普通下载。

### 分享页（`ShareSheet.tsx`）的图片和动图

- 静态图有头像、胜负、二维码。动图只有正方形棋盘，600×600，铺满整张图（herz 12-29 定：发到微信是表情，点开扫不了码）。24 手约 60 KB，210 手约 390 KB。
- 微信里网页存不了图、也调不起转发，只能长按图片，所以写「长按图片，发给朋友或保存」，下面只有「复制链接」。
- 按钮各管一件事：「保存」「分享图片 / 分享动图」只管图，「复制链接」只管链接。浏览器不能把图片交给系统分享时没有「分享图片」。结果都用屏幕正中的大字提示。
- 微信长按只认真正的网址：网页自己生成的图（`blob:`、base64）在不少手机上提示保存失败。所以微信里先把图传到 `/api/games/share-image`，拿到网址再显示。服务器只放内存，十分钟后丢，一张最多 600 KB，总共最多 32 MB；传不上去时退回 base64。

## 2. 微信里打开：顶部提示在浏览器打开

- UA 含 `MicroMessenger` 时，页面最上面一条「点右上角 ··· 在浏览器打开」，可关；关了这次打开不再出现（`sessionStorage`）。网页版照常能玩。
- 这一条在页面流里，不盖住顶栏。占满一屏的房间页按 CSS 变量 `--open-bar-h` 让出它的高度。
- 组件 `apps/web/src/components/OpenBar.tsx`，在 `main.tsx` 里插在 `#app` 前面；后台 `/manage`、调试台不显示。

## 3. 浏览器里「在 App 中打开」

- 安卓手机的浏览器里（不在微信、不在 App、不是装到桌面的 PWA）显示「在 App 中打开」，点了拉起 App、打开同一页（同样的路径和参数）。
- 怎么知道装没装：
  - Chrome 有 `navigator.getInstalledRelatedApps()`：网站 `manifest.webmanifest` 的 `related_applications` 写了 App 包名，App 的 `asset_statements`（`build.gradle` 里生成）指回网站，两边互相认了才能查。查到装了才显示，用 `intent://open/路径#Intent;scheme=qunyi;package=je.qd.herzking.renju;end` 拉起。
  - 别的浏览器查不了，照常显示，用 `qunyi://open/路径` 拉起；点了 2.5 秒还没离开页面，多半没装，换成「下载」按钮（`/download/renju.apk`）。
  - 测试环境（网址带端口）一律照常显示，用 `qunyitest://` 和 `je.qd.herzking.renju.test`。
- App 端 `LinkRouter.java` 处理传进来的链接，只打开本站页面（WebView 里挂着引擎和分享接口，别的网站不能进来）：
  - `qunyi://open/r/123456?g=xx` → `https://herzking.qd.je/r/123456?g=xx`
  - 本站 https 链接（App Links，下一节）原样打开
  - App 已经开着时走 `onNewIntent`，在当前 WebView 里打开。

### App Links（点 https 链接直接进 App）

- `AndroidManifest.xml` 里给 `/`、`/r/`、`/study`、`/endgame`、`/vcf`、`/plaza`、`/p/` 开了 `autoVerify`。下载链接 `/download/` 和后台不在里面。
- 要生效，网站 `/.well-known/assetlinks.json`（`apps/web/public/.well-known/assetlinks.json`，构建时原样拷进去）里要填 **APK 签名证书的 SHA-256 指纹**。现在是占位文字，验证不过，不影响别的功能。
- **现在 GitHub Actions 每次打包用的是 runner 上随机生成的调试签名**，指纹每次都变，App Links 验证不了；而且新包装不上旧包（签名不一样，要先卸载）。要固定签名：
  1. 在自己电脑上生成一次，好好保存（丢了以后的包都装不上旧包）：
     `keytool -genkeypair -v -keystore renju.jks -alias renju -keyalg RSA -keysize 2048 -validity 10000`
  2. GitHub 仓库 Settings → Secrets and variables → Actions 加四项：`ANDROID_KEYSTORE_BASE64`（`base64 -w0 renju.jks` 的结果）、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`（上面是 `renju`）、`ANDROID_KEY_PASSWORD`。
  3. 打一次包，Actions 日志里「Print signing certificate」一步会打出 `SHA-256 digest`，换成 `AB:CD:...` 冒号分隔的大写格式填进 `assetlinks.json` 的 `sha256_cert_fingerprints`（也可以 `keytool -list -v -keystore renju.jks` 直接看 SHA256）。
  4. 换成固定签名后，已经装了旧包的人要先卸载一次再装。
- 没配这四项时打包照旧用随机调试签名，`qunyi://` 那条路不受影响。
- 微信里点 https 链接不会进 App（微信不认 App Links），这就是第 2 节引导去浏览器的原因。

## 4. 以后：微信 OpenSDK 和开放标签（先不做）

- **从 App 发带标题、缩略图的卡片 / 小程序卡片**：接微信 OpenSDK。前提是 App 在微信开放平台（open.weixin.qq.com）登记移动应用并审核通过（要填包名和签名 MD5，所以要先有固定签名），和小程序绑在同一个开放平台账号下。
- **微信里网页一键拉起 App**：开放标签 `<wx-open-launch-app>`。前提：一个已认证的服务号，在开放平台把服务号和 App 绑在一起；网页域名登记成服务号的 JS 安全域名；网页接 JS-SDK（`wx.config` 要服务器签名，`openTagList: ['wx-open-launch-app']`）。App 端用 OpenSDK 接收 `extinfo`，再用 `LinkRouter` 打开对应页面。
- **小程序 / 小游戏跳 App**：微信只允许「从 App 分享出去的小程序卡片」打开后再跳回 App（`launchApp`），普通打开的跳不了；小游戏能不能用要等开放平台资料再核实。
- 这些都做了以后，第 2 节的「在浏览器打开」在能用开放标签的地方换成按钮。

## 没验证的

- 分享页：App 存相册、微信里长按动图转发和保存，都只在电脑上模拟过，没上真机。
- 都没在真机上试过，云端也编不了安卓包（连不上 Google 的 Maven），也跑不了网页的测试和类型检查（连不上 npm）。
- `getInstalledRelatedApps` 对不是从应用商店装的 App 能不能查到，要真机确认；查不到的话这一条在 Chrome 里不会出现，可以把 `OpenBar.tsx` 里的检查去掉、改成照常显示。
- 各家国产浏览器对 `qunyi://` 的处理不一样，有的会先弹「是否打开」，有的直接拦掉。
