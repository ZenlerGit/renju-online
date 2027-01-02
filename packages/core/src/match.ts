import type { FairNote } from './fairPlay.ts';
import { getRule } from './rules/index.ts';
import { DEFAULT_STAR_CONFIG, normalizeStar, TOP_SEG, TOP_TIER_SEG, type SeasonView, type StarConfig, type StarMove, type StarRank } from './star.ts';

/** 匹配：两种玩法、后台配置、排队的样子、分身，前后端共用。段位在 star.ts，配对在 apps/server/src/match/ */

/** casual 匹配：先来先配，不算星；rank 排位：找段位相近的，算星 */
export const MATCH_MODES = { casual: '匹配', rank: '排位' } as const;
export type MatchMode = keyof typeof MATCH_MODES;
export type MatchSize = 1 | 2;

export interface MatchClock {
  minutes: number;
  moveSeconds: number;
}

export interface MatchConfig {
  enabled: boolean;
  /** 开不开排位；关着时只有匹配，不显示段位，赛季也停着 */
  rank: boolean;
  /** 能匹配的规则（规则的 key），按这个顺序优先；停用的规则自动跳过 */
  rules: string[];
  /** 每方多少时间 */
  clock: MatchClock;
  /** 没人时让不让分身上场；不让就一直等人 */
  bot: boolean;
  /** 等多少秒还没人就让分身上场，每次前后浮动四成 */
  botAfterSeconds: number;
  /** 配上以后多少秒内没进房间算没来 */
  joinSeconds: number;
  /** 排位：开始只找差 start 个小段以内的，每过 everySeconds 秒放宽 step 个，最多到 max */
  near: { start: number; step: number; everySeconds: number; max: number };
  star: StarConfig;
  rating: RatingConfig;
}

/** 水平分怎么算；玩家看不到，只用来决定要不要多给星 */
export interface RatingConfig {
  /** 新人的分 */
  start: number;
  /** 新人的分有多拿不准：越大，头几局涨跌越多 */
  spread: number;
  /** 下多了以后最少还有多拿不准：越大，老手每局涨跌越多 */
  minSpread: number;
}

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  enabled: false,
  rank: false,
  rules: ['freestyle', 'renju'],
  clock: { minutes: 5, moveSeconds: 30 },
  bot: true,
  botAfterSeconds: 30,
  joinSeconds: 20,
  near: { start: 1, step: 1, everySeconds: 5, max: 6 },
  star: DEFAULT_STAR_CONFIG,
  rating: { start: 1200, spread: 350, minSpread: 45 },
};

/** 每一项能填的范围，后台表单和校验共用 */
export const MATCH_LIMITS = {
  minutes: [1, 60],
  moveSeconds: [5, 300],
  botAfterSeconds: [1, 600],
  joinSeconds: [10, 60],
  start: [0, 26],
  step: [0, 26],
  everySeconds: [1, 60],
  max: [0, 26],
  score: [0, 5000],
  spread: [10, 1000],
} as const;

/** 读入后台存的匹配设置：缺的、不合法的用默认 */
export function normalizeMatch(raw: unknown): MatchConfig {
  const d = DEFAULT_MATCH_CONFIG;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<MatchConfig>;
  const int = (v: unknown, k: keyof typeof MATCH_LIMITS, or: number) => (typeof v === 'number' && Number.isInteger(v) && v >= MATCH_LIMITS[k][0] && v <= MATCH_LIMITS[k][1] ? v : or);
  const start = int(r.near?.start, 'start', d.near.start);
  const spread = int(r.rating?.spread, 'spread', d.rating.spread);
  return {
    enabled: r.enabled === true,
    rank: r.rank === true,
    rules: Array.isArray(r.rules) ? [...new Set(r.rules.filter((k) => typeof k === 'string'))] : d.rules,
    clock: { minutes: int(r.clock?.minutes, 'minutes', d.clock.minutes), moveSeconds: int(r.clock?.moveSeconds, 'moveSeconds', d.clock.moveSeconds) },
    bot: typeof r.bot === 'boolean' ? r.bot : d.bot,
    botAfterSeconds: int(r.botAfterSeconds, 'botAfterSeconds', d.botAfterSeconds),
    joinSeconds: int(r.joinSeconds, 'joinSeconds', d.joinSeconds),
    near: { start, step: int(r.near?.step, 'step', d.near.step), everySeconds: int(r.near?.everySeconds, 'everySeconds', d.near.everySeconds), max: Math.max(start, int(r.near?.max, 'max', d.near.max)) },
    star: normalizeStar(r.star),
    rating: { start: int(r.rating?.start, 'score', d.rating.start), spread, minSpread: Math.min(spread, int(r.rating?.minSpread, 'spread', d.rating.minSpread)) },
  };
}

/** 能匹配的规则：后台勾了、规则启用着、是五连的普通规则 */
export function matchRules<R extends { key: string; rule: Parameters<typeof getRule>[0]; enabled: boolean }>(cfg: MatchConfig, rules: readonly R[]): R[] {
  return cfg.rules.flatMap((k) => rules.filter((r) => r.key === k && r.enabled && getRule(r.rule).strongEngine));
}

/** 想怎么下：规则能多选，至少一个 */
export interface MatchWant {
  mode: MatchMode;
  rules: string[];
  size: MatchSize;
}

// ---------- 分身 ----------

/** 分身怎么下：level 1–9 强弱；tricky 0–3 多爱走骗招；pace 平均想几秒 */
export interface PersonaStyle {
  level: number;
  tricky: number;
  pace: number;
}
/** 分身：我们自己养的棋手，和普通账号一样有名字、头像、战绩；段位由强弱定死 */
export interface Persona extends PersonaStyle {
  id: string;
  nickname: string;
  avatar: string;
  /** 上不上场 */
  on: boolean;
}
export const PERSONA_LIMITS = { level: [1, 9], tricky: [0, 3], pace: [1, 20] } as const;

/** 水平分：score 分数，rd 有多拿不准，vol 发挥稳不稳（只有 1 对 1 的 Glicko-2 用） */
export interface Rating {
  score: number;
  rd: number;
  vol: number;
  games: number;
}
export const newRating = (c: RatingConfig): Rating => ({ score: c.start, rd: c.spread, vol: 0.06, games: 0 });

/** 等了这么久，能接受差几个小段 */
export function matchRange(cfg: MatchConfig, waitedMs: number): number {
  const { start, step, everySeconds, max } = cfg.near;
  return Math.min(max, start + step * Math.floor(waitedMs / 1000 / everySeconds));
}

/** 天元的人只和天元、九霄的人下 */
export const canMeet = (a: number, b: number): boolean => (a !== TOP_SEG && b !== TOP_SEG) || Math.min(a, b) >= TOP_TIER_SEG;

// ---------- 接口 ----------

export interface MatchPerson {
  userId: string;
  nickname: string;
  avatar?: string;
  /** 排位才有 */
  rank?: string;
}

/** 正在等人的一行，点「应战」就和他下 */
export interface MatchOffer extends MatchPerson {
  rules: string[];
  waitedMs: number;
}

/** POST /api/rooms/match：排队，之后每秒发一次当作还在等 */
export type MatchReply =
  | { state: 'waiting'; waitedMs: number; /** 和我一起在等的人数（不算自己） */ others: number; /** 排位现在找的段位范围 */ range?: [string, string] }
  | { state: 'found'; roomId: string };

/** GET /api/rooms/match：对战页要显示的 */
export interface MatchInfo {
  waiting: number;
  /** 这赛季的我；排位关着、还没登记账号时没有 */
  season: SeasonView | null;
  offers: MatchOffer[];
  /** 我没下完的匹配局 */
  roomId: string | null;
}

/** 房间快照里的匹配信息；gather 等人到齐，play 在下，over 下完了，absent 有人没来 */
export interface RoomMatchView {
  stage: 'gather' | 'play' | 'over' | 'absent';
  /** 每个人的段位（排位才有） */
  ranks: Record<string, string>;
  /** 等人到齐的截止时刻 */
  until: number;
  /** 下完后每人的星星变化（排位才有） */
  changes?: Record<string, StarMove>;
  /** 排位里人没凑齐、有分身补位的局：不算星 */
  noStars?: boolean;
  /** 防刷生效、这局少算或不算的人 */
  fair?: Record<string, FairNote>;
}

/** GET /api/rooms/match/player?id=：点头像看到的战绩 */
export interface PlayerCard {
  total: number;
  wins: number;
  losses: number;
  draws: number;
  /** 下过排位才有 */
  rank?: StarRank;
}
