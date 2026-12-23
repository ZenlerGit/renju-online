import type { RuleId } from './rules/index.ts';
import { getRule, RULE_IDS } from './rules/index.ts';
import { DEFAULT_DUO_CONFIG, DUO_NAMES, isDuoMode, type DuoMode } from './duo/index.ts';

/** 两支队伍：0 = 甲队，1 = 乙队。颜色由开局决定，不和队伍绑定。 */
export type TeamId = 0 | 1;
export const TEAM_NAMES = ['黑方', '白方'] as const;

export function otherTeam(team: TeamId): TeamId {
  return team === 0 ? 1 : 0;
}

export type OpeningId = 'none' | 'swap1' | 'swap2' | 'rif' | 'yamaguchi' | 'taraguchi10' | 'soosorv8' | 'balancedFree' | 'balancedRenju';

export const OPENINGS: { id: OpeningId; name: string; available: boolean }[] = [
  { id: 'none', name: '无', available: true },
  { id: 'swap1', name: '一手交换', available: true },
  { id: 'swap2', name: 'Swap2', available: true },
  { id: 'rif', name: 'RIF', available: true },
  { id: 'yamaguchi', name: '山口', available: true },
  { id: 'taraguchi10', name: '塔拉山口 10', available: true },
  { id: 'soosorv8', name: '索索夫 8', available: true },
  { id: 'balancedFree', name: '无禁平衡', available: true },
  { id: 'balancedRenju', name: '有禁平衡', available: true },
];

export type ChatMode = 'single' | 'split' | 'team';

export interface ClockConfig {
  /** 每队局时（秒） */
  gameSeconds: number;
  /** 步时（秒），0 = 不限 */
  moveSeconds: number;
  /** 每步加秒 */
  incrementSeconds: number;
}

export interface GameConfig {
  /** 甲队、乙队人数，各 1–9 */
  teamSizes: [number, number];
  rule: RuleId;
  opening: OpeningId;
  /** 平衡开局随机抽中的库条目（仅本局设置）。 */
  balancedOpening?: { id: string; name: string; blackWinrate: number };
  /** 先手方（开局规则的“第一方”，无开局规则时执黑） */
  firstTeam: TeamId;
  clock: ClockConfig;
  chatMode: ChatMode;
  /** 每队每局悔棋次数（请求即消耗，被拒绝也算） */
  undoLimit: number;
  /** 坐满自动开局：最后一个空位有人坐下时直接开始，不用准备（约战房默认开） */
  autoStart: boolean;
  /** 哪一端建的房间：决定能换成哪些规则（网页版看后台“启用”，小游戏看小游戏的规则列表）。没有就是网页版 */
  /** 房间名称（建房时可填，可在房间里由房主改；不填就只显示房间号） */
  name?: string;
  client?: 'web' | 'minigame';
  /** 高级设置：对局中棋手禁言（下棋的人不能发言、看不到聊天，只看系统提示；观众不受影响）。默认关 */
  silencePlayers?: boolean;
  /** 房主关掉本房间的道具 / 表情 / 快捷语语音（随时可改） */
  noProps?: boolean;
  noEmotes?: boolean;
  noVoice?: boolean;
  /** 房主执子（简易模式换规则时选的）：只用来记住选过什么；真正的先后手看 firstTeam */
  hostColor?: 'random' | 'black' | 'white';
  /** 简易模式建的房间：开局倒计时、改规则投票时限用后台简易模式的默认值 */
  simple?: boolean;
  /** 搅局的模式；没有就是普通对局 */
  duo?: DuoMode;
}

/** 房主随时能改、不用重新准备的开关 */
export const ROOM_SWITCHES = ['silencePlayers', 'noProps', 'noEmotes', 'noVoice'] as const;
export type RoomSwitch = (typeof ROOM_SWITCHES)[number];

/** 每队最多 4 人：选手位要排在一行里 */
export const MAX_TEAM_SIZE = 4;
export const MAX_CLOCK_VALUE = 999;
export const MAX_UNDO_LIMIT = 9;
/** 房间名称最多几个字 */
export const ROOM_NAME_MAX = 16;
/** 清理房间名：去掉控制字符和首尾空白，限制字数；非字符串当作空 */
export function cleanRoomName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return Array.from(raw.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, ROOM_NAME_MAX).join('');
}

/** 步时等设置的显示：秒换成分钟，保留两位小数（1.5 分钟、0.25 分钟） */
export function formatMinutes(seconds: number): string {
  return `${Math.round((seconds / 60) * 100) / 100} 分钟`;
}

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

/** 补齐旧版本存下的设置里缺少的字段，不认识的搅局模式当普通对局。 */
export function normalizeConfig(raw: Partial<GameConfig>): GameConfig {
  const d = defaultConfig();
  const duo = isDuoMode(raw.duo) ? raw.duo : undefined;
  const clock = { ...d.clock, ...raw.clock };
  return { ...d, ...raw, clock: duo ? duoClock(clock) : clock, duo };
}

/** duo 传 null 是换回普通对局 */
export type ConfigPatch = Partial<Omit<GameConfig, 'clock' | 'duo'>> & { clock?: Partial<ClockConfig>; duo?: DuoMode | null };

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
  if (typeof patch.name === 'string') next.name = cleanRoomName(patch.name);
  if (typeof patch.rule === 'string' && RULE_IDS.includes(patch.rule)) {
    if (getRule(patch.rule).available) next.rule = patch.rule;
  }
  if (patch.opening) {
    const op = OPENINGS.find((o) => o.id === patch.opening);
    if (op?.available) next.opening = op.id;
  }
  // 趣味规则没有开局流程（开局流程按标准五子棋设计）
  if (!getRule(next.rule).strongEngine) next.opening = 'none';
  if (patch.firstTeam === 0 || patch.firstTeam === 1) next.firstTeam = patch.firstTeam;
  if (patch.chatMode === 'single' || patch.chatMode === 'split' || patch.chatMode === 'team') next.chatMode = patch.chatMode;
  if (typeof patch.autoStart === 'boolean') next.autoStart = patch.autoStart;
  if (typeof patch.simple === 'boolean') next.simple = patch.simple;
  if (patch.hostColor === 'random' || patch.hostColor === 'black' || patch.hostColor === 'white') next.hostColor = patch.hostColor;
  for (const k of ROOM_SWITCHES) if (typeof patch[k] === 'boolean') next[k] = patch[k];
  if (patch.undoLimit !== undefined) next.undoLimit = clampInt(patch.undoLimit, 0, MAX_UNDO_LIMIT, base.undoLimit);
  if (patch.clock) {
    // 必须是有限值：局时最少 1 分钟；步时 0 是不限，否则最少 5 秒；加时最少 0 秒
    next.clock = {
      gameSeconds: clampInt(patch.clock.gameSeconds, 60, MAX_CLOCK_VALUE * 60, base.clock.gameSeconds),
      moveSeconds: patch.clock.moveSeconds === 0 ? 0 : clampInt(patch.clock.moveSeconds, 5, MAX_CLOCK_VALUE, base.clock.moveSeconds),
      incrementSeconds: clampInt(patch.clock.incrementSeconds, 0, MAX_CLOCK_VALUE, base.clock.incrementSeconds),
    };
  }
  if (isDuoMode(patch.duo)) next.duo = patch.duo;
  else if (patch.duo === null && next.duo) {
    delete next.duo;
    next.opening = 'none';
    next.silencePlayers = false;
  }
  return next.duo ? duoConfig(next, next.duo) : next;
}

/** 搅局的步时是每一步（放真假点、猜）各自的时间，不能不限；不加时 */
const duoClock = (c: ClockConfig): ClockConfig => ({ gameSeconds: c.gameSeconds, moveSeconds: c.moveSeconds || DEFAULT_DUO_CONFIG.moveSeconds, incrementSeconds: 0 });

/**
 * 搅局固定的设置：无禁手、不能请求悔棋、棋手对局中不能说话。
 * 2 对 2 从空棋盘开始；打机器人从随机平衡开局开始。
 */
function duoConfig(c: GameConfig, mode: DuoMode): GameConfig {
  return {
    ...c,
    teamSizes: [2, mode === 'stir' ? 2 : 1],
    rule: 'freestyle',
    opening: mode === 'stir' ? 'none' : 'balancedFree',
    clock: duoClock(c.clock),
    undoLimit: 0,
    silencePlayers: true,
  };
}

/**
 * 建房和对局设置里的“规则”选项：分无禁手、有禁手、趣味三组，每项是规则 + 开局的组合。
 * 有开局规则的只显示开局名（RIF 本身就是有禁手）。
 */
/** 规则分组；趣味规则只能用简易 AI 的难度 */
export type RuleGroup = '无禁手' | '有禁手' | '趣味';
export const RULE_GROUPS: RuleGroup[] = ['无禁手', '有禁手', '趣味'];

export interface RuleChoice {
  key: string;
  group: RuleGroup;
  /** 短名：组内显示、房间顶栏摘要都用它 */
  name: string;
  rule: RuleId;
  opening: OpeningId;
  desc: string;
}

export const RULE_CHOICES: RuleChoice[] = [
  { key: 'freestyle', group: '无禁手', name: '无禁手', rule: 'freestyle', opening: 'none', desc: '双方无禁手；五连或长连即获胜。' },
  { key: 'balancedFree', group: '无禁手', name: '无禁平衡', rule: 'freestyle', opening: 'balancedFree', desc: '由引擎筛选平衡开局，开局随机抽取并随机决定执黑方。' },
  { key: 'swap1', group: '无禁手', name: '一手交换', rule: 'freestyle', opening: 'swap1', desc: '双方无禁手。先手方摆好前三颗，对方选择执黑或执白，再正常对弈。' },
  { key: 'swap2', group: '无禁手', name: 'Swap2', rule: 'freestyle', opening: 'swap2', desc: '双方无禁手。先手方摆三颗；对方可选执黑、执白，或再摆两颗把选择权交回。' },
  { key: 'renju', group: '有禁手', name: '有禁手', rule: 'renju', opening: 'none', desc: '黑棋不能下三三、四四、长连；白棋无限制，五连或长连即获胜。' },
  { key: 'balancedRenju', group: '有禁手', name: '有禁平衡', rule: 'renju', opening: 'balancedRenju', desc: '由引擎筛选平衡开局，开局随机抽取并随机决定执黑方。' },
  { key: 'rif', group: '有禁手', name: 'RIF', rule: 'renju', opening: 'rif', desc: '有禁手。黑方摆前三手，白方可交换；黑第五手打两个点，白方选一个。' },
  { key: 'yamaguchi', group: '有禁手', name: '山口', rule: 'renju', opening: 'yamaguchi', desc: '有禁手。先手摆前三手并说好第五手打几个点，对方可交换；第五手按点数提交，对方选一个。' },
  { key: 'taraguchi10', group: '有禁手', name: '塔拉山口 10', rule: 'renju', opening: 'taraguchi10', desc: '有禁手。前四手每手之后都可交换；第五手提交 10 个点，对方选一个。' },
  { key: 'soosorv8', group: '有禁手', name: '索索夫 8', rule: 'renju', opening: 'soosorv8', desc: '有禁手。前三手后可交换，第四手后可再交换；第五手最多打 8 个点，对方选一个。' },
  { key: 'reverse', group: '趣味', name: '反向五子棋', rule: 'reverse', opening: 'none', desc: '谁先连成五子谁输。有强制着法：四必须挡，自己的活三必须走成活四，对方活三要挡或冲四抢先，用它逼对方连五。' },
  { key: 'six', group: '趣味', name: '连六', rule: 'six', opening: 'none', desc: '连成六子才算赢，五子不算。没有禁手。' },
];

/** 当前设置对应的选项（旧房间里“无禁手 + RIF”这类组合按开局名找） */
export function ruleChoiceOf(c: { rule: RuleId; opening: OpeningId }): RuleChoice {
  return (
    RULE_CHOICES.find((x) => x.rule === c.rule && x.opening === c.opening) ??
    RULE_CHOICES.find((x) => x.opening === c.opening && c.opening !== 'none') ??
    RULE_CHOICES.find((x) => x.rule === c.rule && x.opening === 'none')!
  );
}

/** 房间顶栏、分享文案里的一句话摘要：“RIF · 局时 15 分钟” */
export function configSummary(c: GameConfig): string {
  const m = c.clock.gameSeconds / 60;
  return `${c.duo ? DUO_NAMES[c.duo] : ruleChoiceOf(c).name} · 局时 ${Number.isInteger(m) ? m : m.toFixed(1)} 分钟`;
}

/** 几对几：“1v1”“2v3” */
export function versusLabel(c: GameConfig): string {
  return `${c.teamSizes[0]}v${c.teamSizes[1]}`;
}
