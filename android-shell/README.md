# Android 极简壳工程（直达 https://herzking.qd.je/）

网站更新后 App 会自动同步更新，无需重新打包。只有换引擎版本或改这个目录时才要重新打包。

App 里带了原生 AI 引擎（Rapfi，`app/src/main/jniLibs/`），引擎权重在打包时从 `apps/web/public/rapfi/250615/` 复制进来，所以要在完整的仓库里打包，不能只拷这个目录。见 `docs/规划-安卓原生引擎.md`。

## 打包 APK（二选一）

### 方式 1：用 Android Studio 直接打 APK
1. 打开 Android Studio，导入 `android-shell` 目录，等待 Gradle 同步。
2. 图标建议把 `apps/web/public/apple-touch-icon.png` 放进 `app/src/main/res/mipmap-xxxhdpi/ic_launcher.png`（或在 Android Studio 右键 `res` → **New → Image Asset** 自动生成）。
3. 菜单栏 **Build → Build Bundle(s) / APK(s) → Build APK(s)**（正式分发建议用 **Generate Signed Bundle / APK**）。

### 方式 2：用 PWA 免打包直接装到桌面
项目已在 `apps/web/public/manifest.webmanifest` 和 `apps/web/index.html` 配好独立全屏模式：
- **安卓 Chrome / Edge**：打开网站 → 菜单 → **添加到主屏幕 / 安装应用**。
- **苹果 iPhone Safari**：打开网站 → 底部 **分享** → **添加到主屏幕**。

### 测试包
命令行打包时可以换打开的网址，比如测试环境（这种包还带电脑模拟器用的引擎）：
```bash
gradle assembleDebug -PhomeUrl=https://herzking.qd.je:9443/
```

## 上传蓝奏云获取分享链接
1. 打开蓝奏云登录页：https://www.lanzou.com/u
2. 登录后点击「上传」，把打包好的 `.apk` 拖进去。
3. 上传完点文件右侧「分享」，复制链接即可分发。
