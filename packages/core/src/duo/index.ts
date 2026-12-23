import type { Point } from '../board.ts';
import type { GameAction } from '../game.ts';
import { addDuoRound, DUO_HEARTS, NEW_DUO_SCORE, spendDuoPower, type DuoScore } from './score.ts';

export * from './score.ts';
export * from './sync.ts';

/**
 * 双人成棋：两人合下一方，一个人选点（★），另一个人猜（?）。
 * 这里是三种模式共用的类型和从棋谱算成绩；一手的流程在 apps/server/src/duo.ts。规则见 docs/双人成棋/规则设计.md。
 */
export type DuoMode = 'stir' | 'pick3' | 'sync';
export const DUO_MODES: readonly DuoMode[] = ['stir', 'pick3', 'sync'];
export const DUO_NAMES: Record<DuoMode, string> = { stir: '搅局', pick3: '三选一', sync: '同心点' };
/** 「双人成棋·搅局」 */
export const duoTitle = (m: DuoMode): string => `双人成棋·${DUO_NAMES[m]}`;
/** 每种模式的道具 */
export const DUO_POWERS: Record<DuoMode, { icon: string; name: string }> = {
  stir: { icon: '🛡️', name: '去掉所有假点' },
  pick3: { icon: '💡', name: '去掉一个假点' },
  sync: { icon: '↩', name: '悔一步' },
};

export function isDuoMode(v: unknown): v is DuoMode {
  return typeof v === 'string' && (DUO_MODES as readonly string[]).includes(v);
}

/** 每方前几手由 ★ 直接下 */
export const DUO_DIRECT_MOVES = 2;

/** 一队的第 moves 手（从 0 数）谁选点、谁猜，返回座位号。搅局过了开头几手就每手轮换，其他模式固定 1 号位选点 */
export function duoSeats(mode: DuoMode, moves: number): readonly [star: 0 | 1, guess: 0 | 1] {
  return mode === 'stir' && moves >= DUO_DIRECT_MOVES && (moves - DUO_DIRECT_MOVES) % 2 ? [1, 0] : [0, 1];
}

/** 后台能改的数 */
export interface DuoConfig {
  /** 开放的模式，按建房卡片的顺序 */
  modes: DuoMode[];
  /** 选点、放假点的时间（秒） */
  pickSeconds: number;
  /** 猜点的时间（秒） */
  guessSeconds: number;
  /** 三选一：系统放几个假点 */
  fakes: number;
  /** 几颗 ♥ 换一个道具 */
  hearts: number;
}

/** 选点、猜点最多设几秒 */
export const DUO_MAX_SECONDS = 300;

export const DEFAULT_DUO_CONFIG: DuoConfig = { modes: [...DUO_MODES], pickSeconds: 45, guessSeconds: 30, fakes: 2, hearts: DUO_HEARTS };

/** 补齐、收到合理范围；不认识的模式丢掉 */
export function fixDuoConfig(raw: unknown): DuoConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_DUO_CONFIG;
  const int = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : def);
  return {
    modes: Array.isArray(r.modes) ? [...new Set(r.modes.filter(isDuoMode))] : [...d.modes],
    pickSeconds: int(r.pickSeconds, 5, DUO_MAX_SECONDS, d.pickSeconds),
    guessSeconds: int(r.guessSeconds, 5, DUO_MAX_SECONDS, d.guessSeconds),
    fakes: int(r.fakes, 1, 4, d.fakes),
    hearts: int(r.hearts, 2, 5, d.hearts),
  };
}

/** 假点；by 是谁放的（系统放的没有） */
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
  /** 这一手用了道具 */
  used?: true;
}

export interface DuoStats {
  teams: [DuoScore, DuoScore];
  /** 每个人放的假点骗到对手几次 */
  fooled: Record<string, number>;
}

export const samePoint = (a: Point | null | undefined, b: Point | null | undefined): boolean => !!a && !!b && a.x === b.x && a.y === b.y;

/** 从操作记录算出双方的 ♥、道具和默契度 */
export function duoStats(actions: readonly GameAction[], need = DUO_HEARTS): DuoStats {
  const teams: [DuoScore, DuoScore] = [NEW_DUO_SCORE, NEW_DUO_SCORE];
  const fooled: Record<string, number> = {};
  for (const a of actions) {
    if (a.type === 'duoUndo') teams[a.team] = spendDuoPower(teams[a.team]);
    if (a.type !== 'move' || !a.duo) continue;
    const { team, star, guess, fakes, used } = a.duo;
    const hit = samePoint(star, guess);
    if (used) teams[team] = spendDuoPower(teams[team]);
    teams[team] = addDuoRound(teams[team], !star ? 'none' : hit ? 'hit' : 'miss', need);
    if (star && !hit) for (const { by } of fakes.filter((f) => samePoint(f, guess))) if (by) fooled[by] = (fooled[by] ?? 0) + 1;
  }
  return { teams, fooled };
}

/** pick：选点（搅局的对手同时放假点）；guess：猜点，或没有点可猜时由 ? 自己下；reveal：揭晓，停一下再落子 */
export type DuoStep = 'pick' | 'guess' | 'reveal';
/** 现在要这个人点什么：star 选点，guess 猜点，fake 放假点，free 没有点可猜、自己随便下 */
export type DuoAsk = 'star' | 'guess' | 'fake' | 'free';

export interface DuoMark extends Point {
  /** q：?；star：★；heart：♥ */
  kind: 'q' | 'star' | 'heart';
  /** 这是我自己点的 */
  own?: true;
  /** 队友正在考虑的假点，还没确定 */
  soft?: true;
}

/** 房间快照里的这一手，每个人收到的不一样：没揭晓的真点只给 ★ 本人 */
export interface DuoView {
  /** 这一步的编号，点棋盘、用道具时带回去；对不上说明已经过了这一步 */
  key: string;
  step: DuoStep;
  team: 0 | 1;
  /** 这一手谁选点、谁猜 */
  star: string;
  guesser: string;
  /** 每方前几手：★ 直接下 */
  direct: boolean;
  until: number;
  marks: DuoMark[];
  /** 要我点什么；不用我点为 null */
  ask: DuoAsk | null;
  /** 还在等谁。搅局选点时，看不到的人（对面、自己不知情的队友）一律算还在等 */
  waiting: string[];
  /** 我现在能不能用道具 */
  canPower: boolean;
}
