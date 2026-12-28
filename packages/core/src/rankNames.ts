/** 段位名字：大段名加数字（「黄金 2段」「金丹 2层」），数字越大越强。几套里选一套，大段名能改；前后端共用 */

/** 三套匹配方案各自的段位，从低到高：A 段位，B 等级，C 赛季星级。steps 是每个大段分几小段，1 是不分；C 的数字是星，由方案自己接在后面 */
export const LADDERS = {
  grade: { name: '方案 A', steps: [3, 3, 3, 3, 3, 3, 1] },
  level: { name: '方案 B', steps: [2, 2, 2, 2, 2] },
  tier: { name: '方案 C', steps: [1, 1, 1, 1, 1, 1] },
} as const satisfies Record<string, { name: string; steps: readonly number[] }>;
export type Ladder = keyof typeof LADDERS;

export type RankSetId = 'metal' | 'xiuxian' | 'player' | 'exam' | 'wuxia' | 'shape' | 'opening' | 'poem' | 'cute';
/** unit 是小段的量词；三种段位的大段名都从低到高 */
export type RankSet = { name: string; unit: string } & Record<Ladder, string[]>;

const set = (name: string, unit: string, grade: string, level: string, tier: string): RankSet => ({ name, unit, grade: grade.split(' '), level: level.split(' '), tier: tier.split(' ') });

export const RANK_SETS: Record<RankSetId, RankSet> = {
  metal: set('青铜到王者', '段', '青铜 白银 黄金 铂金 钻石 大师 王者', '青铜 白银 黄金 钻石 王者', '青铜 白银 黄金 铂金 钻石 王者'),
  xiuxian: set('修仙', '层', '练气 筑基 金丹 元婴 化神 渡劫 飞升', '练气 筑基 金丹 元婴 化神', '练气 筑基 金丹 元婴 化神 飞升'),
  player: set('棋手', '段', '新手 好手 高手 名手 大师 宗师 棋王', '新手 好手 高手 大师 棋王', '新手 好手 高手 大师 宗师 棋王'),
  exam: set('科举', '级', '童生 秀才 举人 进士 探花 榜眼 状元', '童生 秀才 举人 进士 状元', '童生 秀才 举人 进士 榜眼 状元'),
  wuxia: set('江湖', '段', '弟子 少侠 大侠 长老 掌门 宗师 盟主', '弟子 少侠 大侠 掌门 盟主', '弟子 少侠 大侠 掌门 宗师 盟主'),
  shape: set('棋形招法', '段', '落子 活二 活三 冲四 活四 四三 五连', '活二 活三 冲四 四三 五连', '活二 活三 冲四 活四 四三 五连'),
  opening: set('开局名', '段', '流星 疏星 新月 云月 寒星 浦月 花月', '流星 疏星 新月 浦月 花月', '流星 疏星 新月 云月 浦月 花月'),
  poem: set('古风意境', '段', '拈子 观棋 入局 用智 通幽 坐照 入神', '拈子 观棋 入局 通幽 入神', '拈子 观棋 入局 通幽 坐照 入神'),
  cute: set('轻松可爱', '段', '小豆丁 排排坐 堵门员 挖坑王 棋盘霸 大魔王 五子仙', '小豆丁 排排坐 堵门员 挖坑王 五子仙', '小豆丁 排排坐 堵门员 挖坑王 大魔王 五子仙'),
};

export interface RankNameConfig {
  /** 用哪一套；off 是用方案自己的段位 */
  set: RankSetId | 'off';
  /** 改过的大段名：哪一套 → 哪种段位 → 从低到高，空的用原来的 */
  custom: Partial<Record<RankSetId, Partial<Record<Ladder, string[]>>>>;
}
export const DEFAULT_RANK_NAMES: RankNameConfig = { set: 'metal', custom: {} };
export const RANK_NAME_MAX = 6;

/** 读入后台存的设置：不认识的去掉，空的、和原来一样的名字存成空的 */
export function normalizeRankNames(raw: unknown): RankNameConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<RankNameConfig>;
  const custom: RankNameConfig['custom'] = {};
  for (const id of Object.keys(RANK_SETS) as RankSetId[]) {
    for (const ladder of Object.keys(LADDERS) as Ladder[]) {
      const mine = r.custom?.[id]?.[ladder];
      const names = RANK_SETS[id][ladder].map((old, i) => {
        const v = Array.isArray(mine) ? mine[i] : '';
        const name = typeof v === 'string' ? [...v.trim()].slice(0, RANK_NAME_MAX).join('') : '';
        return name === old ? '' : name;
      });
      if (names.some(Boolean)) (custom[id] ??= {})[ladder] = names;
    }
  }
  return { set: r.set === 'off' || Object.hasOwn(RANK_SETS, r.set ?? '') ? r.set! : DEFAULT_RANK_NAMES.set, custom };
}

/** 这种段位显示的名字，从低到高，一共 19、10、6 个；set 是 off 时是空的 */
export function rankNames(ladder: Ladder, c: RankNameConfig): string[] {
  const id = c.set;
  if (id === 'off') return [];
  const { unit, [ladder]: names } = RANK_SETS[id];
  return LADDERS[ladder].steps.flatMap((n, i) => {
    const name = c.custom[id]?.[ladder]?.[i] || names[i]!;
    return n === 1 ? [name] : Array.from({ length: n }, (_, k) => `${name} ${k + 1}${unit}`);
  });
}
