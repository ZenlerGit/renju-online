import type { FairWhy } from './fairPlay.ts';
/** 赛季星级段位：赢了加星、输了掉星，攒满升段；每赛季重来一次，留下上赛季的称号。前后端共用 */

export interface StarTier {
  name: string;
  /** 攒几颗星升到下一段；最后一段不封顶，不看这个 */
  stars: number;
  /** 这一段输了不掉星 */
  safe: boolean;
}

export interface StarConfig {
  /** 从低到高 */
  tiers: StarTier[];
  /** 连胜到第几局起每局多加一颗星；0 是不多加 */
  streak: number;
  /** 每次升段送几次保护：在这一段 0 星时输了不掉段 */
  shield: number;
  /** 一个赛季多少天 */
  days: number;
  /** 新赛季留下几成星（百分数），最后一段里多攒的不算 */
  keep: number;
}

export const DEFAULT_STAR_CONFIG: StarConfig = {
  tiers: [
    { name: '青铜', stars: 3, safe: true },
    { name: '白银', stars: 4, safe: false },
    { name: '黄金', stars: 4, safe: false },
    { name: '铂金', stars: 5, safe: false },
    { name: '钻石', stars: 5, safe: false },
    { name: '王者', stars: 5, safe: false },
  ],
  streak: 3,
  shield: 1,
  days: 60,
  keep: 50,
};

/** 每一项能填的范围，后台表单和校验共用 */
export const STAR_LIMITS = { tiers: [2, 12], stars: [1, 10], streak: [0, 20], shield: [0, 5], days: [1, 365], keep: [0, 100] } as const;

/** 读入后台存的设置：缺的、不合法的用默认 */
export function normalizeStar(raw: unknown): StarConfig {
  const d = DEFAULT_STAR_CONFIG;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StarConfig>;
  const int = (v: unknown, k: keyof typeof STAR_LIMITS, or: number) => (typeof v === 'number' && Number.isInteger(v) && v >= STAR_LIMITS[k][0] && v <= STAR_LIMITS[k][1] ? v : or);
  const tiers = (Array.isArray(r.tiers) ? r.tiers : [])
    .flatMap((t: Partial<StarTier> | null) => (typeof t?.name === 'string' && t.name.trim() ? [{ name: t.name.trim().slice(0, 8), stars: int(t.stars, 'stars', 3), safe: t.safe === true }] : []))
    .slice(0, STAR_LIMITS.tiers[1]);
  return {
    tiers: tiers.length >= STAR_LIMITS.tiers[0] ? tiers : d.tiers,
    streak: int(r.streak, 'streak', d.streak),
    shield: int(r.shield, 'shield', d.shield),
    days: int(r.days, 'days', d.days),
    keep: int(r.keep, 'keep', d.keep),
  };
}

/** 一个人一个赛季的成绩；stars 是从最低一段 0 星起一共攒了几颗，段位由它换算 */
export interface StarState {
  stars: number;
  /** 这赛季最多到过几颗 */
  best: number;
  games: number;
  /** 正连胜几局 */
  streak: number;
  /** 还剩几次保护 */
  shield: number;
}
export const newStar = (c: StarConfig, stars = 0): StarState => ({ stars, best: stars, games: 0, streak: 0, shield: c.shield });

/** 显示用的段位：第几段、名字、这一段里几颗星、几颗升段（最后一段没有） */
export interface StarRank {
  tier: number;
  name: string;
  stars: number;
  need: number | null;
}

/** 一共攒了 stars 颗是什么段位 */
export function starRank(stars: number, c: StarConfig): StarRank {
  let left = stars;
  for (const [tier, t] of c.tiers.entries()) {
    if (tier === c.tiers.length - 1) return { tier, name: t.name, stars: left, need: null };
    if (left < t.stars) return { tier, name: t.name, stars: left, need: t.stars };
    left -= t.stars;
  }
  throw new Error('没有段位');
}
export const starText = (r: StarRank): string => `${r.name} ${r.stars}星`;

/** 到最后一段一共要几颗 */
export const topStars = (c: StarConfig): number => c.tiers.slice(0, -1).reduce((sum, t) => sum + t.stars, 0);

/** 分身的星：由强弱（1–9）定死，1 级在最低一段，9 级在最后一段下面一点；只用来挑对手和显示 */
export const personaStars = (level: number, c: StarConfig): number => Math.floor(((level - 1) / 9) * topStars(c));

/** 星星为什么和平常不一样：连胜多加、保护没掉段、这一段不掉星 */
export type StarWhy = 'streak' | 'shield' | 'safe';
export const STAR_WHY: Record<StarWhy, string> = { streak: '连胜多加一星', shield: '段位保护，没掉段', safe: '这一段输了不掉星' };

/** 下完一局；score 是我的得分：赢 1、和 0.5、输 0。和棋只记局数。weight 是防刷给的权重：0 完全不动；不到一半赢了不加；打折的连胜不多加；输了照掉 */
export function settleStar(s: StarState, score: 0 | 0.5 | 1, c: StarConfig, weight = 1): { next: StarState; why?: StarWhy } {
  if (weight === 0 || (score === 1 && weight < 0.5)) return { next: s };
  const base = { ...s, games: s.games + 1 };
  if (score === 0.5) return { next: base };
  const at = starRank(s.stars, c);
  if (score === 1) {
    const streak = s.streak + 1;
    const more = weight === 1 && c.streak > 0 && streak >= c.streak;
    const stars = s.stars + (more ? 2 : 1);
    const up = starRank(stars, c).tier > at.tier;
    return { next: { ...base, stars, best: Math.max(s.best, stars), streak, shield: up ? c.shield : s.shield }, ...(more ? { why: 'streak' as const } : {}) };
  }
  const lost = { ...base, streak: 0 };
  if (c.tiers[at.tier]!.safe) return { next: lost, why: 'safe' };
  if (s.stars === 0) return { next: lost };
  if (at.stars === 0 && s.shield > 0) return { next: { ...lost, shield: s.shield - 1 }, why: 'shield' };
  return { next: { ...lost, stars: s.stars - 1 } };
}

/** 过了 seasons 个赛季，新赛季从几颗星开始 */
export function carryStar(s: StarState, seasons: number, c: StarConfig): StarState {
  let stars = s.stars;
  for (let i = 0; i < seasons && stars > 0; i++) stars = Math.floor((Math.min(stars, topStars(c)) * c.keep) / 100);
  return newStar(c, stars);
}

/** 下完一局段位怎么变的 */
export interface StarMove {
  from: StarRank;
  to: StarRank;
  delta: number;
  why?: StarWhy;
  /** 防刷少算了，为什么 */
  cut?: FairWhy;
}

/** 防刷少算了的，结算卡上写为什么 */
export const CUT_WHY: Record<FairWhy, string> = { bot: '有机器人', repeat: '总碰到同一个人', placing: '对手刚开始排位' };
export const cutText = (why: FairWhy, delta: number): string => `${CUT_WHY[why]}，${delta ? '少算星' : '这局不算星'}`;

/** 「我的」和排位页要显示的：现在是第几赛季、什么时候结束、我的段位、以前的称号 */
export interface SeasonView {
  n: number;
  endsAt: number;
  rank: StarRank;
  best: StarRank;
  games: number;
  /** 以前每个赛季到过的最高段位，新的在前 */
  history: { n: number; title: string }[];
}
