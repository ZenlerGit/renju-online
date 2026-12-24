# Android 极简壳工程（直达 https://herzking.qd.je/）

网站更新后 App 会自动同步更新，无需重新打包。只有换引擎版本或改这个目录时才要重新打包。

App 里带原生 AI 引擎（Rapfi），见 `docs/规划-安卓原生引擎.md`。

## 打包 APK

### 方式 1：GitHub Actions 自动打包（正式的包都走这个）
- 改了 `android-shell/` 或 `scripts/rapfi-android/` 并推到 main，`.github/workflows/build-apk.yml` 会编引擎、打包，并把 `apps/web/public/download/renju.apk` 提交回仓库。
- 别的分支要测试包：GitHub 的 Actions 页面 → Build Android APK → Run workflow，选分支，运行完在页面底部下载 `renju-apk`。

### 方式 2：用 Android Studio 直接打 APK
本机打的包没有原生引擎（引擎只在 Actions 里编），App 里会用网页版引擎。
1. 打开 Android Studio，导入 `android-shell` 目录，等待 Gradle 同步。
2. 启动图标是 `app/src/main/res/drawable/ic_launcher.xml`，和网站图标是同一个群弈 Hz 标志，由 `scripts/brand-icons.py` 生成，不用另外放图。
3. 菜单栏 **Build → Build Bundle(s) / APK(s) → Build APK(s)**（正式分发建议用 **Generate Signed Bundle / APK**）。

### 方式 3：用 PWA 免打包直接装到桌面
项目已在 `apps/web/public/manifest.webmanifest` 和 `apps/web/index.html` 配好独立全屏模式：
- **安卓 Chrome / Edge**：打开网站 → 菜单 → **添加到主屏幕 / 安装应用**。
- **苹果 iPhone Safari**：打开网站 → 底部 **分享** → **添加到主屏幕**。

### 换打开的网址
命令行打包时可以换，比如测试环境（末尾要有 `/`）。这种包叫「五子棋测试」，能和正式 App 同时装：
```bash
gradle assembleDebug -PhomeUrl=https://herzking.qd.je:9443/
```

## 上传蓝奏云获取分享链接
1. 打开蓝奏云登录页：https://www.lanzou.com/u
2. 登录后点击「上传」，把打包好的 `.apk` 拖进去。
3. 上传完点文件右侧「分享」，复制链接即可分发。

## 开屏

开屏放什么在网站后台「内容 → 开屏」里换，不用重新打包。做法、格式和打包步骤见 [docs/规划-安卓开屏.md](../docs/规划-安卓开屏.md)。
