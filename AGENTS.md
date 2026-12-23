# AGENTS.md：给接手这个仓库的 AI 看

先读完这份，再读 [docs/开发进度.md](docs/开发进度.md)，就知道项目现在做到哪、在等什么、该怎么干活。

## 项目一句话

「五子棋多人混战」：在微信里点链接就能玩的网页五子棋，支持多人组队、连珠禁手和开局规则、机器人补位、观战聊天、复盘推演、残局（VCF、三手胜）挑战。线上 https://herzking.qd.je 。

## 先读哪些文件

| 文件 | 内容 |
|---|---|
| [docs/开发进度.md](docs/开发进度.md) | 现在做到哪、待用户决定的事、未合并的分支（**每次开工先读**） |
| [docs/架构.md](docs/架构.md) | 代码结构、事件溯源、服务端说了算、部署方式 |
| [docs/需求梳理.md](docs/需求梳理.md) | 已确认的需求原文 |
| [docs/AI引擎.md](docs/AI引擎.md) | 复盘分析和机器人在玩家浏览器里算（Rapfi 网页版、机器人派活、强度设置）；服务器 Rapfi 只给后台生成平衡开局 |
| [docs/棋理.md](docs/棋理.md) | 五子棋做题思路和讲解方法（用户口述整理）；要给残局写讲解、做课程时先读 |
| [docs/VCF题库存储与按需加载方案.md](docs/VCF题库存储与按需加载方案.md) | 残局题库从哪来、怎么分级、怎么加载 |
| [docs/规划-本机AI与学习模块.md](docs/规划-本机AI与学习模块.md) | 所有 AI 改到玩家浏览器算（最高优先）、整盘标关键手、学习模块和网红阵法的规划 |
| [docs/规划-首页与账号.md](docs/规划-首页与账号.md) | 首页拆对战 / 练习 / 我的三个 tab、「我的」页、复盘推演两种 AI 分析和「存到我的棋谱」、游客账号和换设备登录码、本地存储层；含拆好的 10 个任务和先后顺序 |
| [docs/规划-简易模式.md](docs/规划-简易模式.md) | 简易模式：用户定的 9 件事、步时不限和掉线判负、站点配置 `simple`、`mode.ts`、首页和房间页改了哪些文件 |
| [docs/规划-简易与完整模式界面.md](docs/规划-简易与完整模式界面.md) | 两种模式的主页、房间、换规则、结束和分享、历史对局、设置菜单后台可配（个人设置在 `apps/web/src/prefs.ts`，菜单项在 core 的 `PREF_ITEMS`）；和规划-简易模式.md 冲突时以它为准 |
| [docs/规划-安卓原生引擎.md](docs/规划-安卓原生引擎.md) | 安卓 App 里带原生多线程 Rapfi：编译、壳上的桥、网页怎么接、实测和没验证的 |
| [docs/规划-安卓离线朗读.md](docs/规划-安卓离线朗读.md) | 安卓 App 离线朗读：sherpa-onnx 库进 APK、模型从网站下载、网页 `speech.ts`、候选模型 |
| [docs/规划-自己出题.md](docs/规划-自己出题.md) | 玩家自己出残局：出题、作答、人工批改、题目广场、「我的 → 残局」；两张表、接口和拆好的任务 |

## 目录地图

| 目录 | 内容 |
|---|---|
| `packages/core` | 规则与模型，前后端共用：棋盘、禁手、对局状态机 `game.ts`、开局、开局知识库、机器人逻辑、VCF 判题、通信协议 `protocol.ts` |
| `packages/engine` | AI：`./browser` 是浏览器用的协议解析、简易算法、VCF（Rapfi 网页版和 Worker 在 `apps/web/src/engine/`）；其余是服务器上给后台生成平衡开局用的 Rapfi 进程管理 |
| `apps/server` | Node.js 服务：HTTP + WebSocket + SQLite（`node:sqlite`）；房间 `room.ts`、管理后台接口 `admin.ts`、站点配置 `site.ts`、残局题库 `vcfPool.ts`、三手胜题库 `sanshouPool.ts` |
| `apps/web` | 前端 Vite + Preact，手机竖屏优先；页面在 `src/pages`（房间、首页、后台、残局、复盘推演、房间布局调试台），组件在 `src/components`；后台的菜单在 `src/pages/admin/menu.ts`，加设置项写进对应分类的表单，搜索框会自动收进去 |
| `data` | 随仓库部署的数据：`vcf/` 残局基础题库，`sanshou/` 三手胜基础题库，`sxg/` 漱星阁开局知识库 |
| `scripts` | 一次性工具：题库求解、开局库生成、压测 |
| `tools/teach` | 本地讲题面板：读 `data/sanshou/puzzles.json`，讲解存 `data/sanshou/lessons/<题号>.json`（格式见 `types.ts`），当前局面在 `live.json`；要讲的题在 `queue.json` |
| `deploy` | 服务器安装、自动更新、备份、nginx、上线脚本模板 |
| `android-shell` | 安卓套壳 App（直接打开线上网址，自带原生 AI 引擎） |
| `docs` | 文档 |

## 常用命令（Node ≥ 24）

```bash
npm install
npm run dev:server   # 服务端，端口 8787
npm run dev:web      # 前端，端口 5173（代理 /api 和 /ws 到 8787）
npm test             # vitest，规则、对局和服务端端到端测试
npm run typecheck    # 四个包的类型检查
npm run build        # 打包前端到 apps/web/dist
npm run teach        # 本地讲题面板，端口 5190（看着三手胜题标坐标、记讲解）
```

## 上线

- 推到 `main` 就是上线。服务器上 `renju-update.timer` 每分钟拉一次 `main`，有新提交就在旁边的目录跑 `npm ci` → `npm test` → `npm run build`，线上不动；构建好了等到没有进行中的对局（有真人在线的对局，房间里准备中不算）再换上、重启，所以推上去不一定马上生效。测试或构建失败就丢掉、线上照旧，这个提交不再重试（`deploy/update.sh`）。成功或失败都会发 Telegram 通知（机器人参数存在数据库 meta 表）。
- 注意：服务器只跑测试不跑类型检查，所以类型报错也会上线，推送前自己跑 `npm run typecheck`。
- 本机一键上线用 `ship.ps1`（含服务器地址，已在 .gitignore，不提交），模板在 `deploy/ship-template.ps1`。
- 服务器上的安装和配置写进 `deploy/` 的脚本，不在服务器上手改。

## 写代码的规矩

1. 逻辑越简单越好。能删就不加，不加多余的提醒、确认和叠加逻辑。
2. 注释只写代码现在做什么。不记改动历史，不写「以前是……」「不要这么做」。
3. 改需求时把旧逻辑整块删掉：不留开关、不做兼容、不保留「万一要改回去」的旧代码。删掉的代码 git 里都有，要找回时从提交记录里找。
4. 后台里给玩家和管理员用的配置项是功能，要保留。第 3 条说的开关，指开发途中为了回退留下的旧代码，两者不要混。
5. 站内跳转一律走 `apps/web/src/nav.ts`（`go` / `up` / `goBack`）或 wouter 的 `<Link>`，页面里的分层（比如题集、做题）也记进网址，返回才会一层一层退。不要自己写 `location.href`、`history.pushState` 或写死「返回去哪」；只有进房间用整页跳转。
6. 需要定义顺序的东西（列表、按钮、选项）做成后台可配，用和规则列表、快捷语同一个拖动排序组件 `apps/web/src/components/DragSort.tsx`。
7. 服务端说了算：客户端只发意图，规则判定放 `packages/core`，服务端校验。
8. 删除的东西如果会影响已经存进数据库或后台站点配置的数据（玩家记录、后台保存的设置、上传的题），先问用户，不直接删。
9. 找回以前删掉的功能时，自己把代码改到能接上现在的代码，再跑测试确认没坏；和现在的某个功能冲突（比如两个都想管同一个按钮）时，先问用户留哪个。

## 界面规矩

目的：不要让用户因为前期要理解很多内容而放弃（这也是做简易模式的原因）。

1. 符合直觉。
2. 不要写一堆内容让用户理解。
3. 不能符合直觉的，尽量用一眼懂的通用符号；用不了符号，就用尽量简洁的文字。

## 提交和协作

1. 一件改动一个提交。提交说明用中文写清楚加了什么、删了什么（比如「删掉房间投票的旧弹窗」），以后好从 git 里搜到。
2. 只 `git add` 自己改的具体文件，不用 `git add -A` / `git add .`。
3. 推送前 `git pull --rebase`。
4. 共用热点文件：`apps/server/src/room.ts`、`apps/server/src/index.ts`、`packages/core/src/protocol.ts`、`packages/core/src/game.ts`、`apps/web/src/pages/Room.tsx`。改 `protocol.ts` 的版本号前先拉最新代码。
5. 用户自己也会用别的 AI 改代码直接推 `main`，所以开工前先拉最新代码，别假设本地是最新的。

## 收尾规矩（每做完一件事都要做）

1. **版本号不用手动改。** 网页版本号 `v1.0.N`（首页底部显示）的最后一位是服务器的部署次数，`deploy/update.sh` 每成功部署一次自动加 1，几次提交攒成一次部署只加 1；后台菜单底部显示版本号和提交号。前两位只在大改版时由用户决定，改 `apps/web/src/version.ts`。
2. 跑 `npm test` 和 `npm run typecheck`，都通过才算做完。
3. 提交代码。
4. 更新 [docs/开发进度.md](docs/开发进度.md)：已完成里加一行（内容 + 上一步的提交号），改掉待用户决定的事和未合并分支的状态。只在聊天里说过的决定也要写进去，不然下一个 AI 不知道。
5. 提交进度文件，推送。
