import type { FairWhy } from './fairPlay.ts';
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
  /** 开不开排位；关着时只有匹配，也不显示段位 */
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
  /** 排位：开始只找分差 start 以内的，每过 everySeconds 秒放宽 step，最多到 max */
  range: { start: number; step: number; everySeconds: number; max: number };
  rating: RatingConfig;
}

/** 分怎么算、怎么换成段位 */
export interface RatingConfig {
  /** 新人的分 */
  start: number;
  /** 一局最多涨跌多少分：定级时用 kNew，之后用 k；和同分的人下，输赢各是一半 */
  kNew: number;
  k: number;
  /** 前几局是定级，下满才显示段位 */
  placement: number;
  /** 段位名，从低到高；第一个从 base 分起，每 step 分升一个 */
  ranks: string[];
  /** 每个段位的雅称，和 ranks 一一对应，显示成「六级 · 眠三」；空的只显示段位名 */
  titles: string[];
  base: number;
  step: number;
}

/** 段位雅称的一套占位，从十级到九段；正式的几套在后台「房间 → 匹配」里换 */
export const RANK_TITLES_DRAFT = ['落子', '星位', '连珠', '活二', '眠三', '活三', '冲四', '活四', '四三', '天元', '花月', '浦月', '云月', '雨月', '金星', '恒星', '名月', '彗星', '五连'];

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  enabled: false,
  rank: false,
  rules: ['freestyle', 'renju'],
  clock: { minutes: 5, moveSeconds: 30 },
  bot: true,
  botAfterSeconds: 30,
  joinSeconds: 20,
  range: { start: 100, step: 50, everySeconds: 5, max: 500 },
  rating: {
    start: 1200,
    kNew: 80,
    k: 32,
    placement: 5,
    ranks: [...Array.from('十九八七六五四三二一', (n) => `${n}级`), ...Array.from('初二三四五六七八九', (n) => `${n}段`)],
    titles: RANK_TITLES_DRAFT,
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
  k: [1, 400],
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
  const ranks = Array.isArray(g?.ranks) ? g.ranks.flatMap((n) => (typeof n === 'string' && n.trim() ? [n.trim().slice(0, 8)] : [])).slice(0, 60) : [];
  const titles = Array.isArray(g?.titles) ? g.titles.slice(0, 60).map((n) => (typeof n === 'string' ? n.trim().slice(0, 8) : '')) : null;
  return {
    enabled: r.enabled === true,
    rank: r.rank === true,
    rules: Array.isArray(r.rules) ? [...new Set(r.rules.filter((k) => typeof k === 'string'))] : d.rules,
    clock: { minutes: int(r.clock?.minutes, 'minutes', d.clock.minutes), moveSeconds: int(r.clock?.moveSeconds, 'moveSeconds', d.clock.moveSeconds) },
    bot: typeof r.bot === 'boolean' ? r.bot : d.bot,
    botAfterSeconds: int(r.botAfterSeconds, 'botAfterSeconds', d.botAfterSeconds),
    joinSeconds: int(r.joinSeconds, 'joinSeconds', d.joinSeconds),
    range: { start, step: int(r.range?.step, 'step', d.range.step), everySeconds: int(r.range?.everySeconds, 'everySeconds', d.range.everySeconds), max: Math.max(start, int(r.range?.max, 'max', d.range.max)) },
    rating: {
      start: int(g?.start, 'score', d.rating.start),
      kNew: int(g?.kNew, 'k', d.rating.kNew),
      k: int(g?.k, 'k', d.rating.k),
      placement: int(g?.placement, 'placement', d.rating.placement),
      ranks: ranks.length ? ranks : d.rating.ranks,
      titles: titles ?? d.rating.titles,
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

/** 分身怎么下：level 1–9 强弱；tricky 0–3 多爱走骗招；pace 平均想几秒 */
export interface PersonaStyle {
  level: number;
  tricky: number;
  pace: number;
}
/** 分身：我们自己养的棋手，和普通账号一样有名字、头像、战绩、段位分 */
export interface Persona extends PersonaStyle {
  id: string;
  nickname: string;
  avatar: string;
  /** 上不上场 */
  on: boolean;
}
export const PERSONA_LIMITS = { level: [1, 9], tricky: [0, 3], pace: [1, 20] } as const;

// ---------- 段位 ----------

/** 段位分：score 分数，games 排位下过几局 */
export interface Rating {
  score: number;
  games: number;
}
export const newRating = (c: RatingConfig): Rating => ({ score: c.start, games: 0 });

/** 分身的分：由强弱定死，5 级和新人一样，每差一级差一个段位；只用来挑对手和显示，不涨不跌 */
export const personaRating = (level: number, c: RatingConfig): Rating => ({ score: Math.max(0, c.start + (level - 5) * c.step), games: c.placement });

/** Elo：我方 mine 分对 theirs 分，预计能得多少（0–1）；差 400 分约 0.91 */
export const eloExpect = (mine: number, theirs: number): number => 1 / (1 + 10 ** ((theirs - mine) / 400));

/**
 * 下完一局每个人的新分，和传进来的两队一一对应；score 是第一队的得分：赢 1、和 0.5、输 0。
 * 两队按平均分比，同队的人一起涨跌；分都是整数，最低 0。
 */
export function rateGame(teams: [Rating[], Rating[]], score: 0 | 0.5 | 1, c: RatingConfig): [Rating[], Rating[]] {
  const [a, b] = teams.map((t) => t.reduce((sum, r) => sum + r.score, 0) / t.length) as [number, number];
  const win = score - eloExpect(a, b);
  const next = (r: Rating, by: number): Rating => ({ score: Math.max(0, Math.round(r.score) + Math.round((r.games < c.placement ? c.kNew : c.k) * by)), games: r.games + 1 });
  return [teams[0].map((r) => next(r, win)), teams[1].map((r) => next(r, -win))];
}

/** 1 对 1 和 2 对 2 的分分开记，这是记分的键 */
export const ratingMode = (size: MatchSize): string => String(size);

/** 第 i 个段位显示的名字：段位名加雅称 */
export const rankName = (i: number, c: RatingConfig): string => (c.titles[i] ? `${c.ranks[i]} · ${c.titles[i]}` : c.ranks[i]!);

/** 分数是哪个段位（带雅称），离下一个段位走了多少（0–1） */
export function rankOf(score: number, c: RatingConfig): { name: string; progress: number } {
  const at = (score - c.base) / c.step;
  const i = Math.max(0, Math.min(c.ranks.length - 1, Math.floor(at)));
  return { name: rankName(i, c), progress: Math.max(0, Math.min(1, at - i)) };
}

/** 显示的段位：没下满定级局数是「定级 2/5」 */
export function rankLabel(r: Rating, c: RatingConfig): string {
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
  ratings: Record<string, Rating>;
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
  /** 排位里人没凑齐、有分身补位的局：不算分 */
  unrated?: boolean;
}

/** 从哪个段位到哪个，现在多少分，这局涨跌多少 */
export interface RankMove {
  from: string;
  to: string;
  score: number;
  delta: number;
  /** 防刷少算了，为什么 */
  cut?: FairWhy;
}

/** 防刷少算了的，结算卡上写为什么 */
export const CUT_WHY: Record<FairWhy, string> = { bot: '有机器人', repeat: '总碰到同一个人', placing: '对手刚开始排位' };
export const cutText = (why: FairWhy, delta: number): string => `${CUT_WHY[why]}，${delta ? '少算分' : '这局不算分'}`;

/** GET /api/rooms/match/player?id=：点头像看到的战绩 */
export interface PlayerCard {
  total: number;
  wins: number;
  losses: number;
  draws: number;
  /** 键见 ratingMode */
  ratings: Record<string, Rating>;
}
