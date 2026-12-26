import type { Point } from '../board.ts';
import type { GameAction } from '../game.ts';
import { DEFAULT_DUO_SCHEMES, DUO_BAN_WHO, MAX_BAN_ROUNDS, type DuoBanWho, type DuoScheme } from './ban.ts';
import { addDuoRound, DUO_HEARTS, NEW_DUO_SCORE, type DuoScore } from './score.ts';
import { fixDuoTexts, type DuoTexts } from './texts.ts';

export * from './ban.ts';
export * from './score.ts';
export * from './texts.ts';

/**
 * 搅局：两人合下一方，一个人选好点，另一个人在几个 ? 里找出它；对面放干扰点。找对了落子，点错了不落子、那个位置变禁点（ban.ts）。
 * stir（对战）是 2 人打 2 人，干扰点由对面两个人放；pick3（闯关）是 2 人打一个机器人，干扰点由机器人放。其他规则一样。
 * 这里是类型和从棋谱算成绩；一手的流程在 apps/server/src/duo.ts。规则见 docs/双人成棋/规则设计.md。
 */
export type DuoMode = 'stir' | 'pick3';
export const DUO_MODES: readonly DuoMode[] = ['stir', 'pick3'];
export const DUO_NAMES: Record<DuoMode, string> = { stir: '搅局对战', pick3: '搅局闯关' };
/** 建房「趣味 → 双人成棋」第三层的名字 */
export const DUO_OPTION_NAMES: Record<DuoMode, string> = { stir: '对战（2 对 2）', pick3: '闯关（两人打机器人）' };

export function isDuoMode(v: unknown): v is DuoMode {
  return typeof v === 'string' && (DUO_MODES as readonly string[]).includes(v);
}

/** 一队的第 moves 手（从 0 数）谁选好点、谁猜，返回座位号；每手轮换 */
export const duoSeats = (moves: number): readonly [star: 0 | 1, guess: 0 | 1] => (moves % 2 ? [1, 0] : [0, 1]);

/** 🛡️ 能干什么：ban 消除禁点，fake 去掉一个错的 ?，both 两种都行、每次选一种 */
export type DuoPower = 'ban' | 'fake' | 'both';
export const DUO_POWERS: Record<DuoPower, string> = { ban: '消除禁点', fake: '去掉一个错的 ?', both: '两种都行，用时选' };

/** 猜中也不加 ♥ 的几种情况，都是不用猜就知道的 */
export type DuoNoHeart = 'same' | 'alone' | 'four' | 'three';
export const DUO_NO_HEARTS: Record<DuoNoHeart, string> = { same: '对面也点了同一个点', alone: '只有一个 ? 可选', four: '挡冲四的点', three: '挡活三的点' };

/** 到时间没选好点怎么算：skip 这回合不下棋；ban 对面放的点里随机一个变禁点。都换对方走 */
export type DuoNoStar = 'skip' | 'ban';
export const DUO_NO_STARS: Record<DuoNoStar, string> = { skip: '这回合不下棋', ban: '对面放的点随机一个变禁点' };

/** 后台能改的数 */
export interface DuoConfig {
  /** 开放的模式，按建房卡片的顺序 */
  modes: DuoMode[];
  /** 建房时默认的局时（分） */
  minutes: number;
  /** 建房时默认的步时（秒） */
  moveSeconds: number;
  /** 打机器人时，机器人放几个干扰点 */
  fakes: number;
  /** 几颗 ♥ 换一个 🛡️ */
  hearts: number;
  /** 🛡️ 能干什么 */
  power: DuoPower;
  /** 轮到选点、放干扰点时先遮住棋盘，几秒内不点就当放弃；0 = 不遮 */
  readySeconds: number;
  /** 哪些情况猜中不加 ♥ */
  noHeart: DuoNoHeart[];
  noStar: DuoNoStar;
  /** 禁点的几套方案 */
  schemes: DuoScheme[];
  /** 现在用哪一套（id），新开的对局生效 */
  scheme: string;
  /** 后台改过的提示文案 */
  texts: DuoTexts;
}

export const DEFAULT_DUO_CONFIG: DuoConfig = { modes: [...DUO_MODES], minutes: 30, moveSeconds: 60, fakes: 2, hearts: DUO_HEARTS, power: 'both', readySeconds: 30, noHeart: ['same', 'alone', 'four', 'three'], noStar: 'skip', schemes: DEFAULT_DUO_SCHEMES, scheme: DEFAULT_DUO_SCHEMES[0]!.id, texts: {} };

const MAX_SCHEMES = 20;

function fixSchemes(raw: unknown): DuoScheme[] {
  const seen = new Set<string>();
  const list = (Array.isArray(raw) ? raw : []).flatMap((v): DuoScheme[] => {
    const { id, name, who, rounds } = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    if (typeof id !== 'string' || !id || id.length > 40 || seen.has(id) || typeof who !== 'string' || !Object.hasOwn(DUO_BAN_WHO, who)) return [];
    seen.add(id);
    const n = typeof rounds === 'number' && Number.isFinite(rounds) ? Math.max(0, Math.min(MAX_BAN_ROUNDS, Math.round(rounds))) : 0;
    return [{ id, name: (typeof name === 'string' && name.trim().slice(0, 20)) || '未命名', who: who as DuoBanWho, rounds: n }];
  });
  return list.length ? list.slice(0, MAX_SCHEMES) : structuredClone(DEFAULT_DUO_SCHEMES);
}

/** 现在用的那套禁点方案 */
export const activeDuoScheme = (c: DuoConfig): DuoScheme => c.schemes.find((s) => s.id === c.scheme) ?? c.schemes[0]!;

/** 补齐、收到合理范围；不认识的模式丢掉 */
export function fixDuoConfig(raw: unknown): DuoConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_DUO_CONFIG;
  const int = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : def);
  const schemes = fixSchemes(r.schemes);
  return {
    modes: Array.isArray(r.modes) ? [...new Set(r.modes.filter(isDuoMode))] : [...d.modes],
    minutes: int(r.minutes, 1, 999, d.minutes),
    moveSeconds: int(r.moveSeconds, 5, 999, d.moveSeconds),
    fakes: int(r.fakes, 1, 4, d.fakes),
    hearts: int(r.hearts, 2, 5, d.hearts),
    power: typeof r.power === 'string' && Object.hasOwn(DUO_POWERS, r.power) ? (r.power as DuoPower) : d.power,
    readySeconds: int(r.readySeconds, 0, 120, d.readySeconds),
    noHeart: Array.isArray(r.noHeart) ? d.noHeart.filter((k) => (r.noHeart as unknown[]).includes(k)) : [...d.noHeart],
    noStar: typeof r.noStar === 'string' && Object.hasOwn(DUO_NO_STARS, r.noStar) ? (r.noStar as DuoNoStar) : d.noStar,
    schemes,
    scheme: schemes.some((s) => s.id === r.scheme) ? (r.scheme as string) : schemes[0]!.id,
    texts: fixDuoTexts(r.texts),
  };
}

/** 干扰点；by 是谁放的（机器人放的没有） */
export interface DuoFake extends Point {
  by?: string;
}

/** 一手揭晓后的经过，跟着落子（duoMiss：点错没落子）的记录保存 */
export interface DuoMove {
  team: 0 | 1;
  /** 队友选的好点；为空表示那个人没点 */
  star: Point | null;
  /** 没选好点时是随机变禁点的那个；为空表示这回合没下棋 */
  guess: Point | null;
  fakes: DuoFake[];
  /** 太明显，猜中也不加 ♥ 的原因 */
  plain?: DuoNoHeart;
}

export interface DuoStats {
  teams: [DuoScore, DuoScore];
  /** 每个人放的干扰点骗到对手几次 */
  fooled: Record<string, number>;
}

export const samePoint = (a: Point | null | undefined, b: Point | null | undefined): boolean => !!a && !!b && a.x === b.x && a.y === b.y;

/** 从操作记录算出双方的 ♥、🛡️ 和默契度 */
export function duoStats(actions: readonly GameAction[], need = DUO_HEARTS): DuoStats {
  const teams: [DuoScore, DuoScore] = [NEW_DUO_SCORE, NEW_DUO_SCORE];
  const fooled: Record<string, number> = {};
  for (const a of actions) {
    if (a.type === 'duoUnban' || a.type === 'duoHint') teams[a.team] = { ...teams[a.team], power: false };
    if ((a.type !== 'move' && a.type !== 'duoMiss') || !a.duo) continue;
    const { team, star, guess, fakes, plain } = a.duo;
    const hit = samePoint(star, guess);
    teams[team] = addDuoRound(teams[team], !star ? 'none' : !hit ? 'miss' : plain ? 'plain' : 'hit', need);
    if (star && !hit) for (const { by } of fakes.filter((f) => samePoint(f, guess))) if (by) fooled[by] = (fooled[by] ?? 0) + 1;
  }
  return { teams, fooled };
}

/** pick：选好点（对面真人同时放干扰点）；guess：找好点；reveal：揭晓，停一下再落子或变禁点 */
export type DuoStep = 'pick' | 'guess' | 'reveal';
/** 现在要这个人点什么：star 选好点，guess 找好点，fake 放干扰点 */
export type DuoAsk = 'star' | 'guess' | 'fake';

export interface DuoMark extends Point {
  /** q：?；star：好点；fake：干扰点；heart：♥ */
  kind: 'q' | 'star' | 'fake' | 'heart';
  /** 这是我自己点的 */
  own?: true;
  /** 队友正在考虑的干扰点，还没确定 */
  soft?: true;
}

/** 房间快照里的这一手，每个人收到的不一样：没揭晓的好点只给选的人 */
export interface DuoView {
  /** 这一步的编号，点棋盘、用 🛡️ 时带回去；对不上说明已经过了这一步 */
  key: string;
  step: DuoStep;
  team: 0 | 1;
  /** 这一手谁选好点、谁猜 */
  star: string;
  guesser: string;
  /** 我的截止时间；别人在选点时是最晚到什么时候 */
  until: number;
  marks: DuoMark[];
  /** 要我点什么；不用我点为 null */
  ask: DuoAsk | null;
  /** 该我选点、放干扰点，还没点「放置」：先遮住棋盘 */
  cover?: true;
  /** 我这一步放弃了，或者到时间没点 */
  passed?: true;
  /** 揭晓时：猜中了但太明显，不加 ♥ */
  plain?: true;
  /** 还在等谁。2 对 2 选点时，看不到的人（对面、自己不知情的队友）一律算还在等 */
  waiting: string[];
  /** 我现在用 🛡️ 能干什么：ban 消除一个禁点，fake 去掉一个错的 ?；不能用是 null */
  power: 'ban' | 'fake' | null;
}
