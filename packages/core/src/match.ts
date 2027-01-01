import type { FairNote } from './fairPlay.ts';
import { getRule } from './rules/index.ts';

/** 匹配：两种玩法、后台配置、排队的样子、段位名、分身，前后端共用。配对在 apps/server/src/match/ */

/** casual 匹配：先来先配，不算分；rank 排位：找水平相近的，算段位分 */
export const MATCH_MODES = { casual: '匹配', rank: '排位' } as const;
export type MatchMode = keyof typeof MATCH_MODES;
export type MatchSize = 1 | 2;

export interface MatchClock {
  minutes: number;
  moveSeconds: number;
}

export interface MatchConfig {
  enabled: boolean;
  /** 能匹配的规则（规则的 key），按这个顺序优先；停用的规则自动跳过 */
  rules: string[];
  /** 每方多少时间 */
  clock: MatchClock;
  /** 没人时让不让分身上场；不让就一直等人 */
  bot: boolean;
  /** 等多少秒还没人就让分身上场，每次前后浮动四成 */
  botAfterSeconds: number;
  /** 匹配局每队能悔几次；排位不能悔 */
  undoLimit: number;
  /** 配上以后多少秒内没进房间算没来 */
  joinSeconds: number;
  /** 排位：开始只找分差 start 以内的，每过 everySeconds 秒放宽 step，最多到 max */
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
  /** 下满几局才显示段位 */
  placement: number;
  /** 段位名，从低到高；第一个从 base 分起，每 step 分升一个 */
  ranks: string[];
  base: number;
  step: number;
}

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  enabled: false,
  rules: ['freestyle', 'renju'],
  clock: { minutes: 5, moveSeconds: 30 },
  bot: true,
  botAfterSeconds: 30,
  undoLimit: 2,
  joinSeconds: 20,
  range: { start: 100, step: 50, everySeconds: 5, max: 500 },
  rating: {
    start: 1200,
    spread: 350,
    minSpread: 45,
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
  undoLimit: [0, 10],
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
  const start = int(r.range?.start, 'start', d.range.start);
  const g = r.rating;
  const spread = int(g?.spread, 'spread', d.rating.spread);
  const ranks = Array.isArray(g?.ranks) ? g.ranks.flatMap((n) => (typeof n === 'string' && n.trim() ? [n.trim().slice(0, 8)] : [])).slice(0, 60) : [];
  return {
    enabled: r.enabled === true,
    rules: Array.isArray(r.rules) ? [...new Set(r.rules.filter((k) => typeof k === 'string'))] : d.rules,
    clock: { minutes: int(r.clock?.minutes, 'minutes', d.clock.minutes), moveSeconds: int(r.clock?.moveSeconds, 'moveSeconds', d.clock.moveSeconds) },
    bot: typeof r.bot === 'boolean' ? r.bot : d.bot,
    botAfterSeconds: int(r.botAfterSeconds, 'botAfterSeconds', d.botAfterSeconds),
    undoLimit: int(r.undoLimit, 'undoLimit', d.undoLimit),
    joinSeconds: int(r.joinSeconds, 'joinSeconds', d.joinSeconds),
    range: { start, step: int(r.range?.step, 'step', d.range.step), everySeconds: int(r.range?.everySeconds, 'everySeconds', d.range.everySeconds), max: Math.max(start, int(r.range?.max, 'max', d.range.max)) },
    rating: {
      start: int(g?.start, 'score', d.rating.start),
      spread,
      minSpread: Math.min(spread, int(g?.minSpread, 'spread', d.rating.minSpread)),
      placement: int(g?.placement, 'placement', d.rating.placement),
      ranks: ranks.length ? ranks : d.rating.ranks,
      base: int(g?.base, 'score', d.rating.base),
      step: int(g?.step, 'rankStep', d.rating.step),
    },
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

/** 分身怎么下：level 1–9 强弱，peak 下多了最高能长到几级；tricky 0–3 多爱走骗招；pace 平均想几秒；attack、four、openings 是风格 */
export interface PersonaStyle {
  level: number;
  peak: number;
  tricky: number;
  pace: number;
  /** 进攻性 -2–2：负数少冲四活三、慢慢下，正数爱冲四活三 */
  attack: number;
  /** 冲四习惯 0–3：0 只在有用时冲四，越大越爱白冲四 */
  four: number;
  /** 爱下的开局：标准开局名（STANDARD_OPENING_LABELS 的 name），最多 PERSONA_OPENINGS_MAX 个 */
  openings: string[];
  /** 好不好说话 0–3：越大越肯同意悔棋，自己下错了也越爱请求悔棋 */
  soft: number;
  /** 爱不爱认输 0–3：0 从不认输，越大输定了越早认 */
  quit: number;
}

/** 分身什么时候在：北京时间 from 点到 to 点（from 大于 to 是跨夜，相同或 0–24 是全天），daily 每天最多几盘（0 不限），cap 段位分最高到多少（0 不限） */
export interface PersonaLife {
  from: number;
  to: number;
  daily: number;
  cap: number;
}

/** 分身下满这么多盘长一级 */
export const PERSONA_GROW_GAMES = 30;

/** 下了 games 盘以后的强弱，带小数，最高到 peak */
export const personaLevel = ({ level, peak }: Pick<PersonaStyle, 'level' | 'peak'>, games: number): number => Math.max(level, Math.min(peak, level + games / PERSONA_GROW_GAMES));

const DAY_MS = 86_400_000;
const BEIJING_MS = 8 * 3_600_000;
/** 北京时间这一天零点的时刻 */
export const beijingMidnight = (now: number): number => Math.floor((now + BEIJING_MS) / DAY_MS) * DAY_MS - BEIJING_MS;

/** 这会儿在不在出没时间里；每人每天上下线前后错开不到 20 分钟 */
export function personaAround({ id, from, to }: Pick<Persona, 'id' | 'from' | 'to'>, now: number): boolean {
  if (from === to || (from === 0 && to === 24)) return true;
  let h = 0;
  for (const ch of `${id}${beijingMidnight(now)}`) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  const hour = ((now - beijingMidnight(now)) / 3_600_000 + ((h >>> 0) % 40) / 60 - 1 / 3 + 24) % 24;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** 分身：我们自己养的棋手，和普通账号一样有名字、头像、战绩、段位分 */
export interface Persona extends PersonaStyle, PersonaLife {
  id: string;
  nickname: string;
  avatar: string;
  /** 上不上场 */
  on: boolean;
}
export const PERSONA_LIMITS = { level: [1, 9], peak: [1, 9], tricky: [0, 3], pace: [1, 20], attack: [-2, 2], four: [0, 3], soft: [0, 3], quit: [0, 3], from: [0, 23], to: [0, 24], daily: [0, 200], cap: [0, 5000] } as const;
export const PERSONA_OPENINGS_MAX = 3;

// ---------- 段位 ----------

/** 段位分：score 分数，rd 有多拿不准，vol 发挥稳不稳（只有 1 对 1 的 Glicko-2 用） */
export interface Rating {
  score: number;
  rd: number;
  vol: number;
  games: number;
}
export const newRating = (c: RatingConfig): Rating => ({ score: c.start, rd: c.spread, vol: 0.06, games: 0 });

/** 1 对 1 和 2 对 2 的分分开记，这是记分的键 */
export const ratingMode = (size: MatchSize): string => String(size);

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
  /** 我的分，键见 ratingMode */
  ratings: Record<string, Pick<Rating, 'score' | 'games'>>;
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
  /** 下完后每人的段位变化（排位才有） */
  changes?: Record<string, RankMove>;
  /** 防刷生效、这局打了折或不算分的人 */
  fair?: Record<string, FairNote>;
}

/** 从哪个段位到哪个；还在定级时没有 delta */
export interface RankMove {
  from: string;
  to: string;
  delta?: number;
}

/** GET /api/rooms/match/player?id=：点头像看到的战绩 */
export interface PlayerCard {
  total: number;
  wins: number;
  losses: number;
  draws: number;
  /** 键见 ratingMode */
  ratings: Record<string, Pick<Rating, 'score' | 'games'>>;
}
