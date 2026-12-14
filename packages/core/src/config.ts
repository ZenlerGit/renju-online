import type { RuleId } from './rules/index.ts';
import { getRule } from './rules/index.ts';

/** 两支队伍：0 = 甲队，1 = 乙队。颜色由开局决定，不和队伍绑定。 */
export type TeamId = 0 | 1;
export const TEAM_NAMES = ['甲队', '乙队'] as const;

export function otherTeam(team: TeamId): TeamId {
  return team === 0 ? 1 : 0;
}

export type OpeningId = 'none' | 'swap1' | 'swap2' | 'rif' | 'yamaguchi' | 'taraguchi10' | 'soosorv8';

export const OPENINGS: { id: OpeningId; name: string; available: boolean }[] = [
  { id: 'none', name: '无', available: true },
  { id: 'swap1', name: '一手交换', available: true },
  { id: 'swap2', name: 'Swap2', available: true },
  { id: 'rif', name: 'RIF', available: true },
  { id: 'yamaguchi', name: '山口', available: true },
  { id: 'taraguchi10', name: '塔拉山口 10', available: true },
  { id: 'soosorv8', name: '索索夫 8', available: true },
];

export type ChatMode = 'single' | 'split' | 'team';

export interface ClockConfig {
  /** 每队局时（秒） */
  gameSeconds: number;
  /** 步时（秒） */
  moveSeconds: number;
  /** 每步加秒 */
  incrementSeconds: number;
}

export interface GameConfig {
  /** 甲队、乙队人数，各 1–9 */
  teamSizes: [number, number];
  rule: RuleId;
  opening: OpeningId;
  /** 先手方（开局规则的“第一方”，无开局规则时执黑） */
  firstTeam: TeamId;
  clock: ClockConfig;
  chatMode: ChatMode;
  /** 每队每局悔棋次数（请求即消耗，被拒绝也算） */
  undoLimit: number;
  /** 坐满自动开局：最后一个空位有人坐下时直接开始，不用准备（约战房默认开） */
  autoStart: boolean;
}

export const MAX_TEAM_SIZE = 9;
export const MAX_CLOCK_VALUE = 999;
export const MAX_UNDO_LIMIT = 9;

export function defaultConfig(): GameConfig {
  return {
    teamSizes: [1, 1],
    rule: 'freestyle',
    opening: 'none',
    firstTeam: 0,
    clock: { gameSeconds: 600, moveSeconds: 60, incrementSeconds: 5 },
    chatMode: 'single',
    undoLimit: 3,
    autoStart: false,
  };
}

/** 补齐旧版本存下的设置里缺少的字段。 */
export function normalizeConfig(raw: Partial<GameConfig>): GameConfig {
  const d = defaultConfig();
  return { ...d, ...raw, clock: { ...d.clock, ...raw.clock } };
}

export type ConfigPatch = Partial<Omit<GameConfig, 'clock'>> & { clock?: Partial<ClockConfig> };

const clampInt = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback;

/** 合并并校验房主提交的设置。非法值回退为原值，不抛错。 */
export function applyConfigPatch(base: GameConfig, patch: ConfigPatch): GameConfig {
  const next: GameConfig = structuredClone(base);
  if (Array.isArray(patch.teamSizes) && patch.teamSizes.length === 2) {
    next.teamSizes = [
      clampInt(patch.teamSizes[0], 1, MAX_TEAM_SIZE, base.teamSizes[0]),
      clampInt(patch.teamSizes[1], 1, MAX_TEAM_SIZE, base.teamSizes[1]),
    ];
  }
  if (patch.rule === 'freestyle' || patch.rule === 'renju') {
    if (getRule(patch.rule).available) next.rule = patch.rule;
  }
  if (patch.opening) {
    const op = OPENINGS.find((o) => o.id === patch.opening);
    if (op?.available) next.opening = op.id;
  }
  if (patch.firstTeam === 0 || patch.firstTeam === 1) next.firstTeam = patch.firstTeam;
  if (patch.chatMode === 'single' || patch.chatMode === 'split' || patch.chatMode === 'team') next.chatMode = patch.chatMode;
  if (typeof patch.autoStart === 'boolean') next.autoStart = patch.autoStart;
  if (patch.undoLimit !== undefined) next.undoLimit = clampInt(patch.undoLimit, 0, MAX_UNDO_LIMIT, base.undoLimit);
  if (patch.clock) {
    // 必须是有限值：最小 1 分钟 / 5 秒 / 0 秒
    next.clock = {
      gameSeconds: clampInt(patch.clock.gameSeconds, 60, MAX_CLOCK_VALUE * 60, base.clock.gameSeconds),
      moveSeconds: clampInt(patch.clock.moveSeconds, 5, MAX_CLOCK_VALUE, base.clock.moveSeconds),
      incrementSeconds: clampInt(patch.clock.incrementSeconds, 0, MAX_CLOCK_VALUE, base.clock.incrementSeconds),
    };
  }
  return next;
}
