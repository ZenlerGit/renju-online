import type { Point } from './board.ts';
import type { RuleId } from './rules/index.ts';
import { getRule, RULE_IDS } from './rules/index.ts';
import { DEFAULT_DUO_CONFIG, DUO_NAMES, isDuoMode, type DuoBanRule, type DuoMode } from './duo/index.ts';

/** 两支队伍：0 = 甲队，1 = 乙队。颜色由开局决定，不和队伍绑定。 */
export type TeamId = 0 | 1;
export const TEAM_NAMES = ['黑方', '白方'] as const;

export function otherTeam(team: TeamId): TeamId {
  return team === 0 ? 1 : 0;
}

/**
 * 开局方式：none 自由；random3 / random5 从平衡开局库抽 3 / 5 手摆上；edge 黑第一手只能下在后台标的边角点；
 * pick 从房主勾选的标准开局里抽一种摆上；其余是比赛规则（见 opening.ts）。
 */
export type OpeningId = 'none' | 'random3' | 'random5' | 'edge' | 'pick' | 'swap1' | 'swap2' | 'rif' | 'sakata' | 'yamaguchi' | 'taraguchi10' | 'soosorv8';

export const OPENINGS: { id: OpeningId; name: string }[] = [
  { id: 'none', name: '自由' },
  { id: 'random5', name: 'AI 随机 5 手' },
  { id: 'random3', name: 'AI 随机 3 手' },
  { id: 'edge', name: '边角' },
  { id: 'pick', name: '指定' },
  { id: 'swap1', name: '一手交换' },
  { id: 'swap2', name: 'Swap2' },
  { id: 'rif', name: 'RIF' },
  { id: 'sakata', name: '坂田' },
  { id: 'taraguchi10', name: '塔拉山口 10' },
  { id: 'yamaguchi', name: '山口' },
  { id: 'soosorv8', name: '索索夫 8' },
];
const OPENING_IDS = OPENINGS.map((o) => o.id);

/** 开局前由房间直接摆上棋子的开局方式（AI 随机） */
export function isSeededOpening(id: OpeningId): boolean {
  return id === 'random3' || id === 'random5';
}

/** AI 随机从平衡开局库抽几手；不是 AI 随机返回 0 */
export function randomMoves(id: OpeningId): number {
  return id === 'random3' ? 3 : id === 'random5' ? 5 : 0;
}

/** 规则选择的第二层：开局方式。sub 是同一方式下有几条规则时第三层的标签 */
export type OpeningMethod = 'free' | 'random' | 'edge' | 'pick' | 'match';
export const OPENING_METHODS: { key: OpeningMethod; name: string; sub?: string }[] = [
  { key: 'free', name: '自由' },
  { key: 'random', name: 'AI 随机', sub: '手数' },
  { key: 'edge', name: '边角' },
  { key: 'pick', name: '指定' },
  { key: 'match', name: '比赛规则', sub: '比赛' },
];

export function openingMethod(id: OpeningId): OpeningMethod {
  if (id === 'none') return 'free';
  if (id === 'random3' || id === 'random5') return 'random';
  if (id === 'edge' || id === 'pick') return id;
  return 'match';
}

/** 26 种标准开局的 id（和 STANDARD_OPENING_LABELS 一致）：直指 direct-1…13，斜指 indirect-1…13 */
export const PICK_IDS: string[] = [
  ...Array.from({ length: 13 }, (_, i) => `direct-${i + 1}`),
  ...Array.from({ length: 13 }, (_, i) => `indirect-${i + 1}`),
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
  /** 指定开局：房主勾选的标准开局（PICK_IDS 里的）；没有就是 26 种全选 */
  picks?: string[];
  /** 边角开局：黑第一手能下的点（开局时从站点配置抄进来，仅本局设置） */
  edgePoints?: Point[];
  /** 先手方（开局规则的“第一方”，无开局规则时执黑） */
  firstTeam: TeamId;
  /** 每局结束后不交换先后手（默认交换）；开了就一直是 firstTeam 那队先手 */
  keepFirstTeam?: boolean;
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
  /** 搅局这一局的禁点规则（开局时从后台现在用的方案抄进来，仅本局设置）；scheme 是方案的名字 */
  duoBan?: DuoBanRule & { scheme: string };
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

/** 补齐旧版本存下的设置里缺少的字段；旧的平衡开局（balancedFree / balancedRenju）读成 AI 随机 5 手，不认识的搅局模式当普通对局。 */
export function normalizeConfig(raw: Partial<GameConfig>): GameConfig {
  const d = defaultConfig();
  const opening: OpeningId = raw.opening === undefined ? d.opening : OPENING_IDS.includes(raw.opening) ? raw.opening : 'random5';
  const duo = isDuoMode(raw.duo) ? raw.duo : undefined;
  const clock = { ...d.clock, ...raw.clock };
  return { ...d, ...raw, opening: duo ? 'random5' : opening, clock: duo ? duoClock(clock) : clock, duo };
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
  if (patch.opening && OPENING_IDS.includes(patch.opening)) next.opening = patch.opening;
  // 趣味规则没有开局流程（开局流程按标准五子棋设计）
  if (!getRule(next.rule).strongEngine) next.opening = 'none';
  if (Array.isArray(patch.picks)) {
    const picks = PICK_IDS.filter((id) => patch.picks!.includes(id));
    if (picks.length) next.picks = picks;
  }
  if (patch.firstTeam === 0 || patch.firstTeam === 1) next.firstTeam = patch.firstTeam;
  if (typeof patch.keepFirstTeam === 'boolean') next.keepFirstTeam = patch.keepFirstTeam;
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

/** 搅局的步时是每一步（选点、猜）各自的时间，不能不限；不加时 */
const duoClock = (c: ClockConfig): ClockConfig => ({ gameSeconds: c.gameSeconds, moveSeconds: c.moveSeconds || DEFAULT_DUO_CONFIG.moveSeconds, incrementSeconds: 0 });

/**
 * 搅局固定的设置：无禁手、从随机 5 手平衡开局开始、不能请求悔棋、棋手对局中不能说话。
 */
function duoConfig(c: GameConfig, mode: DuoMode): GameConfig {
  return {
    ...c,
    teamSizes: [2, mode === 'stir' ? 2 : 1],
    rule: 'freestyle',
    opening: 'random5',
    clock: duoClock(c.clock),
    undoLimit: 0,
    silencePlayers: true,
  };
}

/** 规则分组；趣味规则只能用简易 AI 的难度 */
export type RuleGroup = '无禁手' | '有禁手' | '趣味';
export const RULE_GROUPS: RuleGroup[] = ['无禁手', '有禁手', '趣味'];

/**
 * 出厂规则，每项是规则 + 开局的组合。建房先选分组（有禁 / 无禁 / 趣味），再选开局方式（openingMethod），
 * 同一开局方式下不止一项时再选一项（AI 随机的手数、比赛规则）。趣味规则每项自己就是一种玩法。
 */
export interface RuleChoice {
  key: string;
  group: RuleGroup;
  /** 名字：房间顶栏摘要、比赛规则的第三层选项都用它 */
  name: string;
  rule: RuleId;
  opening: OpeningId;
  desc: string;
}

const randomDesc = (n: number) => `AI 先替双方下好 ${n} 手平衡的开局，随机决定谁执黑，再交给你们下。`;
const EDGE_DESC = '黑第一手只能下在标出的边角点上，之后随便下。';
const PICK_DESC = '执黑的一方自己摆前三手，只能摆房主勾选的开局，不交换，接着下。';

export const RULE_CHOICES: RuleChoice[] = [
  { key: 'freestyle', group: '无禁手', name: '无禁手', rule: 'freestyle', opening: 'none', desc: '双方无禁手；五连或长连即获胜。' },
  { key: 'freeRandom5', group: '无禁手', name: '无禁随机 5 手', rule: 'freestyle', opening: 'random5', desc: randomDesc(5) },
  { key: 'freeRandom3', group: '无禁手', name: '无禁随机 3 手', rule: 'freestyle', opening: 'random3', desc: randomDesc(3) },
  { key: 'freeEdge', group: '无禁手', name: '无禁边角', rule: 'freestyle', opening: 'edge', desc: EDGE_DESC },
  { key: 'freePick', group: '无禁手', name: '无禁指定', rule: 'freestyle', opening: 'pick', desc: PICK_DESC },
  { key: 'swap1', group: '无禁手', name: '一手交换', rule: 'freestyle', opening: 'swap1', desc: '双方无禁手。先手方摆好前三颗，对方选择执黑或执白，再正常对弈。' },
  { key: 'swap2', group: '无禁手', name: 'Swap2', rule: 'freestyle', opening: 'swap2', desc: '双方无禁手。先手方摆三颗；对方可选执黑、执白，或再摆两颗把选择权交回。' },
  { key: 'renju', group: '有禁手', name: '有禁手', rule: 'renju', opening: 'none', desc: '黑棋不能下三三、四四、长连；白棋无限制，五连或长连即获胜。' },
  { key: 'renjuRandom5', group: '有禁手', name: '有禁随机 5 手', rule: 'renju', opening: 'random5', desc: randomDesc(5) },
  { key: 'renjuRandom3', group: '有禁手', name: '有禁随机 3 手', rule: 'renju', opening: 'random3', desc: randomDesc(3) },
  { key: 'renjuEdge', group: '有禁手', name: '有禁边角', rule: 'renju', opening: 'edge', desc: EDGE_DESC },
  { key: 'renjuPick', group: '有禁手', name: '有禁指定', rule: 'renju', opening: 'pick', desc: PICK_DESC },
  { key: 'rif', group: '有禁手', name: 'RIF', rule: 'renju', opening: 'rif', desc: '有禁手。黑方摆前三手，白方可交换；黑第五手打两个点，白方选一个。' },
  { key: 'sakata', group: '有禁手', name: '坂田', rule: 'renju', opening: 'sakata', desc: '有禁手。先手摆前三手；对方在中心 7×7 内下第 4 手、9×9 内下第 5 手；先手再选执黑还是执白。' },
  { key: 'taraguchi10', group: '有禁手', name: '塔拉山口 10', rule: 'renju', opening: 'taraguchi10', desc: '有禁手。前四手每手之后都可交换；第五手提交 10 个点，对方选一个。' },
  { key: 'yamaguchi', group: '有禁手', name: '山口', rule: 'renju', opening: 'yamaguchi', desc: '有禁手。先手摆前三手并说好第五手打几个点，对方可交换；第五手按点数提交，对方选一个。' },
  { key: 'soosorv8', group: '有禁手', name: '索索夫 8', rule: 'renju', opening: 'soosorv8', desc: '有禁手。前三手后可交换，第四手后可再交换；第五手最多打 8 个点，对方选一个。' },
  { key: 'reverse', group: '趣味', name: '反向五子棋', rule: 'reverse', opening: 'none', desc: '谁先连成五子谁输。有强制着法：四必须挡，自己的活三必须走成活四，对方活三要挡或冲四抢先，用它逼对方连五。' },
  { key: 'six', group: '趣味', name: '连六', rule: 'six', opening: 'none', desc: '连成六子才算赢，五子不算。没有禁手。' },
];

/** 当前设置对应的选项；对不上就退回同规则的自由开局 */
export function ruleChoiceOf(c: { rule: RuleId; opening: OpeningId }): RuleChoice {
  return RULE_CHOICES.find((x) => x.rule === c.rule && x.opening === c.opening) ?? RULE_CHOICES.find((x) => x.rule === c.rule && x.opening === 'none')!;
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
