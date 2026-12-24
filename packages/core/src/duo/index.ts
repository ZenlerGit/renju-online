import type { Point } from '../board.ts';
import type { GameAction } from '../game.ts';
import { addDuoRound, DUO_HEARTS, NEW_DUO_SCORE, type DuoScore } from './score.ts';

export * from './score.ts';

/**
 * 搅局：两人合下一方，一个人放真点，另一个人在真假点里猜（?）。
 * stir（对战）是 2 人打 2 人，假点由对面两个人放；pick3（闯关）是 2 人打一个机器人，假点由机器人放。其他规则一样。
 * 这里是类型和从棋谱算成绩；一手的流程在 apps/server/src/duo.ts。规则见 docs/双人成棋/规则设计.md。
 */
export type DuoMode = 'stir' | 'pick3';
export const DUO_MODES: readonly DuoMode[] = ['stir', 'pick3'];
export const DUO_NAMES: Record<DuoMode, string> = { stir: '搅局对战', pick3: '搅局闯关' };
/** 建房「趣味 → 双人成棋」第三层的名字 */
export const DUO_OPTION_NAMES: Record<DuoMode, string> = { stir: '对战（2 对 2）', pick3: '闯关（两人打机器人）' };
/** 一句话说明，建房和规则卡上显示 */
export const DUO_TEXT: Record<DuoMode, string> = {
  stir: '四个人，对面放假点骗你队友',
  pick3: '两个人打机器人，机器人放假点',
};

export function isDuoMode(v: unknown): v is DuoMode {
  return typeof v === 'string' && (DUO_MODES as readonly string[]).includes(v);
}

/** 每方开头几手自己直接下、不猜：2 对 2 是四个人轮流各下一手；打机器人从平衡开局开始，没有这几手 */
export const duoDirect = (mode: DuoMode, moves: number): boolean => mode === 'stir' && moves < 2;

/** 一队的第 moves 手（从 0 数）谁放真点（直接下的那几手是谁下）、谁猜，返回座位号；每手轮换 */
export const duoSeats = (moves: number): readonly [star: 0 | 1, guess: 0 | 1] => (moves % 2 ? [1, 0] : [0, 1]);

/** 后台能改的数 */
export interface DuoConfig {
  /** 开放的模式，按建房卡片的顺序 */
  modes: DuoMode[];
  /** 建房时默认的局时（分） */
  minutes: number;
  /** 建房时默认的步时（秒） */
  moveSeconds: number;
  /** 打机器人时，机器人放几个假点 */
  fakes: number;
  /** 几颗 ♥ 换一个 🛡️ */
  hearts: number;
}

export const DEFAULT_DUO_CONFIG: DuoConfig = { modes: [...DUO_MODES], minutes: 30, moveSeconds: 60, fakes: 2, hearts: DUO_HEARTS };

/** 补齐、收到合理范围；不认识的模式丢掉 */
export function fixDuoConfig(raw: unknown): DuoConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_DUO_CONFIG;
  const int = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : def);
  return {
    modes: Array.isArray(r.modes) ? [...new Set(r.modes.filter(isDuoMode))] : [...d.modes],
    minutes: int(r.minutes, 1, 999, d.minutes),
    moveSeconds: int(r.moveSeconds, 5, 999, d.moveSeconds),
    fakes: int(r.fakes, 1, 4, d.fakes),
    hearts: int(r.hearts, 2, 5, d.hearts),
  };
}

/** 假点；by 是谁放的（机器人放的没有） */
export interface DuoFake extends Point {
  by?: string;
}

/** 一手揭晓后的经过，跟着落子记录保存 */
export interface DuoMove {
  team: 0 | 1;
  /** 为空表示那个人没点 */
  star: Point | null;
  guess: Point | null;
  fakes: DuoFake[];
  /** 这一手用了 🛡️ */
  used?: true;
}

export interface DuoStats {
  teams: [DuoScore, DuoScore];
  /** 每个人放的假点骗到对手几次 */
  fooled: Record<string, number>;
}

export const samePoint = (a: Point | null | undefined, b: Point | null | undefined): boolean => !!a && !!b && a.x === b.x && a.y === b.y;

/** 从操作记录算出双方的 ♥、🛡️ 和默契度。用了 🛡️ 的那一手不算 */
export function duoStats(actions: readonly GameAction[], need = DUO_HEARTS): DuoStats {
  const teams: [DuoScore, DuoScore] = [NEW_DUO_SCORE, NEW_DUO_SCORE];
  const fooled: Record<string, number> = {};
  for (const a of actions) {
    if (a.type !== 'move' || !a.duo) continue;
    const { team, star, guess, fakes, used } = a.duo;
    if (used) {
      teams[team] = { ...teams[team], power: false };
      continue;
    }
    const hit = samePoint(star, guess);
    teams[team] = addDuoRound(teams[team], !star ? 'none' : hit ? 'hit' : 'miss', need);
    if (star && !hit) for (const { by } of fakes.filter((f) => samePoint(f, guess))) if (by) fooled[by] = (fooled[by] ?? 0) + 1;
  }
  return { teams, fooled };
}

/** pick：选点（对面真人同时放假点）；guess：猜点，或没有点可猜时由 ? 自己下；reveal：揭晓，停一下再落子 */
export type DuoStep = 'pick' | 'guess' | 'reveal';
/** 现在要这个人点什么：star 放真点，guess 猜点，fake 放假点，free 没有点可猜、自己随便下 */
export type DuoAsk = 'star' | 'guess' | 'fake' | 'free';

export interface DuoMark extends Point {
  /** q：?；star：真点；fake：假点；heart：♥ */
  kind: 'q' | 'star' | 'fake' | 'heart';
  /** 这是我自己点的 */
  own?: true;
  /** 队友正在考虑的假点，还没确定 */
  soft?: true;
}

/** 房间快照里的这一手，每个人收到的不一样：没揭晓的真点只给放的人 */
export interface DuoView {
  /** 这一步的编号，点棋盘、用 🛡️ 时带回去；对不上说明已经过了这一步 */
  key: string;
  step: DuoStep;
  team: 0 | 1;
  /** 这一手谁放真点、谁猜 */
  star: string;
  guesser: string;
  /** 开头几手：直接下，不猜 */
  direct: boolean;
  until: number;
  marks: DuoMark[];
  /** 要我点什么；不用我点为 null */
  ask: DuoAsk | null;
  /** 还在等谁。2 对 2 选点时，看不到的人（对面、自己不知情的队友）一律算还在等 */
  waiting: string[];
  /** 我现在能不能用 🛡️ */
  canPower: boolean;
}
