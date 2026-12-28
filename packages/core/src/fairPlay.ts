import type { TeamId } from './config.ts';
import type { GameResult } from './game.ts';

/** 防刷：输入一局的情况，输出每个人这局算不算分、算多少。纯计算，不查库；怎么加分减分由各种排位自己定 */

export interface FairConfig {
  /** 关着只记录，不影响算分 */
  apply: boolean;
  /** 同样两个人在这么多小时里又碰上 */
  repeatHours: number;
  /** 第 1、2、3… 局各算百分之几，后面的都按最后一个 */
  repeatPercents: number[];
  /** 没下满这么多手就认输、超时、掉线，算提前退 */
  earlyMoves: number;
  /** 前几局是定级期 */
  placementGames: number;
  /** 对手还在定级期时，已经定级的人算百分之几 */
  placingFoePercent: number;
  /** 标记同一个网络、同一种浏览器上的两个账号 */
  sameDevice: boolean;
  /** 记录留多少天 */
  keepDays: number;
}

export const DEFAULT_FAIR_CONFIG: FairConfig = {
  apply: false,
  repeatHours: 24,
  repeatPercents: [100, 100, 60, 30, 0],
  earlyMoves: 10,
  placementGames: 5,
  placingFoePercent: 50,
  sameDevice: true,
  keepDays: 90,
};

/** keepDays 至少 30 天：后台看最近 30 天，数重复对局最多也往前看 30 天 */
export const FAIR_LIMITS = { keepDays: [30, 3650], repeatHours: [1, 720], percent: [0, 100], earlyMoves: [0, 60], placementGames: [0, 50] } as const;

/** 读入后台存的设置：缺的、不合法的用默认 */
export function normalizeFair(raw: unknown): FairConfig {
  const d = DEFAULT_FAIR_CONFIG;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<FairConfig>;
  const ok = (v: unknown, k: keyof typeof FAIR_LIMITS): v is number => typeof v === 'number' && Number.isInteger(v) && v >= FAIR_LIMITS[k][0] && v <= FAIR_LIMITS[k][1];
  const percents = Array.isArray(r.repeatPercents) ? r.repeatPercents.filter((v) => ok(v, 'percent')).slice(0, 10) : [];
  return {
    apply: r.apply === true,
    repeatHours: ok(r.repeatHours, 'repeatHours') ? r.repeatHours : d.repeatHours,
    repeatPercents: percents.length ? percents : d.repeatPercents,
    earlyMoves: ok(r.earlyMoves, 'earlyMoves') ? r.earlyMoves : d.earlyMoves,
    placementGames: ok(r.placementGames, 'placementGames') ? r.placementGames : d.placementGames,
    placingFoePercent: ok(r.placingFoePercent, 'percent') ? r.placingFoePercent : d.placingFoePercent,
    sameDevice: typeof r.sameDevice === 'boolean' ? r.sameDevice : d.sameDevice,
    keepDays: ok(r.keepDays, 'keepDays') ? r.keepDays : d.keepDays,
  };
}

export interface FairPlayer {
  id: string;
  /** 机器人，分身也算 */
  bot?: boolean;
  /** 这局之前算过几局分 */
  games: number;
  /** 绑的邮箱 */
  email?: string | null;
  /** 最近用过的设备，两边有一样的就算同设备 */
  devices?: readonly string[];
}

export interface FairGame {
  teams: readonly [readonly FairPlayer[], readonly FairPlayer[]];
  result: GameResult;
  /** 一共下了几手 */
  moves: number;
  /** 结束的时刻 */
  at: number;
  /** 以前没有机器人的排位局，谁对谁；太早的会自己跳过 */
  past: readonly { at: number; teams: readonly [readonly string[], readonly string[]] }[];
}

/** bot 有机器人；repeat 又碰上同一个人；placing 对手在定级期 */
export type FairWhy = 'bot' | 'repeat' | 'placing';

export interface FairShare {
  /** 0 不算，1 照常算 */
  weight: number;
  why: FairWhy[];
  /** 自己在定级期 */
  placing: boolean;
}

/** 两个对手像是同一个人；只标出来给人看，不影响 weight */
export interface FairMark {
  a: string;
  b: string;
  why: 'email' | 'device';
}

export interface FairVerdict {
  /** 这局有没有人能算分 */
  counts: boolean;
  /** 每个人的，键是编号 */
  shares: Record<string, FairShare>;
  /** 没下几手就退的那队；输赢照算 */
  early: TeamId | null;
  marks: FairMark[];
}

/** 收信到同一个信箱的邮箱变成一样的：去掉 + 后面的，Gmail 再去掉点 */
export function mailbox(email: string): string {
  const [name = '', host = ''] = email.trim().toLowerCase().split('@');
  const gmail = host === 'gmail.com' || host === 'googlemail.com';
  const base = name.split('+')[0]!;
  return `${gmail ? base.replaceAll('.', '') : base}@${gmail ? 'gmail.com' : host}`;
}

export function judgeFair({ teams, result, moves, at, past }: FairGame, c: FairConfig): FairVerdict {
  const bot = teams.flat().some((p) => p.bot);
  const quit = result.kind === 'win' && (result.reason === 'resign' || result.reason === 'timeout' || result.reason === 'away');
  const early: TeamId | null = quit && moves < c.earlyMoves ? (result.winner === 0 ? 1 : 0) : null;
  const recent = past.filter((g) => g.at <= at && at - g.at < c.repeatHours * 3_600_000);
  const met = (a: string, b: string) => recent.filter(({ teams: [x, y] }) => (x.includes(a) && y.includes(b)) || (x.includes(b) && y.includes(a))).length;
  const placing = (p: FairPlayer) => p.games < c.placementGames;

  const share = (p: FairPlayer, team: TeamId): FairShare => {
    const mine = { placing: placing(p) };
    if (bot) return { weight: 0, why: ['bot'], ...mine };
    // 提前退的那队足额算输
    if (early === team) return { weight: 1, why: [], ...mine };
    const foes = teams[team === 0 ? 1 : 0];
    const nth = Math.max(0, ...foes.map((f) => met(p.id, f.id)));
    const repeat = c.repeatPercents[Math.min(nth, c.repeatPercents.length - 1)]!;
    const foe = !mine.placing && foes.some(placing) ? c.placingFoePercent : 100;
    return { weight: (repeat * foe) / 10_000, why: [...(repeat < 100 ? ['repeat' as const] : []), ...(foe < 100 ? ['placing' as const] : [])], ...mine };
  };
  const shares = Object.fromEntries(([0, 1] as const).flatMap((t) => teams[t].map((p) => [p.id, share(p, t)])));

  const marks = teams[0].flatMap((a) =>
    teams[1].flatMap((b): FairMark[] => [
      ...(a.email && b.email && mailbox(a.email) === mailbox(b.email) ? [{ a: a.id, b: b.id, why: 'email' as const }] : []),
      ...(c.sameDevice && a.devices?.some((d) => b.devices?.includes(d)) ? [{ a: a.id, b: b.id, why: 'device' as const }] : []),
    ]),
  );
  return { counts: Object.values(shares).some((s) => s.weight > 0), shares, early, marks };
}

/** 算分时用的权重：只记录时都照常算 */
export const fairWeight = (v: FairVerdict, id: string, c: FairConfig): number => (c.apply ? (v.shares[id]?.weight ?? 0) : 1);

/** 结算卡上告诉玩家这局打了折；why 不写就是不说原因 */
export interface FairNote {
  /** 算百分之几，0 是不算 */
  percent: number;
  why?: 'repeat' | 'placing';
}

/** 要告诉这个人的；照常算、只记录时没有。有机器人的局不说原因：分身对玩家不标是机器人 */
export function fairNote(v: FairVerdict, id: string, c: FairConfig): FairNote | null {
  const weight = fairWeight(v, id, c);
  if (weight >= 1) return null;
  const why = v.shares[id]?.why.find((w) => w !== 'bot');
  return { percent: Math.round(weight * 100), ...(why ? { why } : {}) };
}

/** 结算卡上的一句话；星不能拆，打折只是连胜不多加 */
export const fairText = ({ percent, why }: FairNote): string =>
  `${why === 'repeat' ? '和同一个人下多了，' : why === 'placing' ? '对手刚玩排位，' : ''}${percent ? '连胜不多加' : '这局不算星'}`;

/** GET /api/manage/fair：后台看最近的情况 */
export interface FairReport {
  /** 一共几局、有机器人的、有人打折的、提前退的 */
  games: number;
  bot: number;
  cut: number;
  early: number;
  pairs: FairPair[];
}

/** 要留意的一对人 */
export interface FairPair {
  a: string;
  b: string;
  names: [string, string];
  games: number;
  wins: [number, number];
  /** 各自提前退了几局 */
  early: [number, number];
  /** 打折的局数 */
  cut: number;
  marks: FairMark['why'][];
  last: number;
}
