# AI 引擎方案（复盘分析 + 机器人补位）

## 一、半步五子棋用的是什么

半步五子棋打谱（开源，MIT，仓库 `gugujiao953-ship-it/banbu-gomoku`）的 AI 全部来自现成引擎，自己只写了对接层：

| 用途 | 引擎 | 运行方式 |
|---|---|---|
| 局面分析（推荐点、胜率、主变化、前 3 候选）、人机对弈 | **Rapfi**（作者 dhbloo，GPL-3.0，基于 tag `250615`） | 网页版：编译成 WebAssembly 在浏览器 Worker 里跑；安卓：原生进程 |
| 安卓“旗舰”分析 | KataGo 五子棋分支（hzyhhzy，MIT）+ ONNX Runtime | 仅安卓，随包 3–22MB 网络 |
| 必胜搜索、引擎不可用时的兜底 | 自研 VCF 搜索 + 启发式候选排序 | 浏览器 Worker |
| 棋谱库 `.lib` | ReadLib/RenLib 的 WASM 核心 | 浏览器 Worker |

几个关键细节：

- 浏览器端对接方式参考 Rapfi 作者的网页计算器 gomocalc.com（`dhbloo/gomoku-calculator`），协议是五子棋 AI 通用的 **Piskvork 协议**（文本命令，`START 15` / `BOARD … DONE` / 返回 `x,y`），加 Yixin 扩展命令取多点分析。
- 完整强度需要下载约 **40MB** 的 NNUE 权重包，半步做成“设置里手动开启后再下载”；默认只带约 1MB 的 wasm + 95KB 小网络。
- Rapfi 的 NNUE 支持 **无禁 15 路、有禁手 15 路**，正好对应我们的两种规则；它**没有开局知识**（交换、打点阶段需要我们自己处理）。

## 二、我们怎么用：引擎放在服务端

和半步不同，我们是多人联机、服务端说了算的架构，机器人必须由服务端驱动（没有任何人打开页面时也要能落子）。所以：

```
房间 Room ──► EngineService（排队、缓存、限流）──► Rapfi 子进程（Piskvork 协议，stdin/stdout）
                     ▲
复盘分析任务 ────────┘
```

- **机器人补位**：机器人就是坐在座位上的一个特殊成员（id 形如 `bot:rapfi:3`），轮到它时 Room 向 EngineService 要一步棋，按正常 `move` 操作写入。轮流、计时、悔棋、事件溯源都不用改。
- **复盘分析**：对局结束后在后台逐手估值，得到“胜率曲线 + 失误手标记 + 每手推荐点”，存进 `games` 表，复盘时所有人看到同一份结果；复盘位走到某个局面想细看时，再按需算一次（带缓存）。
- 接口沿用 `packages/core/src/position.ts` 里预留的 `MoveEngine`，扩展为：

```ts
interface MoveEngine {
  id: string;
  /** 下一步（机器人用） */
  suggest(pos: Position, opts: { timeMs: number; level: number }): Promise<{ move: Point; score?: number }>;
  /** 分析（复盘用）：前 N 个候选点，各自的胜率和主变化 */
  analyze(pos: Position, opts: { timeMs: number; nbest: number }): Promise<Candidate[]>;
}
```

### 服务器资源

你的香港 ECS 实测：1 核 2 线程（Xeon Platinum，支持 AVX2 / AVX-512）、内存 1.7GB，并且还跑着别的项目。所以：

- 用 Rapfi 官方 Linux **AVX2** 版，单线程、置换表 64–128MB，**同一时间只算一个**（排队）。
- 机器人每步限时 0.3–2 秒（按难度）；复盘分析每手约 0.5 秒，一盘 60 手约 30 秒，低优先级后台算，结果缓存，同一局面不重复算。
- 为 Rapfi 单独建一个 systemd 服务并设 CPU/内存上限（`CPUQuota`、`MemoryMax`），保证不拖慢 card-workshop 和对局服务。

### 难度分级

| 级别 | 做法 |
|---|---|
| 入门 | 自研简易 AI（只看成五、活四、冲四、活三），不调用 Rapfi，零成本 |
| 初级 / 中级 | Rapfi 限制节点数或深度，并在前几个候选里按分数随机选 |
| 高级 / 大师 | Rapfi 0.5–2 秒全力搜索 |

### 机器人在房间里的规则

- 只有房主能添加或移除机器人，坐满+准备的条件里机器人自动“已准备”。
- 对方请求悔棋：机器人同意；提和：引擎估值接近均势时同意，否则拒绝；队友提议认输：机器人同意。
- 机器人永不掉线，不计入“掉线 60 秒可换人”。
- 开局规则（交换、打点）阶段：Rapfi 不懂开局，机器人先用简单固定策略（例如按引擎估值选更有利的一方），开局规则上线时一起做。

## 三、以后可选：浏览器端分析

复盘时“自己看”可以像半步一样在手机上跑 Rapfi WASM，不占服务器。代价是首次加载约 1MB（小网络，较弱）或 40MB（完整强度，微信里不适合默认下载）。建议放在服务端方案之后，作为“深度分析”的可选开关。

## 四、许可（GPL-3.0）注意事项

- **服务端使用**：Rapfi 作为独立进程、通过标准输入输出通信，我们的代码不受 GPL 传染；只在服务器上运行、不向用户分发二进制，GPL（非 AGPL）不要求公开源码。仍然在仓库里写明使用了 Rapfi 及其许可。
- **浏览器端使用**（第三节）：wasm 会下发到用户设备，等同于分发，必须随附 GPL 许可正文并给出对应源码（上游 tag）链接，半步就是这么做的。
- 我们的仓库目前没有 LICENSE 文件，建议先定下来（例如 MIT），第三方部分单独列在 `THIRD-PARTY-NOTICES.md`。

## 五、落地步骤

1. ✅ `packages/engine`：EngineService + Rapfi 子进程管理（Piskvork 协议解析、超时、崩溃重启、排队、结果缓存），附自研入门 AI。已用 Windows 版 Rapfi 250615 联调（见下文“引擎包现状”）。
2. 机器人补位：房主“添加机器人”到空座，服务端轮到机器人时自动落子；处理悔棋 / 和棋 / 认输的自动回应。
3. 部署：服务器下载 Rapfi 官方 Linux AVX2 版（核对 SHA-256），独立 systemd 服务，加 CPU/内存上限。
4. 复盘分析：对局结束后台逐手估值，胜率曲线与失误手展示在复盘界面（随复盘功能一起做）。
5. （可选）浏览器端 WASM 深度分析。

## 引擎包现状（packages/engine）

| 文件 | 内容 |
|---|---|
| `piskvork.ts` | 引擎进程：一次一个请求，超时结束进程，退出后下次请求自动重启 |
| `protocol.ts` | 局面 → `BOARD`/`YXBOARD`；解析 `INFO PV / DEPTH / EVAL / WINRATE / BESTLINE`（含 `+M5` 这类必胜分数） |
| `rapfi.ts` | `suggest`（`BOARD` 走一步）、`analyze`（`YXNBEST n` 多点分析）；单线程、置换表 128MB |
| `simple.ts` | 自研简易 AI（成五 / 必挡 / 活三打分，有禁手时黑不走禁手） |
| `service.ts` | 排队（机器人优先于分析）、按局面缓存、引擎给出的点再用我们的规则检查、出错退回简易 AI、连错 3 次暂停 60 秒 |

难度：1 入门（简易 AI，带随机）· 2 初级（0.2 秒，前 4 个候选里胜率差 ≤20% 随机选）· 3 中级（0.4 秒，差 ≤6%）· 4 高级（1 秒）· 5 大师（2.5 秒）。有必胜或对方要赢时不随机。

实测（本机，Rapfi 250615 Windows AVX2）：首次启动加载权重约 0.5 秒；有禁手局面 0.8 秒多点分析深度 14；进程内存约 160MB（置换表 128MB 时）。

发布包 `Rapfi-engine.7z`（官方 250615，SHA-256 `1a3e2402…4e05`）里自带 Linux 版 `pbrain-rapfi-linux-clang-avx2`，连同 `config.toml`、`model210901.bin` 和 4 个 `*.bin.lz4` 权重放在同一目录即可；服务器 CPU 支持 AVX2 / AVX-512。

联调脚本（不参与 `npm test`）：

```
node --experimental-strip-types packages/engine/test/live.manual.ts <rapfi 可执行文件>
```

## 参考

- 半步五子棋打谱：https://github.com/gugujiao953-ship-it/banbu-gomoku （第三方说明见其 `THIRD-PARTY-NOTICES.md`）
- Rapfi：https://github.com/dhbloo/rapfi （现重定向到 `dotb1ue/rapfi`，最新发布 `250615`）
- 五子棋计算器网页版：https://www.gomocalc.com ，对接代码 https://github.com/dhbloo/gomoku-calculator
- Piskvork 协议：http://petr.lastovicka.sweb.cz/protocl2en.htm
