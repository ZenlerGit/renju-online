import { getRule } from './rules/index.ts';

/** 匹配：四种做法、后台配置、排队的样子、段位名，前后端共用。配对在 apps/server/src/match/ */

/**
 * 找对手的做法，后台选一种：
 * quick 一键，先来先配；rank 按段位找，等得越久找得越宽；pick 自己勾能接受的规则、快慢、人数；board 挂出来等人应战。
 */
export const MATCH_STYLES = {
  quick: { name: '一键开局', desc: '点一下就排队，先来先配，不分水平' },
  rank: { name: '段位匹配', desc: '找水平相近的人，等得越久找得越宽，赢了升段位' },
  pick: { name: '自己挑', desc: '勾上能接受的规则、快慢、人数，每样都有对得上的就开' },
  board: { name: '应战台', desc: '谁在等都看得见，点一下就和他下' },
} as const;
export type MatchStyle = keyof typeof MATCH_STYLES;

export type MatchSpeed = 'fast' | 'slow';
export const MATCH_SPEED_NAMES: Record<MatchSpeed, string> = { fast: '快棋', slow: '慢棋' };
export type MatchSize = 1 | 2;

export interface MatchClock {
  minutes: number;
  moveSeconds: number;
}

export interface MatchConfig {
  enabled: boolean;
  style: MatchStyle;
  /** 能匹配的规则（规则的 key），按这个顺序优先；停用的规则自动跳过 */
  rules: string[];
  /** 每方多少时间；只有「自己挑」能选慢棋，其余都是快棋 */
  clock: Record<MatchSpeed, MatchClock>;
  /** 没人时配不配拟人机器人；不配就一直等人 */
  bot: boolean;
  /** 等多少秒还没人就配机器人 */
  botAfterSeconds: number;
  /** 配上以后多少秒内没进房间算没来 */
  joinSeconds: number;
  /** 段位匹配：开始只找分差 start 以内的，每过 everySeconds 秒放宽 step，最多到 max */
  range: { start: number; step: number; everySeconds: number; max: number };
  rating: RatingConfig;
}

/** 分怎么算、怎么换成段位 */
export interface RatingConfig {
  /** 新人的分 */
  start: number;
  /** 新人的分有多拿不准：越大，头几局涨跌越多 */
  spread: number;
  /** 下多了以后最少还有多拿不准：越大，老手每局涨跌越多 */
  minSpread: number;
  /** 和机器人下算不算分，算的话机器人当多少分 */
  botCounts: boolean;
  botScore: number;
  /** 下满几局才显示段位 */
  placement: number;
  /** 段位名，从低到高；第一个从 base 分起，每 step 分升一个 */
  ranks: string[];
  base: number;
  step: number;
}

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  enabled: false,
  style: 'quick',
  rules: ['freestyle', 'renju'],
  clock: { fast: { minutes: 5, moveSeconds: 30 }, slow: { minutes: 15, moveSeconds: 60 } },
  bot: true,
  botAfterSeconds: 30,
  joinSeconds: 20,
  range: { start: 100, step: 50, everySeconds: 5, max: 500 },
  rating: {
    start: 1200,
    spread: 350,
    minSpread: 45,
    botCounts: false,
    botScore: 1200,
    placement: 5,
    ranks: [...Array.from({ length: 10 }, (_, i) => `${10 - i}级`), ...Array.from('一二三四五六七八九', (n) => `${n}段`)],
    base: 900,
    step: 75,
  },
};

/** 每一项能填的范围，后台表单和校验共用 */
export const MATCH_LIMITS = {
  minutes: [1, 60],
  moveSeconds: [5, 300],
  botAfterSeconds: [1, 600],
  joinSeconds: [10, 60],
  start: [10, 1000],
  step: [0, 500],
  everySeconds: [1, 60],
  max: [10, 3000],
  score: [0, 5000],
  spread: [10, 1000],
  placement: [0, 50],
  rankStep: [1, 1000],
} as const;

/** 读入后台存的匹配设置：缺的、不合法的用默认 */
export function normalizeMatch(raw: unknown): MatchConfig {
  const d = DEFAULT_MATCH_CONFIG;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<MatchConfig>;
  const int = (v: unknown, k: keyof typeof MATCH_LIMITS, or: number) => (typeof v === 'number' && Number.isInteger(v) && v >= MATCH_LIMITS[k][0] && v <= MATCH_LIMITS[k][1] ? v : or);
  const clock = (s: MatchSpeed): MatchClock => ({ minutes: int(r.clock?.[s]?.minutes, 'minutes', d.clock[s].minutes), moveSeconds: int(r.clock?.[s]?.moveSeconds, 'moveSeconds', d.clock[s].moveSeconds) });
  const start = int(r.range?.start, 'start', d.range.start);
  const g = r.rating;
  const spread = int(g?.spread, 'spread', d.rating.spread);
  const ranks = Array.isArray(g?.ranks) ? g.ranks.flatMap((n) => (typeof n === 'string' && n.trim() ? [n.trim().slice(0, 8)] : [])).slice(0, 60) : [];
  return {
    enabled: r.enabled === true,
    style: typeof r.style === 'string' && Object.hasOwn(MATCH_STYLES, r.style) ? r.style : d.style,
    rules: Array.isArray(r.rules) ? [...new Set(r.rules.filter((k) => typeof k === 'string'))] : d.rules,
    clock: { fast: clock('fast'), slow: clock('slow') },
    bot: typeof r.bot === 'boolean' ? r.bot : d.bot,
    botAfterSeconds: int(r.botAfterSeconds, 'botAfterSeconds', d.botAfterSeconds),
    joinSeconds: int(r.joinSeconds, 'joinSeconds', d.joinSeconds),
    range: { start, step: int(r.range?.step, 'step', d.range.step), everySeconds: int(r.range?.everySeconds, 'everySeconds', d.range.everySeconds), max: Math.max(start, int(r.range?.max, 'max', d.range.max)) },
    rating: {
      start: int(g?.start, 'score', d.rating.start),
      spread,
      minSpread: Math.min(spread, int(g?.minSpread, 'spread', d.rating.minSpread)),
      botCounts: g?.botCounts === true,
      botScore: int(g?.botScore, 'score', d.rating.botScore),
      placement: int(g?.placement, 'placement', d.rating.placement),
      ranks: ranks.length ? ranks : d.rating.ranks,
      base: int(g?.base, 'score', d.rating.base),
      step: int(g?.step, 'rankStep', d.rating.step),
    },
  };
}

/** 能匹配的规则：后台勾了、规则启用着、拟人机器人会下 */
export function matchRules<R extends { key: string; rule: Parameters<typeof getRule>[0]; enabled: boolean }>(cfg: MatchConfig, rules: readonly R[]): R[] {
  return cfg.rules.flatMap((k) => rules.filter((r) => r.key === k && r.enabled && getRule(r.rule).strongEngine));
}

/** 能接受什么：每样至少一个 */
export interface MatchWant {
  rules: string[];
  speeds: MatchSpeed[];
  sizes: MatchSize[];
}

// ---------- 段位 ----------

/** 段位分：score 分数，rd 有多拿不准，vol 发挥稳不稳（只有 1 对 1 的 Glicko-2 用） */
export interface Rating {
  score: number;
  rd: number;
  vol: number;
  games: number;
}
export const newRating = (c: RatingConfig): Rating => ({ score: c.start, rd: c.spread, vol: 0.06, games: 0 });

/** 分按规则和人数分开记：1 对 1 是规则的 key，2 对 2 是「key:2」 */
export const ratingMode = (rule: string, size: MatchSize): string => (size === 1 ? rule : `${rule}:${size}`);

/** 分数是哪个段位，离下一个段位走了多少（0–1） */
export function rankOf(score: number, c: RatingConfig): { name: string; progress: number } {
  const at = (score - c.base) / c.step;
  const i = Math.max(0, Math.min(c.ranks.length - 1, Math.floor(at)));
  return { name: c.ranks[i]!, progress: Math.max(0, Math.min(1, at - i)) };
}

/** 显示的段位：没下满定级局数是「定级 2/5」 */
export function rankLabel(r: Pick<Rating, 'score' | 'games'>, c: RatingConfig): string {
  return r.games < c.placement ? `定级 ${r.games}/${c.placement}` : rankOf(r.score, c).name;
}

/** 等了这么久，能接受的分差 */
export function matchRange(cfg: MatchConfig, waitedMs: number): number {
  const { start, step, everySeconds, max } = cfg.range;
  return Math.min(max, start + step * Math.floor(waitedMs / 1000 / everySeconds));
}

// ---------- 接口 ----------

export interface MatchPerson {
  userId: string;
  nickname: string;
  avatar?: string;
  /** 段位匹配才有 */
  rank?: string;
}

/** 应战台上的一行 */
export interface MatchOffer extends MatchPerson {
  rule: string;
  waitedMs: number;
}

/** POST /api/rooms/match：排队，之后每秒发一次当作还在等 */
export type MatchReply =
  | { state: 'waiting'; waitedMs: number; /** 和我一起在等的人数（不算自己） */ others: number; /** 段位匹配现在找的段位范围 */ range?: [string, string] }
  | { state: 'found'; roomId: string };

/** GET /api/rooms/match：对战页要显示的 */
export interface MatchInfo {
  waiting: number;
  /** 我的分，键见 ratingMode（段位匹配才有） */
  ratings: Record<string, Pick<Rating, 'score' | 'games'>>;
  offers: MatchOffer[];
  /** 我没下完的匹配局 */
  roomId: string | null;
}

/** 房间快照里的匹配信息；gather 等人到齐，play 在下，over 下完了，absent 有人没来 */
export interface RoomMatchView {
  stage: 'gather' | 'play' | 'over' | 'absent';
  /** 每个人的段位（段位匹配才有） */
  ranks: Record<string, string>;
  /** 等人到齐的截止时刻 */
  until: number;
  /** 下完后每人的段位变化（段位匹配才有） */
  changes?: Record<string, RankMove>;
}

/** 从哪个段位到哪个；还在定级时没有 delta */
export interface RankMove {
  from: string;
  to: string;
  delta?: number;
}
