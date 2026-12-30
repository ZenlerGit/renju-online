# VCF 题库存储与按需加载

## 1. 题从哪来

- **基础题库**：五子棋冒险 4,200 道（`scripts/solve-gomoku-quest.mjs` 的输出），存在服务器数据目录 `vcf/base.json`，后台「换基础题库」整份换，不进仓库（见 [内容资产.md](内容资产.md)）。
- **上传的题**：后台「残局题库 → 上传求解结果」传进来的题（格式同上，有 `problems` 列表，如 `scripts/solve-other-vcf-packs.mjs` 输出的 `other_vcf_solved.json`），存在服务器数据目录 `<数据库目录>/vcf/uploads.json`（线上是 `/var/lib/renju/vcf/`），部署不会覆盖。
- **后台设置**（每组题的等级、挑战占比、随机种子）：存数据库 meta `vcf_pool`。

服务启动时读基础题库和上传的题，每道题用游戏自己的判题（`@renju/core` 的 `VcfJudge`）把答案走一遍：每手进攻要是冲四、防守走唯一防点、最后一手判胜。走不通的不收，同一局面（含 8 种旋转/镜像）只收一次。后台总览里能看到基础题库里没收进来的题和原因。

## 2. 分组和等级

题按「来源 × 题型 × 手数」分组。每组在后台选放进几级（或「不用」）和多少比例进挑战，其余进练习；挑战和练习严格互斥。

默认等级（总手数 = 攻防合计）：

| 等级 | 黑先 / 白先 VCF（连五） | 白先抓禁 |
| --- | --- | --- |
| 1 级 | 3 手 | 1 手 |
| 2 级 | 5 手 | 3 手 |
| 3 级 | 7 手 | 5 手 |
| 4 级 | 9 手 | 7 手 |
| 5 级 | 11 手 | 9 手 |
| 6 级 | 13 手以上 | 11 手以上 |

- 基础题库默认 75% 进挑战、25% 练习；上传的题默认只进练习。
- 6 级只进练习，挑战和 PK 只用 1–5 级。
- 组内按「随机种子 + 题号」的哈希排序，取前 N% 进挑战，所以改比例只会挪动边上的题；「随机重抽」换种子重新分。

## 3. 分片（服务端直接返回）

服务端在内存里生成，改设置或上传后立即更新，玩家刷新即生效：

```text
/vcf/manifest.json      各级练习 / 挑战题数和题型统计
/vcf/challenge-1..6.json
/vcf/practice-1..6.json
```

每条记录：

```json
{
  "id": "gq-bg3-0001", "level": 1, "depth": 2, "ply": 3,
  "side": "black", "kind": "black_five",
  "black": ["H8"], "white": ["H9"],
  "title": "五子棋冒险 · gq-bg3-0001", "hint": "黑先，连续冲四取胜",
  "source": "五子棋冒险",
  "line": ["I4", "H3", "G4"]
}
```

`line` 是正解（进攻、防守交替，最后一手进攻取胜），「看答案」直接用它。

## 4. 前端加载

`apps/web/src/endgame/puzzles.ts`：`loadVcfManifest()` 只拉一次 manifest；进某一级练习或挑战时才拉对应分片并缓存；`?puzzle=<id>` 求助链接先查已缓存分片，再逐片查。

闯关地图（`apps/web/src/endgame/map/`）：宝塔一层一级，里面 20 题一章。每层做了多少、停在哪一题只要题号，读 `/vcf/ids.json`（每级练习和困难模式的题号，按做题顺序）；VCT 读 `/sanshou/ids.json`（每个题集的题号）。做对的题号记在 `puzzleProgress.solved`（跟账号同步），上次做到哪一题记在本机 `renju.puzzleMap`。一级（VCT 一个题集）按顺序做：做对过的随时能进，没做对的只能进第一道，点后面的提示先做哪题；做题页的「下一题」同样。

## 5. 上传接口

都要后台登录。浏览器把文件拆成每块 300 题发送（单次请求不超过 nginx 对 `/api/manage/` 的 600k 限制）。

- `POST /api/manage/vcf/upload/check` `{ fileName, items }`：逐条校验和去重，返回每题状态（可加入 / 重复 / 没解出或判题不过）和所在组。
- `POST /api/manage/vcf/upload/add` `{ fileName, items, levels }`：`levels` 是「组 → 等级」，只加选中的组；新组默认挑战占比 0（只进练习）。
- `GET /api/manage/vcf`、`POST /api/manage/vcf/apply` `{ buckets, reshuffle }`：读 / 改每组的等级和挑战占比。
