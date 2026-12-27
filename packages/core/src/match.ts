import { getRule } from './rules/index.ts';

/** 匹配：四种做法、后台配置、排队的样子、段位名，前后端共用。配对在 apps/server/src/match/ */

/**
 * 找对手的做法，后台选一种：
 * quick 一键，先来先配；rank 按段位找，等得越久找得越宽；pick 自己勾能接受的规则、快慢、人数；board 挂出来等人应战。
 */
export const MATCH_STYLES = {
  quick: { name: '一键开局', desc: '点一下就排队，先来先配，不分水平' },
  rank: { name: '段位匹配', desc: '找水平相近的人，等得越久找得越宽，赢了升段位' },
  pick: { name: '自己挑', desc: '勾上能接受的规则、快慢、人数，有一样对得上就开' },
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
  /** 等多少秒还没人就和拟人机器人下；0 是一直等人 */
  botAfterSeconds: number;
  /** 配上以后多少秒内没进房间算没来 */
  joinSeconds: number;
  /** 段位匹配：开始只找分差 start 以内的，每过 everySeconds 秒放宽 step，最多到 max */
  range: { start: number; step: number; everySeconds: number; max: number };
}

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  enabled: false,
  style: 'quick',
  rules: ['freestyle', 'renju'],
  clock: { fast: { minutes: 5, moveSeconds: 30 }, slow: { minutes: 15, moveSeconds: 60 } },
  botAfterSeconds: 30,
  joinSeconds: 20,
  range: { start: 100, step: 50, everySeconds: 5, max: 500 },
};

/** 每一项能填的范围，后台表单和校验共用 */
export const MATCH_LIMITS = {
  minutes: [1, 60],
  moveSeconds: [5, 300],
  botAfterSeconds: [0, 600],
  joinSeconds: [10, 60],
  start: [10, 1000],
  step: [0, 500],
  everySeconds: [1, 60],
  max: [10, 3000],
} as const;

/** 读入后台存的匹配设置：缺的、不合法的用默认 */
export function normalizeMatch(raw: unknown): MatchConfig {
  const d = DEFAULT_MATCH_CONFIG;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<MatchConfig>;
  const int = (v: unknown, k: keyof typeof MATCH_LIMITS, or: number) => (typeof v === 'number' && Number.isInteger(v) && v >= MATCH_LIMITS[k][0] && v <= MATCH_LIMITS[k][1] ? v : or);
  const clock = (s: MatchSpeed): MatchClock => ({ minutes: int(r.clock?.[s]?.minutes, 'minutes', d.clock[s].minutes), moveSeconds: int(r.clock?.[s]?.moveSeconds, 'moveSeconds', d.clock[s].moveSeconds) });
  const start = int(r.range?.start, 'start', d.range.start);
  return {
    enabled: r.enabled === true,
    style: typeof r.style === 'string' && Object.hasOwn(MATCH_STYLES, r.style) ? r.style : d.style,
    rules: Array.isArray(r.rules) ? [...new Set(r.rules.filter((k) => typeof k === 'string'))] : d.rules,
    clock: { fast: clock('fast'), slow: clock('slow') },
    botAfterSeconds: int(r.botAfterSeconds, 'botAfterSeconds', d.botAfterSeconds),
    joinSeconds: int(r.joinSeconds, 'joinSeconds', d.joinSeconds),
    range: { start, step: int(r.range?.step, 'step', d.range.step), everySeconds: int(r.range?.everySeconds, 'everySeconds', d.range.everySeconds), max: Math.max(start, int(r.range?.max, 'max', d.range.max)) },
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

/** 段位分，算法是 Glicko-2：score 分数，rd 有多拿不准，vol 发挥稳不稳 */
export interface Rating {
  score: number;
  rd: number;
  vol: number;
  games: number;
}
export const NEW_RATING: Rating = { score: 1200, rd: 350, vol: 0.06, games: 0 };
/** 下满几局才显示段位 */
export const PLACEMENT_GAMES = 5;

const RANKS = [...Array.from({ length: 10 }, (_, i) => `${10 - i}级`), ...Array.from({ length: 9 }, (_, i) => `${'一二三四五六七八九'[i]}段`)];
const RANK_BASE = 900;
const RANK_STEP = 75;

/** 分数是哪个段位，离下一个段位走了多少（0–1） */
export function rankOf(score: number): { name: string; progress: number } {
  const at = (score - RANK_BASE) / RANK_STEP;
  const i = Math.max(0, Math.min(RANKS.length - 1, Math.floor(at)));
  return { name: RANKS[i]!, progress: Math.max(0, Math.min(1, at - i)) };
}

/** 显示的段位：没下满定级局数是「定级 2/5」 */
export function rankLabel(r: Pick<Rating, 'score' | 'games'>): string {
  return r.games < PLACEMENT_GAMES ? `定级 ${r.games}/${PLACEMENT_GAMES}` : rankOf(r.score).name;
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
  /** 我在各规则下的分（段位匹配） */
  ratings: Record<string, Pick<Rating, 'score' | 'games'>>;
  offers: MatchOffer[];
  /** 我没下完的匹配局 */
  roomId: string | null;
}

/** 房间快照里的匹配信息；gather 等人到齐，play 在下，over 下完了，absent 有人没来 */
export interface RoomMatchView {
  stage: 'gather' | 'play' | 'over' | 'absent';
  /** 算段位分 */
  rated: boolean;
  /** 每个人的段位（段位匹配才有） */
  ranks: Record<string, string>;
  /** 等人到齐的截止时刻 */
  until: number;
  /** 下完后每人的分数变化 */
  changes?: Record<string, { before: Pick<Rating, 'score' | 'games'>; after: Pick<Rating, 'score' | 'games'> }>;
}
