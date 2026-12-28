/** 段位名字：给每个段位配一个好听的名字，跟在段位后面（「六级 · 眠三」）。几套里选一套，单个能改；前后端共用 */

/** 三套匹配方案各自的段位，从低到高：A 段位，B 等级，C 赛季阶 */
export const LADDERS = {
  grade: { name: '段位', ranks: ['十级', '九级', '八级', '七级', '六级', '五级', '四级', '三级', '二级', '一级', '初段', '二段', '三段', '四段', '五段', '六段', '七段', '八段', '九段'] },
  level: { name: '等级', ranks: ['1 级', '2 级', '3 级', '4 级', '5 级', '6 级', '7 级', '8 级', '9 级', '10 级'] },
  tier: { name: '赛季阶', ranks: ['一阶', '二阶', '三阶', '四阶', '五阶', '六阶'] },
} as const satisfies Record<string, { name: string; ranks: readonly string[] }>;
export type Ladder = keyof typeof LADDERS;

export type RankSetId = 'shape' | 'opening' | 'poem' | 'cute' | 'wuxia';
export type RankSet = { name: string } & Record<Ladder, string[]>;

/** 每条段位的名字从低到高写 */
const set = (name: string, grade: string, level: string, tier: string): RankSet => ({ name, grade: grade.split(' '), level: level.split(' '), tier: tier.split(' ') });

export const RANK_SETS: Record<RankSetId, RankSet> = {
  shape: set(
    '棋形招法',
    '落子 连子 眠二 活二 眠三 跳三 活三 冲四 跳四 活四 四三 先手 做棋 双杀 连攻 追杀 抓禁 绝杀 五连',
    '落子 连子 活二 眠三 活三 冲四 活四 四三 绝杀 五连',
    '活二 活三 冲四 活四 四三 五连',
  ),
  opening: set(
    '开局名',
    '彗星 游星 流星 长星 疏星 丘月 瑞星 斜月 山月 松月 新月 残月 雨月 金星 云月 溪月 寒星 浦月 花月',
    '彗星 流星 疏星 瑞星 新月 雨月 云月 寒星 浦月 花月',
    '流星 疏星 新月 云月 浦月 花月',
  ),
  poem: set(
    '古风意境',
    '拈子 临枰 听雨 观棋 敲灯 对月 问道 入局 烂柯 忘忧 守拙 若愚 斗力 小巧 用智 通幽 化境 坐照 入神',
    '拈子 临枰 观棋 对月 问道 入局 斗力 通幽 坐照 入神',
    '拈子 观棋 入局 通幽 坐照 入神',
  ),
  cute: set(
    '轻松可爱',
    '小豆丁 摆豆豆 找朋友 排排坐 三连萌 堵门员 小机灵 挖坑王 连珠侠 小棋痴 小高手 拆招王 布阵师 鬼点子 大魔王 常胜喵 棋盘霸 五子怪 五子仙',
    '小豆丁 摆豆豆 排排坐 堵门员 小机灵 挖坑王 连珠侠 小高手 大魔王 五子仙',
    '小豆丁 排排坐 堵门员 挖坑王 大魔王 五子仙',
  ),
  wuxia: set(
    '江湖',
    '拜师 扎马 练招 试剑 出山 闯荡 拆招 破阵 藏锋 成名 少侠 剑客 游侠 名宿 长老 掌门 宗师 盟主 天元',
    '拜师 练招 出山 闯荡 成名 少侠 剑客 掌门 盟主 天元',
    '拜师 出山 少侠 掌门 盟主 天元',
  ),
};

export interface RankNameConfig {
  /** 用哪一套；off 只显示段位 */
  set: RankSetId | 'off';
  /** 改过的名字：哪一套 → 哪个段位（LADDERS 里的写法）→ 名字 */
  custom: Partial<Record<RankSetId, Record<string, string>>>;
}
export const DEFAULT_RANK_NAMES: RankNameConfig = { set: 'shape', custom: {} };
export const RANK_NAME_MAX = 6;

/** 读入后台存的设置：不认识的、空的、和原来一样的名字去掉 */
export function normalizeRankNames(raw: unknown): RankNameConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<RankNameConfig>;
  const custom: RankNameConfig['custom'] = {};
  for (const id of Object.keys(RANK_SETS) as RankSetId[]) {
    const kept = (Object.keys(LADDERS) as Ladder[]).flatMap((ladder) =>
      LADDERS[ladder].ranks.flatMap((rank, i) => {
        const v = r.custom?.[id]?.[rank];
        const name = typeof v === 'string' ? [...v.trim()].slice(0, RANK_NAME_MAX).join('') : '';
        return name && name !== RANK_SETS[id][ladder][i] ? [[rank, name]] : [];
      }),
    );
    if (kept.length) custom[id] = Object.fromEntries(kept);
  }
  return { set: r.set === 'off' || Object.hasOwn(RANK_SETS, r.set ?? '') ? r.set! : DEFAULT_RANK_NAMES.set, custom };
}

/** 这条段位现在的名字，从低到高，和 LADDERS 里的段位一一对应；不用名字时是空的 */
export function rankNames(ladder: Ladder, c: RankNameConfig): string[] {
  const id = c.set;
  return id === 'off' ? [] : LADDERS[ladder].ranks.map((rank, i) => c.custom[id]?.[rank] || RANK_SETS[id][ladder][i]!);
}
