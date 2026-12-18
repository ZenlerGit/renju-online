# VCF 题库存储与按需加载方案

## 1. 背景与目标

`renju-online` 的残局挑战模块已完成多源 VCF 题库汇总、内置连珠求解器校验（支持黑禁手与白抓禁）、D4 旋转/镜像对称去重与严格互斥分池。最新跑批结果如下：

- **扫描总题数**：`17,453`（meta 命中 `7,555`，repair 修正 `76`，repair 剔除坏题 `394`，内置求解器解出 `7,566`，未解出/非纯 VCF `2,256`）
- **对称去重移除**：`1,320`（完全相同坐标 `424`，旋转/镜像对称重复 `896`）
- **总入库去重题数**：`12,982`
  - **挑战池（25%）**：`3,246`
  - **练习池（75%）**：`9,736`
  - 两池严格互斥，同一题（含 8 种旋转/镜像等价局面）不会同时出现在两边。

由于题量较大，直接打包进前端 JS 主包会拖慢首屏加载。本方案采用**按「题池 × 等级」拆分静态 JSON 分片 + 前端懒加载与内存缓存**。

---

## 2. 分级标准（与五子棋冒险官方口径一致）

严格按**总手数 `ply = 2 × d - 1`** 精确匹配（`d` 为求解器最短攻方手数），**不向下兼容**：

| 等级 | 名称 | 总手数（`ply`） | 攻方手数（`d`） | 总计 | 挑战池 | 练习池 | 黑先连五(挑/练) | 白先连五(挑/练) | 白先抓禁(挑/练) |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
| 1 级 | 初出茅庐 | 3 手 | `d = 2` | 1,759 | 440 | 1,319 | 134 / 470 | 196 / 560 | 110 / 289 |
| 2 级 | 渐入佳境 | 5 手 | `d = 3` | 2,500 | 625 | 1,875 | 238 / 655 | 303 / 939 | 84 / 281 |
| 3 级 | 连珠成线 | 7 手 | `d = 4` | 1,542 | 386 | 1,156 | 132 / 377 | 169 / 526 | 85 / 253 |
| 4 级 | 一气呵成 | 9 手 | `d = 5` | 2,504 | 626 | 1,878 | 269 / 876 | 219 / 648 | 138 / 354 |
| 5 级 | 长驱直入 | 11 手 | `d = 6` | 2,932 | 733 | 2,199 | 561 / 1716 | 121 / 367 | 51 / 116 |
| 6 级 | 抓禁高手 | 13 手+ | `d ≥ 7` | 1,745 | 436 | 1,309 | 264 / 732 | 102 / 362 | 70 / 215 |

> `d = 1`（1 手，含 `白禁手VCF1手`）单独记录在 `skippedByDepth`，不混入 3 手级。

---

## 3. 存储结构

### 3.1 构建备份与服务端数据源（`data/vcf/`）

由 `scripts/build-vcf-pools.mjs` 生成，供存档审计及后续 WebSocket PK 服务端抽题使用：

```text
data/vcf/
  challenge.json   # 挑战池全量（3,246 题）
  practice.json    # 练习池全量（9,736 题）
  summary.json     # 机器可读汇总统计
  report.md        # 人类可读分级与去重报告
```

### 3.2 前端静态分片（`apps/web/public/vcf/`）

同步由 `scripts/build-vcf-pools.mjs` 生成，Vite 构建时原样复制到 `dist/vcf/`：

```text
apps/web/public/vcf/
  manifest.json      # 各等级总题数与黑先/白先/抓禁统计（< 1 KB）
  challenge-1.json   # 挑战池 1 级（440 题）
  ...
  challenge-6.json   # 挑战池 6 级（436 题）
  practice-1.json    # 练习池 1 级（1,319 题）
  ...
  practice-6.json    # 练习池 6 级（1,309 题）
```

每条分片记录采用精简字段（去掉冗余的 `pool` 与 `rule`）：

```json
{
  "id": "gq-bg3-0001",
  "level": 1,
  "depth": 2,
  "ply": 3,
  "side": "black",
  "kind": "black_five",
  "black": ["H8", "I9"],
  "white": ["H9", "G8"],
  "title": "五子棋冒险 · bg3 #1",
  "hint": "找出连续冲四取胜（VCF）",
  "source": "gomoku-quest/bg3"
}
```

---

## 4. 运行时按需加载策略

实现于 `apps/web/src/endgame/puzzles.ts` 与 `apps/web/src/pages/EndgamePage.tsx`：

1. **打开 `/endgame` 首页**
   - 调用 `loadVcfManifest()` 仅请求一次 `/vcf/manifest.json`（模块级 Promise 缓存）。
   - 用真实数据渲染 6 个等级卡片的练习题总数与限时挑战按钮文案。
2. **进入分级练习**
   - 点击某等级卡片时才调用 `loadVcfShard('practice', level)` 拉取 `/vcf/practice-<level>.json`，结果写入 `shardCache`（`Map<string, Promise<EndgamePuzzle[]>>`）。
   - 题号网格按 **60 题/页**分页渲染，切换分类（全部 / 黑先 / 白先连五 / 白先抓禁）和换题全在内存中完成。
   - 真实的 `white_forbidden` 题显示红色「禁」标记。
3. **进入限时挑战**
   - 点击「开始挑战」时拉取 `challenge-1.json`，打乱后按关卡推进。
   - 作答时在后台调用 `preloadVcfShard('challenge', nextLevel)` 预加载下一级分片，切换关卡零等待。
4. **打开求助分享链接 `?puzzle=<id>`**
   - 调用 `findPuzzleById(id)`：先查 `SAMPLE_PUZZLES` 与已缓存分片，未命中时再按 `practice` → `challenge` 顺序拉取分片定位。
5. **降级兜底**
   - 若本地尚未生成 `apps/web/public/vcf/*.json`，自动回退到内置 `SAMPLE_PUZZLES`（6 道真实样本），不影响前端运行与预览。
6. **后续好友 PK 联机扩展**
   - 服务端 `apps/server` 可直接读取 `data/vcf/challenge.json` 按房间配置（2–8 人、等级范围、题数）抽题，通过 WebSocket 统一下发，保证同房题目一致且防作弊。

---

## 5. 涉及改动文件

- `scripts/build-vcf-pools.mjs`：新增 `--web-out` 参数，除输出 `data/vcf/*` 外，同步生成 `apps/web/public/vcf/manifest.json` 与 12 个分片 JSON；分级标准对齐 `ply = 2d - 1`。
- `apps/web/src/endgame/puzzles.ts`：新增 `VcfManifest` 类型、`ply` 字段、`loadVcfManifest` / `loadVcfShard` / `preloadVcfShard` / `findPuzzleById` 懒加载与缓存 API。
- `apps/web/src/pages/EndgamePage.tsx`：接入真实 manifest 统计、挑战池按关加载与预加载、练习池按级懒加载与分页筛选、`?puzzle=<id>` 异步定位。

---

## 6. 本地验证命令（PowerShell）

```powershell
cd D:\zProject\renju-online

# 1. 重新生成 data/vcf 与 apps/web/public/vcf/（manifest + 12 个分片）
node scripts/build-vcf-pools.mjs

# 2. 检查生成的分片文件体积
Get-ChildItem apps\web\public\vcf | Format-Table Name, Length -AutoSize

# 3. 类型检查与前端构建
npm run typecheck
npm run build
```
