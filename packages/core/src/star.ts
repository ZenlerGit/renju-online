import type { Rating } from './match.ts';

/** 赛季段位：9 大段各 3 小段。前 26 小段攒星，最后一小段（天元）记积分、不封顶；每赛季按上赛季最高段位退回。前后端共用 */

/** safe 输了不掉星；soft 大段门口保几局再掉；hard 上来了这赛季不掉回下面的大段；none 照掉 */
export const GUARDS = { none: '不保', safe: '不掉星', soft: '保几局', hard: '不掉回去' } as const;
export type Guard = keyof typeof GUARDS;

export interface StarTier {
  name: string;
  /** 三个小段的名字，从低到高；short 接在大段名后面，full 单独用 */
  segs: { short: string; full: string }[];
  /** 每个小段几颗星；最后一大段的第三小段记积分，不看这个 */
  stars: number;
  guard: Guard;
  /** 连胜多不多加星 */
  streak: boolean;
  /** 上赛季最高到这里的，新赛季从第几大段开始 */
  back: number;
}

/** full：浦月听潮；short：一苇·浦汀 */
export const NAME_STYLES = { full: '四字', short: '大段·两字' } as const;
export type NameStyle = keyof typeof NAME_STYLES;

export interface StarConfig {
  /** 从低到高，固定 9 个 */
  tiers: StarTier[];
  style: NameStyle;
  /** 连胜到第几局起每胜两颗；0 是不多加 */
  streak: number;
  /** soft 的大段门口保几局 */
  soft: number;
  /** 掉回上一小段时比满星少几颗，0 是满星 */
  fall: number;
  /** 一局最多加几颗 */
  most: number;
  /** 段位比水平分低 gap 小段以上，每胜的星乘 times；算够 games 局的人才有。水平分 base 对应最低一小段，每 step 分高一小段 */
  boost: { times: number; gap: number; games: number; base: number; step: number };
  /** 天元：起始积分；swing 越大每局加减越多；到过天元的人新赛季从第几大段开始 */
  top: { start: number; swing: number; back: number };
  /** 一个赛季多少天 */
  days: number;
}

const tier = (name: string, stars: number, guard: Guard, streak: boolean, back: number, names: string): StarTier => ({
  name,
  segs: names.split(' ').map((n) => ({ short: n.split('/')[0]!, full: n.split('/')[1]! })),
  stars,
  guard,
  streak,
  back,
});

export const DEFAULT_STAR_CONFIG: StarConfig = {
  tiers: [
    tier('一苇', 3, 'safe', true, 0, '浦汀/浦月听潮 溪声/溪月鸣泉 水镜/水月澄心'),
    tier('两岸', 3, 'safe', true, 0, '流辉/流星渡江 峡风/峡月风回 残影/残月照江'),
    tier('三春', 4, 'soft', true, 1, '花间/花月春深 疏影/疏星暗香 松风/松月生涛'),
    tier('四岳', 4, 'soft', true, 1, '丘壑/丘月秋声 远山/山月关河 岚烟/岚月出谷'),
    tier('五湖', 5, 'hard', true, 2, '听雨/雨月惊雷 游鹤/游星访鹤 云岫/云月出岫'),
    tier('六合', 5, 'soft', true, 2, '新眉/新月如钩 斜晖/斜月横窗 望舒/名月当空'),
    tier('七夕', 6, 'soft', false, 3, '寒芒/寒星孤照 明河/明星耿夜 银汉/银月满弓'),
    tier('八极', 6, 'soft', false, 3, '瑞霭/瑞星呈祥 长虹/长星贯日 恒曜/恒星不移'),
    tier('九霄', 7, 'hard', false, 4, '金阙/金星耀阙 彗光/彗星破穹 天元/天元归一'),
  ],
  style: 'full',
  streak: 3,
  soft: 2,
  fall: 0,
  most: 4,
  boost: { times: 2, gap: 2, games: 10, base: 800, step: 40 },
  top: { start: 1500, swing: 80, back: 4 },
  days: 90,
};

/** 每一项能填的范围，后台表单和校验共用 */
export const STAR_LIMITS = {
  stars: [1, 20],
  back: [0, 8],
  streak: [0, 20],
  soft: [0, 10],
  fall: [0, 20],
  most: [1, 20],
  times: [1, 10],
  gap: [1, 26],
  games: [0, 200],
  base: [0, 5000],
  step: [1, 500],
  start: [0, 5000],
  swing: [10, 350],
  days: [1, 365],
} as const;

/** 读入后台存的设置：缺的、不合法的用默认 */
export function normalizeStar(raw: unknown): StarConfig {
  const d = DEFAULT_STAR_CONFIG;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StarConfig>;
  const int = (v: unknown, k: keyof typeof STAR_LIMITS, or: number) => (typeof v === 'number' && Number.isInteger(v) && v >= STAR_LIMITS[k][0] && v <= STAR_LIMITS[k][1] ? v : or);
  const text = (v: unknown, or: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 8) : or);
  return {
    tiers: d.tiers.map((o, i) => {
      const t: Partial<StarTier> = (Array.isArray(r.tiers) ? r.tiers[i] : null) ?? {};
      return {
        name: text(t.name, o.name),
        segs: o.segs.map((n, j) => ({ short: text(t.segs?.[j]?.short, n.short), full: text(t.segs?.[j]?.full, n.full) })),
        stars: int(t.stars, 'stars', o.stars),
        guard: t.guard && Object.hasOwn(GUARDS, t.guard) ? t.guard : o.guard,
        streak: typeof t.streak === 'boolean' ? t.streak : o.streak,
        back: int(t.back, 'back', o.back),
      };
    }),
    style: r.style && Object.hasOwn(NAME_STYLES, r.style) ? r.style : d.style,
    streak: int(r.streak, 'streak', d.streak),
    soft: int(r.soft, 'soft', d.soft),
    fall: int(r.fall, 'fall', d.fall),
    most: int(r.most, 'most', d.most),
    boost: {
      times: int(r.boost?.times, 'times', d.boost.times),
      gap: int(r.boost?.gap, 'gap', d.boost.gap),
      games: int(r.boost?.games, 'games', d.boost.games),
      base: int(r.boost?.base, 'base', d.boost.base),
      step: int(r.boost?.step, 'step', d.boost.step),
    },
    top: { start: int(r.top?.start, 'start', d.top.start), swing: int(r.top?.swing, 'swing', d.top.swing), back: int(r.top?.back, 'back', d.top.back) },
    days: int(r.days, 'days', d.days),
  };
}

/** 天元是第几小段（从 0 数） */
export const TOP_SEG = 26;
/** 天元所在大段的第一小段：天元的人最低只找到这里 */
export const TOP_TIER_SEG = 24;

/** 一个人一个赛季的成绩 */
export interface StarState {
  /** 第几小段，0–26 */
  seg: number;
  /** 这一小段里几颗星 */
  stars: number;
  /** 天元的积分，没到是 0 */
  score: number;
  /** 这赛季最高到过第几小段 */
  best: number;
  games: number;
  /** 正连胜几局 */
  streak: number;
  /** 大段门口还能保几局 */
  buffer: number;
}
export const newStar = (c: StarConfig, seg = 0, stars = 0): StarState => ({ seg, stars, score: seg === TOP_SEG ? c.top.start : 0, best: seg, games: 0, streak: 0, buffer: c.soft });

export function segName(seg: number, c: StarConfig): string {
  const t = c.tiers[Math.floor(seg / 3)]!;
  const n = t.segs[seg % 3]!;
  return c.style === 'full' ? n.full : `${t.name}·${n.short}`;
}

/** 显示用的段位：攒星的写几颗、满几颗；天元写积分，need 是 null */
export interface StarRank {
  seg: number;
  name: string;
  stars: number;
  need: number | null;
  score: number;
}
export const starRank = (s: Pick<StarState, 'seg' | 'stars' | 'score'>, c: StarConfig): StarRank => ({
  seg: s.seg,
  name: segName(s.seg, c),
  stars: s.stars,
  need: s.seg === TOP_SEG ? null : c.tiers[Math.floor(s.seg / 3)]!.stars,
  score: Math.round(s.score),
});
export const starText = (r: StarRank): string => `${r.name} ${r.need === null ? `${r.score}分` : `${r.stars}星`}`;

/** 分身的段位由强弱（1–9）定死：几级就在第几大段的中间一段 */
export const personaStar = (level: number, c: StarConfig): StarState => newStar(c, (level - 1) * 3 + 1);

/** 水平分对应第几小段 */
export const ratingSeg = (score: number, c: StarConfig): number => Math.max(0, Math.min(TOP_SEG, Math.floor((score - c.boost.base) / c.boost.step)));

/** 段位是不是明显低于水平 */
export const boosted = (seg: number, r: Pick<Rating, 'score' | 'games'>, c: StarConfig): boolean => r.games >= c.boost.games && ratingSeg(r.score, c) - seg >= c.boost.gap;

/** 和平常加一颗、掉一颗不一样的原因 */
export type StarWhy = 'boost' | 'streak' | 'safe' | 'soft' | 'hard';
export const starWhy = (why: StarWhy, buffer: number): string =>
  why === 'boost' ? '实力超过段位，多加星' : why === 'streak' ? '连胜多加一星' : why === 'safe' ? '这一段输了不掉星' : why === 'hard' ? '到了这里就不会再掉下去' : buffer ? `保底没掉段，还能保 ${buffer} 局` : '保底没掉段，再输就掉';

export interface StarGame {
  /** 我的得分：赢 1、和 0.5、输 0 */
  score: 0 | 0.5 | 1;
  /** 防刷给的权重：0 完全不动；不到一半赢了不加；打折的赢只加一颗；输了照掉；天元的积分按它打折 */
  weight?: number;
  /** 下之前的水平分，看要不要多给星 */
  rating: Pick<Rating, 'score' | 'games'>;
  /** 天元的人这局算出来的新积分 */
  topScore: number;
}

/** 下完一局 */
export function settleStar(s: StarState, { score, weight = 1, rating, topScore }: StarGame, c: StarConfig): { next: StarState; why?: StarWhy } {
  if (weight === 0) return { next: s };
  const streak = score === 1 ? s.streak + 1 : score === 0 ? 0 : s.streak;
  const base = { ...s, games: s.games + 1, streak };
  if (s.seg === TOP_SEG) return { next: { ...base, score: Math.max(0, s.score + (topScore - s.score) * weight) } };
  if (score === 1 && weight < 0.5) return { next: s };
  if (score === 0.5) return { next: base };
  const at = Math.floor(s.seg / 3);
  const t = c.tiers[at]!;
  if (score === 1) {
    const hot = weight === 1 && t.streak && c.streak > 0 && streak >= c.streak;
    const more = weight === 1 && c.boost.times > 1 && boosted(s.seg, rating, c);
    let seg = s.seg;
    let stars = s.stars + Math.min(c.most, (hot ? 2 : 1) * (more ? c.boost.times : 1));
    while (seg < TOP_SEG && stars > c.tiers[Math.floor(seg / 3)]!.stars) stars -= c.tiers[Math.floor(seg++ / 3)]!.stars;
    const top = seg === TOP_SEG;
    return {
      next: { ...base, seg, stars: top ? 0 : stars, score: top ? c.top.start : 0, best: Math.max(s.best, seg), buffer: c.soft },
      ...(more ? { why: 'boost' as const } : hot ? { why: 'streak' as const } : {}),
    };
  }
  if (t.guard === 'safe') return { next: base, why: 'safe' };
  if (s.stars > 0) return { next: { ...base, stars: s.stars - 1 } };
  if (s.seg === 0) return { next: base };
  if (s.seg % 3 === 0) {
    if (t.guard === 'hard') return { next: base, why: 'hard' };
    if (t.guard === 'soft' && s.buffer > 0) return { next: { ...base, buffer: s.buffer - 1 }, why: 'soft' };
  }
  return { next: { ...base, seg: s.seg - 1, stars: Math.max(0, c.tiers[Math.floor((s.seg - 1) / 3)]!.stars - c.fall), buffer: c.soft } };
}

/** 新赛季从哪里开始：按上次最高到过的段位退回，隔几个赛季没来都只退一次 */
export const carryStar = (best: number, c: StarConfig): StarState => newStar(c, 3 * (best === TOP_SEG ? c.top.back : c.tiers[Math.floor(best / 3)]!.back));

/** 下完一局段位怎么变的 */
export interface StarMove {
  from: StarRank;
  to: StarRank;
  /** 加减几颗星；一直在天元的是加减几分；刚进天元是 0 */
  delta: number;
  why?: StarWhy;
  buffer: number;
}
/** 两个段位差几颗星：满星和上一小段的 0 颗在同一个高度 */
export function starMove(a: StarState, b: StarState, c: StarConfig, why?: StarWhy): StarMove {
  const height = (s: StarState) => Array.from({ length: s.seg }, (_, i) => c.tiers[Math.floor(i / 3)]!.stars).reduce((x, y) => x + y, 0) + s.stars;
  const delta = a.seg === TOP_SEG ? Math.round(b.score) - Math.round(a.score) : b.seg === TOP_SEG ? 0 : height(b) - height(a);
  return { from: starRank(a, c), to: starRank(b, c), delta, buffer: b.buffer, ...(why ? { why } : {}) };
}

/** 「我的」和排位页要显示的：现在是第几赛季、什么时候结束、我的段位、以前的称号 */
export interface SeasonView {
  n: number;
  endsAt: number;
  rank: StarRank;
  /** 这赛季最高到过的段位名 */
  best: string;
  games: number;
  /** 以前每个赛季到过的最高段位，新的在前 */
  history: { n: number; title: string }[];
}
