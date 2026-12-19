# VCF 题库全量分级与互斥分池报告

- 扫描总题数：**17453**（meta 命中：**7555**，repair 修正：**76**，repair 剔除坏题：**394**，源码/文本提取：**0**，内置求解器解出：**7568**，未解出/非纯 VCF：**2254**，缺失手数：**2254**）
- 入库前去重移除：**1316**（完全相同坐标：**425**，旋转/镜像对称重复：**891**）
- 平移疑似重复（仅统计未剔除，因靠边可能改变 VCF 成立性）：**4352**
- 总入库去重题数：**12988**
- 挑战池（25%）：**3248**
- 练习池（75%）：**9740**

## 重复题主要来源分布（Top 15）

| 来源对 | 重复题数 |
| --- | ---: |
| kaibao/实战VCF_1052题.json <-> vcf-material.json | 354 |
| vcf-batch-2002.json <-> vcf-batch-3003.json | 240 |
| vcf-batch-3003.json <-> vcf-material.json | 174 |
| kaibao/实战VCF_1052题.json <-> vcf-batch-3003.json | 119 |
| vcf-batch-1001.json <-> vcf-batch-3003.json | 115 |
| vcf-material.json <-> vcf-material.json | 67 |
| vcf-batch-2002.json <-> vcf-material.json | 53 |
| kaibao/实战VCF_1052题.json <-> vcf-batch-2002.json | 36 |
| vcf-batch-1001.json <-> vcf-batch-2002.json | 28 |
| vcf-batch-1001.json <-> vcf-material.json | 22 |
| vcf-material-12.json <-> vcf-material-12.json | 22 |
| kaibao/实战VCF_1052题.json <-> kaibao/实战VCF_1052题.json | 22 |
| kaibao/实战VCF_1052题.json <-> vcf-batch-1001.json | 21 |
| kaibao/RenjuPortalVCF.json <-> kaibao/白先VCF_puzzle.json | 17 |
| kaibao/RenjuPortalVCF.json <-> kaibao/RenjuPortalVCF.json | 10 |

## 按精确攻方手数分级统计（不向下兼容）

| 等级 | 手数 | 总计 | 挑战池 | 练习池 | 黑先连五(挑/练) | 白先连五(挑/练) | 白先抓禁(挑/练) |
| --- | --- | ---: | ---: | ---: | --- | --- | --- |
| 1 级 | 3 手（d=2） | 1759 | 440 | 1319 | 134/470 | 196/560 | 110/289 |
| 2 级 | 5 手（d=3） | 2500 | 625 | 1875 | 238/655 | 303/939 | 84/281 |
| 3 级 | 7 手（d=4） | 1543 | 386 | 1157 | 132/377 | 168/527 | 86/253 |
| 4 级 | 9 手（d=5） | 2506 | 627 | 1879 | 268/872 | 221/650 | 138/357 |
| 5 级 | 11 手（d=6） | 2941 | 735 | 2206 | 562/1722 | 121/367 | 52/117 |
| 6 级 | 13 手+（d≥7） | 1739 | 435 | 1304 | 261/723 | 102/361 | 72/220 |

## 跳过的非目标手数统计（skippedByDepth）

| 手数 | 跳过数量 |
| --- | ---: |
| 1 | 895 |
| unknown | 2254 |

## 各来源扫描概览

| 来源 | 总题数 | 有精确手数 | 命中目标等级(3/5/7/9/11/13+) | 缺失/未解 |
| --- | ---: | ---: | ---: | ---: |
| vcf-batch-1001.json | 465 | 465 | 464 | 0 |
| vcf-batch-2002.json | 932 | 932 | 932 | 0 |
| vcf-batch-3003.json | 3501 | 3501 | 3495 | 0 |
| vcf-material.json | 719 | 719 | 719 | 0 |
| vcf-material-3.json | 1014 | 1014 | 1014 | 0 |
| vcf-material-12.json | 1000 | 1000 | 500 | 0 |
| gomoku-quest/a11 | 300 | 252 | 252 | 48 |
| gomoku-quest/bg3 | 300 | 300 | 300 | 0 |
| gomoku-quest/bg5 | 300 | 300 | 300 | 0 |
| gomoku-quest/bg7 | 300 | 300 | 300 | 0 |
| gomoku-quest/bg9 | 300 | 279 | 278 | 21 |
| gomoku-quest/w1 | 300 | 298 | 1 | 2 |
| gomoku-quest/w3 | 300 | 296 | 296 | 4 |
| gomoku-quest/w5 | 300 | 295 | 295 | 5 |
| gomoku-quest/w7 | 300 | 290 | 290 | 10 |
| gomoku-quest/w9 | 300 | 273 | 273 | 27 |
| gomoku-quest/wg3 | 300 | 300 | 300 | 0 |
| gomoku-quest/wg5 | 300 | 300 | 300 | 0 |
| gomoku-quest/wg7 | 300 | 300 | 300 | 0 |
| gomoku-quest/wg9 | 300 | 293 | 293 | 7 |
| kaibao/RenjuPortalVCF.json | 4024 | 2549 | 2474 | 1475 |
| kaibao/实战VCF_1052题.json | 1050 | 695 | 680 | 355 |
| kaibao/白先VCF_puzzle.json | 548 | 248 | 248 | 300 |

## 五子棋冒险（Gomoku Quest）原分组 vs 求解器实测攻方手数

| 原分组 | 实测攻方手数分布（Top 8） |
| --- | --- |
| a11 | 6:163, 6(禁):85, unsolved:48, 2:1, 4:1, 2(禁):1, 5(禁):1 |
| bg3 | 2:300 |
| bg5 | 3:299, 2:1 |
| bg7 | 4:297, 2:3 |
| bg9 | 5:274, unsolved:21, 3:3, 1:1, 4:1 |
| w1 | 1(禁):291, 1:6, unsolved:2, 2:1 |
| w3 | 2(禁):292, unsolved:4, 2:2, 5:1, 4(禁):1 |
| w5 | 3(禁):294, unsolved:5, 6:1 |
| w7 | 4(禁):272, 4:16, unsolved:10, 5:1, 6(禁):1 |
| w9 | 5(禁):233, 5:34, unsolved:27, 4(禁):3, 7:2, 6(禁):1 |
| wg3 | 2:300 |
| wg5 | 3:299, 3(禁):1 |
| wg7 | 4:298, 3(禁):2 |
| wg9 | 5:292, unsolved:7, 4(禁):1 |

## 全部题库原始攻方手数分布（汇总）

| 手数 | 总计 |
| --- | ---: |
| 1 | 895 |
| 2 | 1794 |
| 3 | 2691 |
| 4 | 1686 |
| 5 | 2895 |
| 6 | 3234 |
| 7 | 824 |
| 8 | 568 |
| 9 | 297 |
| 10 | 178 |
| 11 | 91 |
| 12 | 26 |
| 13 | 20 |
| unknown | 2254 |
