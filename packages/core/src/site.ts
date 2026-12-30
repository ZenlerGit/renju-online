import { normalizePacks, type PackFile } from './pack.ts';
/** 开局音效的四套（音色在网页端 sound.ts 现场合成，没有音频文件） */
export const START_SFX_SETS = {
  wood: '木鱼清脆',
  electronic: '电子提示',
  stone: '棋子落盘',
  bell: '轻快钟声',
} as const;
export type StartSfxSet = keyof typeof START_SFX_SETS;
export interface StartSfxConfig {
  on: boolean;
  set: StartSfxSet;
}
export const DEFAULT_START_SFX: StartSfxConfig = { on: true, set: 'wood' };
export function fixStartSfx(raw: unknown): StartSfxConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StartSfxConfig>;
  return {
    on: typeof r.on === 'boolean' ? r.on : DEFAULT_START_SFX.on,
    set: typeof r.set === 'string' && r.set in START_SFX_SETS ? (r.set as StartSfxSet) : DEFAULT_START_SFX.set,
  };
}

/**
 * 站点配置：管理后台能改的所有东西（规则列表与图解、建房默认值、下拉选项、机器人、文案）。
 * 服务端存在数据库里，GET /api/site 公开读取；前端拿不到时用 DEFAULT_SITE_CONFIG。
 * 只加字段、不改已有字段的含义；读取时用 normalizeSiteConfig 补齐缺的字段。
 */
import { BOT_LEVELS, type BotLevel, type StrongBotLevel } from './bot.ts';
import { DEFAULT_HUMAN_PROFILE, type HumanProfile } from './human.ts';
import { inBoard, parseCoord, type Point } from './board.ts';
import { MAX_CLOCK_VALUE, OPENING_METHODS, openingMethod, randomMoves, RULE_CHOICES, type ChatMode, type OpeningId } from './config.ts';
import { getRule } from './rules/index.ts';
import type { RuleId } from './rules/index.ts';
import { RULE_STEPS, RULE_STEPS_VERSION } from './ruleSteps.ts';
import { QUICK_PHRASES } from './chat.ts';
import { DEFAULT_DUO_CONFIG, DUO_NAMES, DUO_OPTION_NAMES, duoDesc, fixDuoConfig, type DuoConfig, type DuoMode } from './duo/index.ts';
import { DEFAULT_FAIR_CONFIG, normalizeFair, type FairConfig } from './fairPlay.ts';
import { DEFAULT_MATCH_CONFIG, normalizeMatch, type MatchConfig } from './match.ts';
import { DEFAULT_ECONOMY_CONFIG, normalizeEconomy, type EconomyConfig } from './economy.ts';
import { DEFAULT_CUSTOM_PUZZLE_CONFIG, type CustomPuzzleConfig } from './customPuzzle.ts';
import { DEFAULT_GIF_TIMING, normalizeGifTiming, type GifTiming } from './gif.ts';
import { DEFAULT_HOME_CONFIG, normalizeHome, type HomeConfig } from './home.ts';
import { normalizeSplash, type SplashConfig } from './splash.ts';
import { DEFAULT_OPENING_GRADES, type OpeningGrade } from './opening-book.ts';
import { dropOldVerdict, PLACEHOLDER_OPENING_INTRO, STANDARD_OPENING_LABELS, YAODAO_OPENING_LABELS, type OpeningLabel } from './openings-label.ts';

/**
 * 图解小棋盘：只画中心 n×n（默认 9×9），坐标以天元为 (0,0)，x 向右、y 向下，范围 -4..4。
 */
export interface StepBoard {
  /** 画几路（7 或 9），默认 9 */
  n?: number;
  /** 棋子：[x, y, 'b' | 'w', 编号或字母] */
  stones?: [number, number, 'b' | 'w', string?][];
  /** 打点（虚线圈）：[x, y, 字母] */
  ghosts?: [number, number, string?][];
  /** 允许落子的范围框：半径（1 = 3×3，2 = 5×5，3 = 7×7，4 = 9×9） */
  zones?: number[];
  /** 禁手点红叉：[x, y] */
  crosses?: [number, number][];
}

export interface RuleStep {
  title: string;
  /** 说明文字；**加粗** 用两个星号包起来 */
  text: string;
  board?: StepBoard;
  /** 显示“⇄ 这时对方可以交换颜色”标签 */
  swap?: boolean;
}

export interface SiteRule {
  /** 唯一键；出厂规则与 RULE_CHOICES 的 key 相同 */
  key: string;
  /** 分类的 key（见 SiteConfig.ruleGroups）；出厂是“无禁手”“有禁手”“趣味” */
  group: string;
  name: string;
  rule: RuleId;
  opening: OpeningId;
  /** 一句话说明（建房面板规则下面） */
  desc: string;
  enabled: boolean;
  /** 图解步骤 */
  steps: RuleStep[];
  /** 开局方式的 key（见 SiteConfig.openingMethods）：建房第二层 */
  method: string;
  /** 2：第二个框直接显示本规则的名称，没有第三个框；3：第二个框显示开局方式的名字，第三个框显示本规则的名称 */
  level: 2 | 3;
  /** 说明页底部显示“黑棋禁手”三张图 */
  showForbidden: boolean;
  /** 图解的出厂版本（见 RULE_STEPS_VERSION）；比出厂低就换成出厂图解 */
  stepsVersion?: number;
  /** 双人成棋的模式：这几条不存在后台规则列表里，由 duoRules 按后台「双人成棋」开着的模式生成 */
  duo?: DuoMode;
}

export type HostColor = 'random' | 'black' | 'white';

export interface GameAnalysisConfig {
  scanNodes: number;
  scanMaxSeconds: number;
  deepNodes: number;
  deepMaxSeconds: number;
  mistake: number;
  dubious: number;
  goodGap: number;
  keyMoves: number;
}

export interface SiteConfig {
  /** 标准及自定义前三手开局名称和介绍 */
  openingLabels: OpeningLabel[];
  /** 开局标注的数据版本：2 起默认带四种妖刀；3 起标准开局默认平移也认；旧配置读入时各补一次 */
  openingLabelsVersion?: number;
  /** 开局库里结论的类型：名字、颜色、归哪一边，从对黑最好排到最差 */
  openingGrades: OpeningGrade[];
  /** 规则列表的数据版本：2 起是三层规则（开局方式）；更旧的配置读入时规则换成出厂的，保留同 key 的名字、说明、启用和图解 */
  rulesVersion?: number;
  balancedWinrate: { min: number; max: number };
  /** 只读：GET /api/site 时附带的平衡开局库条数，按规则、手数分（不保存） */
  balancedCounts?: BalancedCounts;
  /** 边角开局：黑第一手能下的点，无禁、有禁各一套 */
  edgePoints: EdgePoints;
  /** 规则（按显示顺序） */
  rules: SiteRule[];
  /** 规则分类（按显示顺序）：key 不变、name 是显示的名字；建房和改规则先选分类再选规则 */
  ruleGroups: RuleGroupItem[];
  /** 开局方式（按显示顺序）：三层规则的第二个框显示它的名字，sub 是第三个框的标签 */
  openingMethods: OpeningMethodItem[];
  defaults: {
    teamSizes: [number, number];
    /** 默认规则的 key */
    ruleKey: string;
    hostColor: HostColor;
    minutes: number;
    moveSeconds: number;
    incrementSeconds: number;
    undoLimit: number;
    chatMode: ChatMode;
    /** 约战房第一局坐满自动开局 */
    autoStartInvite: boolean;
    /** 全员准备后倒计时几秒开局（0 = 立即） */
    startCountdown: number;
    /** 改规则投票的时限（秒），超时算拒绝 */
    voteSeconds: number;
    /** 建房弹窗「预设」一栏（按显示顺序）：一律 1 对 1，点一下就建房 */
    presets: CreatePreset[];
    /** 新用户默认打开禁手点提示 */
    forbiddenHints: boolean;
    /** 房间里默认显示手数（玩家自己改过就按他的） */
    showNumbers: boolean;
    /** 房间里默认显示棋盘坐标 */
    showCoords: boolean;
    /** 默认打开声音 */
    sound: boolean;
    /** 新用户的其他个人设置默认值（主题、单机落子、各项特效）；玩家自己改过就按他的 */
    view: ViewDefaults;
  };
  options: {
    minutes: number[];
    moveSeconds: number[];
    incrementSeconds: number[];
    maxTeamSize: number;
    maxUndo: number;
    /** 房间多少分钟没有真人操作就解散（机器人不算）；0 表示不解散 */
    roomIdleMinutes: number;
    /** 启用的海报样式（名字，见 Invite.tsx THEMES） */
    posterThemes: string[];
  };
  bots: {
    levels: BotLevel[];
    defaultLevel: BotLevel;
    /** 复盘里能不能让 AI 分析 */
    analysis: boolean;
    /** 所有机器人（真人对局、赛博斗蛐蛐都算）每步至少隔多久才落子（毫秒），算得再快也等到这个时间，留给人看清 */
    minMoveMs: number;
    /** 复盘分析（在玩家自己的手机上算）：算多少步（节点数），最多算几秒，同时选几个候选点（1–5） */
    analysisNodes: number;
    analysisMaxSeconds: number;
    analysisNbest: number;
    /** 多线程补偿：这台设备只能单线程时，让服务器的 Rapfi 代算。分别管复盘分析和房间机器人；关着就一直在本机算 */
    serverAssist: { review: boolean; room: boolean; roomMoves: number };
    /** 调试模式：开了以后玩家页面底部出现引擎调试面板，并把调试信息发到服务器日志（后台「调试日志」里看）。平时关着 */
    debugMode: boolean;
    /** 引擎记忆表（置换表）大小 MB：多线程版（多半是电脑）、单线程版（多半是手机）。大了深算和接着算更顺，手机给太大会崩 */
    engineMemoryMb: { multi: number; single: number };
    /**
     * 历史对局的整盘分析（在看棋的人手机上算）：每个局面快扫多少步、最长几秒；关键手深算多少步、最长几秒；
     * 分级门槛（损失超过 mistake 算失误、超过 dubious 算疑问手，走了最佳点且比次优高出 goodGap 算好手），最多挑几手关键手
     */
    gameAnalysis: GameAnalysisConfig;
    /**
     * 困难、大师（Rapfi，在房间里玩家的设备上算），和五子棋计算器的设置一一对应：
     * nodes 计算量上限（节点数，0 不限）；maxSeconds 每步最多想几秒；matchSeconds 一盘总共给几秒（0 不限），交给引擎自己分配每步；
     * skill 棋力 %（Rapfi 的棋力限制：低于 100 时少算几层、在前几个好点里随机挑），困难和大师靠它拉开
     */
    strength: Record<StrongBotLevel, { nodes: number; maxSeconds: number; matchSeconds: number; skill: number }>;
    /** 拟人机器人的性格（给以后的匹配用） */
    human: HumanProfile;
  };
  texts: {
    /** 首页标题下面一行 */
    slogan: string;
    watermark: string;
    /** 首页公告弹窗：version 变了就对所有人再弹一次；title 为空则不弹公告，只在第一次来时弹欢迎 */
    announcement: { version: number; title: string; body: string };
  };
  /** 微信小游戏单独的配置，和网页版互不影响 */
  minigame: MinigameConfig;
  /** 网页版功能开关 */
  web: { features: Record<WebFeature, boolean> };
  /** 安卓 App 的最低版本号（build 的 versionCode）：低于它的旧 App 打开就弹不能关的「请更新」；0 = 不强制 */
  app: { minVersion: number };
  /** 掉线与托管 */
  away: AwayConfig;
  /** 玩家自己出题的上限和定期清理 */
  customPuzzle: CustomPuzzleConfig;
  /** 整盘动图每帧停留时间（分段） */
  gif: GifTiming;
  /** 匹配：开不开、用哪种做法 */
  match: MatchConfig;
  /** 金币和体力 */
  economy: EconomyConfig;
  /** 排位防刷；不发给网页 */
  fair: FairConfig;
  /** 素材包（表情 / 道具 / 语音）：后台上传，检查通过才存 */
  packs: PackFile[];
  /** 搅局：开放哪些模式、默认的局时步时、干扰点和 ♥ 的个数、禁点方案 */
  duo: DuoConfig;
  /** 聊天：快捷短语（按显示顺序），每句可以配一段语音 */
  chat: { phrases: QuickPhrase[]; voiceGapSeconds: number };
  /** 朗读：课程和房间聊天念出来用不用 App 里打包的离线语音（模型）；房间聊天朗读默认关 */
  speech: { lesson: boolean; roomChat: boolean };
  /** 开局音效：准备后的倒计时每秒一声、开始一声；on 关掉就全部静音，set 选哪一套 */
  startSfx: StartSfxConfig;
  /** 特效总开关：关掉的全站都没有（道具、表情服务端直接拒绝；其他各页面不显示） */
  fx: Record<FxSwitch, boolean>;
  /** 房间底栏：每种状态下按钮的顺序（后台拖动排序） */
  roomBar: Record<BarState, BarItem[]>;
  /**
   * 房间布局（/debug/room 调好后「发布」的）：各区域按钮、开局名和读秒位置。null 用出厂布局。
   * 内容由网页端 roomLayout.ts 解析和兜底，这里只原样存。发布后底栏也以它为准。
   */
  roomLayout: { layout: unknown; opening: unknown } | null;
  /** 简易模式：首页建房、房间页显示什么（见 docs/规划-简易模式.md） */
  simple: SimpleConfig;
  /** 新玩家起好名字后选的两套开关（安静下棋 / 热闹娱乐） */
  pickPresets: PickPresets;
  /** 完整模式首页：轮播大图、快捷入口、资讯的设置（见 docs/规划-首页推广位.md） */
  home: HomeConfig;
  /** 安卓 App 的开屏 */
  splash: SplashConfig;
}

export type BalancedCounts = Record<'freestyle' | 'renju', { 3: number; 5: number }>;
export type EdgePoints = Record<'freestyle' | 'renju', Point[]>;

/** 一个点和它以天元为中心的 8 个对称点（去重） */
export function symmetricPoints(p: Point): Point[] {
  const a = p.x - 7, b = p.y - 7;
  const out: Point[] = [];
  for (const [x, y] of [[a, b], [-b, a], [-a, -b], [b, -a], [-a, b], [a, -b], [b, a], [-b, -a]] as const) {
    if (!out.some((q) => q.x === x + 7 && q.y === y + 7)) out.push({ x: x + 7, y: y + 7 });
  }
  return out;
}

const expandEdge = (coords: string[]): Point[] => {
  const out: Point[] = [];
  for (const c of coords) for (const p of symmetricPoints(parseCoord(c)!)) if (!out.some((q) => q.x === p.x && q.y === p.y)) out.push(p);
  return out;
};

/**
 * 出厂的边角点（Rapfi 和《五子棋边角开局定式》算出黑胜率在 50% 上下的点，见 renju-library 棋谱/边角开局平衡点.md）：
 * 无禁 H2 G2 F2 D3 一组 28 点，有禁 H3 G3 F3 D4 一组 24 点。
 */
export const DEFAULT_EDGE_POINTS: EdgePoints = {
  freestyle: expandEdge(['H2', 'G2', 'F2', 'D3']),
  renju: expandEdge(['H3', 'G3', 'F3', 'D4']),
};

/** 清理边角点：只留棋盘内的整数点，去重；不是数组就用出厂的 */
export function fixEdgePoints(raw: unknown): EdgePoints {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<'freestyle' | 'renju', unknown>>;
  const one = (v: unknown, d: Point[]): Point[] => {
    if (!Array.isArray(v)) return d.map((p) => ({ ...p }));
    const out: Point[] = [];
    for (const p of v) {
      const x = (p as Point)?.x, y = (p as Point)?.y;
      if (inBoard(x, y) && !out.some((q) => q.x === x && q.y === y)) out.push({ x, y });
    }
    return out;
  };
  return { freestyle: one(r.freestyle, DEFAULT_EDGE_POINTS.freestyle), renju: one(r.renju, DEFAULT_EDGE_POINTS.renju) };
}

/** 简易模式建房的一个页签：名字（「经典模式」）、每队几人、默认每方几分钟（规则一律无禁手） */
export interface SimpleTab {
  name: string;
  teamSize: number;
  minutes: number;
}

export const SIMPLE_TAB_NAME_MAX = 6;
/** 页签没起名字时的叫法 */
export function simpleTabName(teamSize: number): string {
  return teamSize === 1 ? '经典模式' : teamSize === 2 ? '双人组队' : `${teamSize}v${teamSize}`;
}

/** 简易模式建房和房间里的默认值（规则固定无禁手） */
export interface SimpleDefaults {
  /** 每步时间（秒），0 = 不限 */
  moveSeconds: number;
  /** 房主执子（简易模式没有随机） */
  hostColor: 'black' | 'white';
  /** 每局每队悔棋次数，0 = 不能悔棋 */
  undoLimit: number;
  /** 全员准备后几秒开局 */
  startCountdown: number;
  /** 改规则投票时限（秒） */
  voteSeconds: number;
  chatMode: ChatMode;
}

/** 简易模式房间设置菜单：显示哪些项（按完整模式菜单的顺序），各项的默认值 */
export interface SimpleMenu {
  show: PrefKey[];
  values: PrefValues;
}

export interface SimpleConfig {
  /** 新来的人默认用简易模式 */
  defaultOn: boolean;
  /** 简易模式显示新手指引 */
  guide: boolean;
  /** 建房页签（按显示顺序） */
  tabs: SimpleTab[];
  /** 每方时间档位（分钟，按显示顺序） */
  minutes: number[];
  /** 每步时间档位（秒，0 = 不限，按显示顺序） */
  moveSeconds: number[];
  defaults: SimpleDefaults;
  menu: SimpleMenu;
  /** 简易模式的房间布局（调试台发布的），null 用出厂布局 */
  roomLayout: { layout: unknown; opening: unknown } | null;
}

export const DEFAULT_SIMPLE_CONFIG: SimpleConfig = {
  defaultOn: false,
  guide: false,
  tabs: [
    { name: '经典模式', teamSize: 1, minutes: 10 },
    { name: '双人组队', teamSize: 2, minutes: 10 },
  ],
  minutes: [5, 10, 20, 30],
  moveSeconds: [0, 30, 60, 120],
  defaults: { moveSeconds: 0, hostColor: 'black', undoLimit: 3, startCountdown: 3, voteSeconds: 10, chatMode: 'single' },
  menu: {
    show: ['mode', 'numbers', 'oneTap', 'sound', 'blocked'],
    values: { skin: 'pine', numbers: false, coords: false, hints: false, oneTap: false, sound: true, fxMove: true, fxEmote: true, fxProp: true, voice: true, danmaku: true, result: true, bubble: true, hideSpecChat: false, classicLayout: false },
  },
  roomLayout: null,
};

/** 新玩家选的游玩方式管哪些个人设置 */
export const PICK_PRESET_KEYS = ['fxMove', 'fxEmote', 'fxProp', 'voice', 'danmaku', 'result', 'bubble', 'hideSpecChat'] as const satisfies readonly PrefSwitch[];
export type PickPresetKey = (typeof PICK_PRESET_KEYS)[number];
export type PickPreset = Record<PickPresetKey, boolean>;
export interface PickPresets {
  quiet: PickPreset;
  lively: PickPreset;
}

export const DEFAULT_PICK_PRESETS: PickPresets = {
  quiet: { fxMove: false, fxEmote: false, fxProp: false, voice: false, danmaku: false, result: false, bubble: false, hideSpecChat: true },
  lively: { fxMove: true, fxEmote: true, fxProp: true, voice: true, danmaku: true, result: true, bubble: true, hideSpecChat: false },
};

/** 补齐两套开关：没写的、写错的用出厂值 */
export function fixPickPresets(raw: unknown): PickPresets {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const one = (which: keyof PickPresets): PickPreset => {
    const src = (r[which] && typeof r[which] === 'object' ? r[which] : {}) as Record<string, unknown>;
    const out = { ...DEFAULT_PICK_PRESETS[which] };
    for (const k of PICK_PRESET_KEYS) if (typeof src[k] === 'boolean') out[k] = src[k];
    return out;
  };
  return { quiet: one('quiet'), lively: one('lively') };
}

/** 建房的一个预设：名字、规则（SiteRule 的 key）、局时（分）、步时（秒，0 不限）、每步加时（秒） */
export interface CreatePreset {
  name: string;
  ruleKey: string;
  minutes: number;
  moveSeconds: number;
  incrementSeconds: number;
}

export const CREATE_PRESET_MAX = 8;
export const CREATE_PRESET_NAME_MAX = 8;

export const DEFAULT_CREATE_PRESETS: CreatePreset[] = [
  { name: '无禁快棋', ruleKey: 'freestyle', minutes: 5, moveSeconds: 30, incrementSeconds: 3 },
  { name: '有禁快棋', ruleKey: 'renju', minutes: 5, moveSeconds: 30, incrementSeconds: 3 },
  { name: '有禁慢棋', ruleKey: 'renju', minutes: 20, moveSeconds: 90, incrementSeconds: 10 },
];

/** 预设列表：旧配置没有就用出厂的；格式不对的那条丢掉 */
export function fixCreatePresets(raw: unknown): CreatePreset[] {
  if (!Array.isArray(raw)) return DEFAULT_CREATE_PRESETS.map((p) => ({ ...p }));
  const int = (v: unknown, lo: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= MAX_CLOCK_VALUE;
  return raw
    .filter((p): p is CreatePreset => !!p && typeof p === 'object' && typeof p.name === 'string' && typeof p.ruleKey === 'string' && int(p.minutes, 1) && int(p.moveSeconds, 0) && int(p.incrementSeconds, 0))
    .slice(0, CREATE_PRESET_MAX)
    .map((p) => ({ name: p.name, ruleKey: p.ruleKey, minutes: p.minutes, moveSeconds: p.moveSeconds, incrementSeconds: p.incrementSeconds }));
}

/** 补齐简易模式配置：缺的字段用出厂值 */
export function fixSimpleConfig(raw: unknown): SimpleConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SimpleConfig>;
  const d = DEFAULT_SIMPLE_CONFIG;
  const layout = r.roomLayout && typeof r.roomLayout === 'object' ? r.roomLayout : null;
  const list = <T,>(v: unknown, def: T[]): T[] => [...(Array.isArray(v) && v.length ? (v as T[]) : def)];
  const menu = (r.menu && typeof r.menu === 'object' ? r.menu : {}) as Partial<SimpleMenu>;
  return {
    defaultOn: typeof r.defaultOn === 'boolean' ? r.defaultOn : d.defaultOn,
    guide: typeof r.guide === 'boolean' ? r.guide : d.guide,
    tabs: list<SimpleTab>(r.tabs, d.tabs).map((t) => ({ name: typeof t.name === 'string' && t.name.trim() ? t.name.trim().slice(0, SIMPLE_TAB_NAME_MAX) : simpleTabName(t.teamSize), teamSize: t.teamSize, minutes: t.minutes })),
    minutes: list(r.minutes, d.minutes),
    moveSeconds: list(r.moveSeconds, d.moveSeconds),
    defaults: (() => {
      const v = { ...d.defaults, ...(r.defaults && typeof r.defaults === 'object' ? r.defaults : {}) };
      return { ...v, hostColor: v.hostColor === 'white' ? 'white' : 'black' };
    })(),
    menu: {
      show: Array.isArray(menu.show) ? PREF_ITEMS.map((x) => x.key).filter((k) => (menu.show as string[]).includes(k)) : [...d.menu.show],
      values: fixPrefValues(menu.values, d.menu.values),
    },
    roomLayout: layout ? { layout: layout.layout ?? null, opening: layout.opening ?? null } : null,
  };
}

/**
 * 个人设置菜单（齿轮）里的项，按菜单里的顺序。group：main 一级菜单，board「棋盘与界面」，fx「特效与聊天」。
 * 简易模式显示哪些、默认值是什么在后台配（SimpleConfig.menu）；完整模式全显示，默认值看 site.defaults。
 */
export const PREF_ITEMS = [
  { key: 'mode', name: '切换模式', group: 'main' },
  { key: 'skin', name: '棋盘主题', group: 'board' },
  { key: 'numbers', name: '显示棋子序号', group: 'board' },
  { key: 'coords', name: '显示棋盘坐标', group: 'board' },
  { key: 'hints', name: '显示禁手点', group: 'board' },
  { key: 'oneTap', name: '单机落子（点一下直接落子）', group: 'board' },
  { key: 'fxMove', name: '落子特效', group: 'fx' },
  { key: 'fxEmote', name: '表情特效', group: 'fx' },
  { key: 'fxProp', name: '道具特效', group: 'fx' },
  { key: 'voice', name: '快捷语语音', group: 'fx' },
  { key: 'danmaku', name: '观众弹幕', group: 'fx' },
  { key: 'result', name: '结算动画', group: 'fx' },
  { key: 'bubble', name: '聊天气泡', group: 'fx' },
  { key: 'hideSpecChat', name: '对局中屏蔽观众聊天', group: 'fx' },
  { key: 'classicLayout', name: '经典布局（座位在队伍框里）', group: 'board' },
  { key: 'sound', name: '声音', group: 'main' },
  { key: 'blocked', name: '屏蔽的人', group: 'main' },
] as const;
export type PrefKey = (typeof PREF_ITEMS)[number]['key'];
/** 有值的设置项（切换模式、屏蔽的人只是入口，没有值） */
export type PrefSwitch = Exclude<PrefKey, 'mode' | 'blocked' | 'skin'>;
export type PrefValues = { skin: BoardSkinId } & Record<PrefSwitch, boolean>;
export const PREF_SWITCHES = PREF_ITEMS.map((x) => x.key).filter((k): k is PrefSwitch => k !== 'mode' && k !== 'blocked' && k !== 'skin');

function fixPrefValues(raw: unknown, def: PrefValues): PrefValues {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: PrefValues = { ...def };
  if (typeof r.skin === 'string' && r.skin in BOARD_SKINS) out.skin = r.skin as BoardSkinId;
  for (const k of PREF_SWITCHES) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  return out;
}

/** 完整模式的个人设置默认值（来自 site.defaults） */
export function fullPrefValues(site: SiteConfig): PrefValues {
  const d = site.defaults;
  return { ...d.view, numbers: d.showNumbers, coords: d.showCoords, hints: d.forbiddenHints, sound: d.sound };
}

/** 棋盘主题 */
export const BOARD_SKINS = { pine: '暖木', jade: '青瓷', sunset: '丹霞', midnight: '星夜' } as const;
export type BoardSkinId = keyof typeof BOARD_SKINS;

/** 玩家个人设置里的开关（齿轮菜单），后台可以定新用户的默认值 */
export const VIEW_DEFAULT_SWITCHES = {
  oneTap: '单机落子（点一下直接落子）',
  fxMove: '落子特效',
  fxEmote: '表情特效',
  fxProp: '道具特效',
  voice: '快捷语语音',
  danmaku: '观众弹幕',
  result: '结算动画',
  bubble: '聊天气泡',
  hideSpecChat: '对局中屏蔽观众聊天',
  /** 经典布局：座位放在上下两个队伍框里；关着就是四角头像布局 */
  classicLayout: '经典布局（座位在队伍框里）',
} as const;
export type ViewDefaultSwitch = keyof typeof VIEW_DEFAULT_SWITCHES;
export type ViewDefaults = { skin: BoardSkinId } & Record<ViewDefaultSwitch, boolean>;
export const DEFAULT_VIEW_DEFAULTS: ViewDefaults = {
  skin: 'pine',
  oneTap: false,
  fxMove: true,
  fxEmote: true,
  fxProp: true,
  voice: true,
  danmaku: true,
  result: true,
  bubble: true,
  hideSpecChat: false,
  classicLayout: false,
};

/** 补齐、清理个人设置默认值：不认识的字段丢掉，缺的用出厂值 */
export function fixViewDefaults(raw: unknown): ViewDefaults {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: ViewDefaults = { ...DEFAULT_VIEW_DEFAULTS };
  if (typeof r.skin === 'string' && r.skin in BOARD_SKINS) out.skin = r.skin as BoardSkinId;
  for (const k of Object.keys(VIEW_DEFAULT_SWITCHES) as ViewDefaultSwitch[]) if (typeof r[k] === 'boolean') out[k] = r[k] as boolean;
  return out;
}

/**
 * 房间底栏：每种状态能出现哪些按钮、默认顺序。后台只能拖动调顺序，不能增删（某个按钮这时用不了就自动不显示）。
 * 房间里按顺序从左往右放：大按钮固定宽度，图标按钮放在剩下的位置；一行放不下的收进「更多」，没有收进去的就不显示「更多」。
 */
export const BAR_STATES = {
  seat: '开局前 · 座位上',
  seatReview: '开局前 · 座位上看棋盘',
  preWatch: '开局前 · 观众',
  watchReview: '开局前 · 观众看棋盘',
  play: '对局中 · 选手',
  watch: '对局中 · 观众',
} as const;
export type BarState = keyof typeof BAR_STATES;

export const BAR_ITEMS = {
  chat: { name: '聊天', big: false },
  hist: { name: '历史对局', big: false },
  guide: { name: '新手指引', big: false },
  auto: { name: '托管', big: false },
  reset: { name: '回到终局', big: false },
  view: { name: '查看棋盘', big: true },
  unreview: { name: '显示规则', big: true },
  bwd: { name: '后退', big: true },
  fwd: { name: '前进', big: true },
  rules: { name: '想换规则', big: true },
  undo: { name: '悔棋', big: true },
  resign: { name: '认输', big: true },
  draw: { name: '求和', big: true },
} as const;
export type BarItem = keyof typeof BAR_ITEMS;

export const DEFAULT_ROOM_BAR: Record<BarState, BarItem[]> = {
  seat: ['chat', 'rules', 'hist'],
  seatReview: ['chat', 'unreview', 'bwd', 'fwd', 'reset', 'hist'],
  preWatch: ['chat', 'hist'],
  watchReview: ['chat', 'unreview', 'hist'],
  play: ['chat', 'undo', 'resign', 'draw', 'hist', 'auto'],
  watch: ['chat', 'hist'],
};

/** 补齐、清理底栏顺序：每种状态只留它能用的按钮，去重，漏掉的按出厂顺序补在后面 */
export function fixRoomBar(raw: unknown): Record<BarState, BarItem[]> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = {} as Record<BarState, BarItem[]>;
  for (const st of Object.keys(BAR_STATES) as BarState[]) {
    const allowed = DEFAULT_ROOM_BAR[st];
    const got = Array.isArray(r[st]) ? (r[st] as unknown[]) : [];
    const list: BarItem[] = [];
    for (const k of got) if (typeof k === 'string' && (allowed as string[]).includes(k) && !list.includes(k as BarItem)) list.push(k as BarItem);
    for (const k of allowed) if (!list.includes(k)) list.push(k);
    out[st] = list;
  }
  return out;
}

/** 特效与聊天显示的开关：后台总开关、玩家自己的开关都用这几项 */
export const FX_SWITCHES = {
  move: '落子特效',
  emote: '表情',
  prop: '道具',
  voice: '快捷语语音',
  danmaku: '观众弹幕',
  result: '结算动画',
  bubble: '聊天气泡',
} as const;
export type FxSwitch = keyof typeof FX_SWITCHES;

/** 规则分类 */
export interface RuleGroupItem {
  /** 规则里引用的 key（1–10 字，不改） */
  key: string;
  /** 显示的名字（1–10 字） */
  name: string;
}

/** 开局方式：建房规则的第二层 */
export interface OpeningMethodItem {
  /** 规则里引用的 key（不改） */
  key: string;
  /** 三层规则里第二个框显示的名字（1–10 字） */
  name: string;
  /** 第三个框的标签（最多 6 字，可空） */
  sub: string;
}

export const DEFAULT_OPENING_METHODS: OpeningMethodItem[] = [
  { key: 'free', name: '自由', sub: '' },
  { key: 'random', name: 'AI 随机', sub: '手数' },
  { key: 'edge', name: '边角', sub: '' },
  { key: 'pick', name: '指定', sub: '' },
  { key: 'match', name: '比赛规则', sub: '比赛' },
  { key: 'reverse', name: '反向五子棋', sub: '' },
  { key: 'six', name: '连六', sub: '' },
];

/** 出厂的规则分类 */
export const DEFAULT_RULE_GROUPS: RuleGroupItem[] = [
  { key: '无禁手', name: '无禁手' },
  { key: '有禁手', name: '有禁手' },
  { key: '趣味', name: '趣味玩法' },
];

/** 语音包的默认分类（直接展开的一类） */
export const COMMON_PHRASE_GROUP = '常用';

export interface QuickPhrase {
  /** 快捷语原文（1–20 字） */
  text: string;
  /** 语音包分类；没有就是“常用”（直接展开），其他分类收在二级菜单里 */
  group?: string;
  /** 语音文件名（见 VOICE_FILE_RE）；没有就不出声 */
  voice?: string;
}

/** 快捷短语最多几句、每句最多几个字 */
export const MAX_QUICK_PHRASES = 20;
export const MAX_QUICK_PHRASE_LEN = 20;

export interface AwayConfig {
  /** 不在对局中：座位上的人掉线多少秒后回到观战席 */
  seatSeconds: number;
  /** 掉线多少秒后移出房间（从掉线时算起；对局中的棋手不移出） */
  leaveSeconds: number;
  /** 对局中掉线多少秒后机器人托管（只在本队不止一人时）；轮到他走而步时更短时，快超时就提前托管 */
  autoSeconds: number;
  /** 掉线托管的机器人难度 */
  autoLevel: BotLevel;
  /** 允许对局中自己点“托管” */
  manual: boolean;
  manualLevel: BotLevel;
  /** 高级托管（更强的机器人）：暂不对外，开了才显示 */
  premium: boolean;
  premiumLevel: BotLevel;
  /** 步时不限的对局：一队的真人都掉线多少秒判负 */
  unlimitedLoseSeconds: number;
}

/** 网页版的功能开关（后台“功能开关”里配置；关掉的入口不显示） */
export const WEB_FEATURES = {
  learn: '首页“学习”',
  learnKifu: '学习：“我的谱”',
  learnNotes: '学习：看谱时显示谱的批注',
  login: '绑定邮箱、换设备登录（先在后台「配置 → 发件邮箱」配好）',
  study: '练习页“复盘推演”入口',
  endgame: '练习页“残局挑战”入口',
  plaza: '练习页“题目广场”',
  enginePreloadMetered: '用流量或开了省流量时也提前下载 AI 引擎（关着：这时用到 AI 才下）',
  studyBans: '复盘推演“禁点”（打开后，在哪台设备的意见反馈里输入“禁点模式”，那台才有）',
} as const;
export type WebFeature = keyof typeof WEB_FEATURES;
/** 练习页的入口开关，放在后台「首页」里配，其余在「功能开关」 */
export const PRACTICE_ENTRIES: readonly WebFeature[] = ['study', 'endgame', 'plaza'];

/** 小游戏首页的功能入口 */
export const MINIGAME_ENTRIES = { vsBot: '人机对战', puzzles: '残局挑战', study: '棋谱学习', rank: '排行榜', rules: '规则说明' } as const;
export type MinigameEntry = keyof typeof MINIGAME_ENTRIES;

export interface MinigameConfig {
  /** 首页入口开关；关掉的入口不显示 */
  entries: Record<MinigameEntry, boolean>;
  /** 小游戏里能选的规则（规则 key）；和网页版的“启用”分开 */
  rules: string[];
  /** 小游戏里能加的机器人难度 */
  botLevels: BotLevel[];
}

/** 规则列表的数据版本（见 SiteConfig.rulesVersion） */
export const RULES_VERSION = 2;

const BASE_RULES: Omit<SiteRule, 'method' | 'level'>[] = RULE_CHOICES.map((c) => ({
  key: c.key,
  group: c.group,
  name: c.name,
  rule: c.rule,
  opening: c.opening,
  desc: c.desc,
  // 趣味规则网页版默认不开，后台可以打开
  enabled: c.group !== '趣味',
  steps: RULE_STEPS[c.key] ?? [],
  stepsVersion: RULE_STEPS_VERSION[c.key] ?? 1,
  showForbidden: c.rule === 'renju',
}));

/** 规则没填开局方式就按开局流程归类（趣味规则各自一类），没填层级就按同一分类同一方式下的条数定；规则用到的开局方式表里没有就补上 */
export function fillMethods(rules: SiteRule[], methods: OpeningMethodItem[]): { rules: SiteRule[]; methods: OpeningMethodItem[] } {
  const filled = rules.map((r) => (typeof r.method === 'string' && r.method ? r : { ...r, method: r.duo ? 'duo' : getRule(r.rule).strongEngine ? openingMethod(r.opening) : r.key }));
  const outMethods = methods.map((m) => ({ ...m }));
  for (const r of filled) if (!r.duo && !outMethods.some((m) => m.key === r.method)) outMethods.push({ key: r.method, name: r.name, sub: '' });
  const out = filled.map((r) => (r.level === 2 || r.level === 3 ? r : { ...r, level: (filled.filter((x) => x.group === r.group && x.method === r.method).length === 1 ? 2 : 3) as 2 | 3 }));
  return { rules: out, methods: outMethods };
}

/** 读入后台存的开局方式表：没有或格式不对就用出厂的 */
export function fixOpeningMethods(raw: unknown): OpeningMethodItem[] {
  const list = Array.isArray(raw) ? (raw as OpeningMethodItem[]).filter((m) => m && typeof m.key === 'string' && typeof m.name === 'string') : [];
  return list.length ? list.map((m) => ({ key: m.key, name: m.name, sub: typeof m.sub === 'string' ? m.sub : '' })) : structuredClone(DEFAULT_OPENING_METHODS);
}

const DEFAULT_FILLED = fillMethods(BASE_RULES as SiteRule[], DEFAULT_OPENING_METHODS);

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  openingLabels: [...STANDARD_OPENING_LABELS, ...YAODAO_OPENING_LABELS],
  openingLabelsVersion: 5,
  openingGrades: DEFAULT_OPENING_GRADES,
  rulesVersion: RULES_VERSION,
  balancedWinrate: { min: 0.46, max: 0.54 },
  rules: DEFAULT_FILLED.rules,
  openingMethods: DEFAULT_FILLED.methods,
  ruleGroups: DEFAULT_RULE_GROUPS,
  defaults: {
    teamSizes: [1, 1],
    ruleKey: 'freestyle',
    hostColor: 'random',
    minutes: 10,
    moveSeconds: 60,
    incrementSeconds: 5,
    undoLimit: 3,
    chatMode: 'single',
    autoStartInvite: true,
    startCountdown: 3,
    voteSeconds: 10,
    presets: DEFAULT_CREATE_PRESETS,
    forbiddenHints: true,
    showNumbers: true,
    showCoords: true,
    sound: true,
    view: DEFAULT_VIEW_DEFAULTS,
  },
  options: {
    minutes: [3, 5, 10, 15, 20, 30],
    moveSeconds: [15, 30, 45, 60, 90, 120],
    incrementSeconds: [0, 2, 3, 5, 10],
    maxTeamSize: 4,
    maxUndo: 9,
    roomIdleMinutes: 60,
    posterThemes: ['棋盘木色', '墨夜金', '极简黑白', '松石绿'],
  },
  bots: {
    levels: [...BOT_LEVELS],
    defaultLevel: 2,
    analysis: true,
    minMoveMs: 2200,
    analysisNodes: 2_000_000,
    analysisMaxSeconds: 10,
    analysisNbest: 3,
    serverAssist: { review: false, room: false, roomMoves: 0 },
    debugMode: false,
    engineMemoryMb: { multi: 256, single: 64 },
    // 快扫 10 万步：电脑上约 1 秒，手机约 1–3 秒；关键手深算 100 万步，电脑约 10 秒
    gameAnalysis: { scanNodes: 100_000, scanMaxSeconds: 5, deepNodes: 1_000_000, deepMaxSeconds: 30, mistake: 0.2, dubious: 0.1, goodGap: 0.15, keyMoves: 5 },
    // 按原来服务器上的 0.2 秒、5 秒换算成原生 Rapfi 的节点数
    // 照五子棋计算器：困难 = 快棋（每步 7 秒、一盘 3 分钟），大师 = 慢棋（一盘 15 分钟），都不限计算量；大师每步最长收到 15 秒，实时对局等久了难受
    strength: { 4: { nodes: 0, maxSeconds: 7, matchSeconds: 180, skill: 80 }, 5: { nodes: 0, maxSeconds: 15, matchSeconds: 900, skill: 100 } },
    human: DEFAULT_HUMAN_PROFILE,
  },
  minigame: {
    entries: { vsBot: true, puzzles: false, study: false, rank: false, rules: true },
    rules: RULE_CHOICES.map((c) => c.key),
    botLevels: [1, 2, 3, 4],
  },
  web: { features: { learn: true, learnKifu: false, learnNotes: false, login: false, study: true, endgame: true, plaza: true, studyBans: false, enginePreloadMetered: false } },
  app: { minVersion: 0 },
  chat: { phrases: QUICK_PHRASES.map((text) => ({ text })), voiceGapSeconds: 10 },
  packs: [],
  speech: { lesson: true, roomChat: false },
  startSfx: DEFAULT_START_SFX,
  fx: { move: true, emote: true, prop: true, voice: true, danmaku: true, result: true, bubble: true },
  roomBar: DEFAULT_ROOM_BAR,
  roomLayout: null,
  simple: DEFAULT_SIMPLE_CONFIG,
  pickPresets: DEFAULT_PICK_PRESETS,
  edgePoints: DEFAULT_EDGE_POINTS,
  home: DEFAULT_HOME_CONFIG,
  splash: normalizeSplash(undefined),
  away: { seatSeconds: 60, leaveSeconds: 120, autoSeconds: 60, autoLevel: 3, manual: true, manualLevel: 3, premium: false, premiumLevel: 5, unlimitedLoseSeconds: 60 },
  customPuzzle: DEFAULT_CUSTOM_PUZZLE_CONFIG,
  gif: DEFAULT_GIF_TIMING,
  match: DEFAULT_MATCH_CONFIG,
  economy: DEFAULT_ECONOMY_CONFIG,
  fair: DEFAULT_FAIR_CONFIG,
  duo: DEFAULT_DUO_CONFIG,
  texts: {
    slogan: '点开链接就能下，多人组队也行',
    watermark: '赫兹出品 · 必属精品',
    announcement: {
      version: 1,
      title: '欢迎来到群弈五子棋',
      body: '和朋友联机下五子棋：建个房间把链接发出去，对方点开就能坐下。\n支持禁手和多种开局规则、多人组队、加 AI、观战和复盘。',
    },
  },
};

/** 旧配置里的开局标注：占位介绍换成现在的默认介绍；版本 1 补上四种妖刀（之后删了就不再加） */
function upgradeOpeningLabels(list: OpeningLabel[], version: number): OpeningLabel[] {
  const out = list.map((x) => {
    const def = STANDARD_OPENING_LABELS.find((y) => y.id === x.id);
    return def && (!x.intro || PLACEHOLDER_OPENING_INTRO.test(x.intro)) ? { ...x, intro: def.intro } : def && version < 5 ? { ...x, intro: dropOldVerdict(x.intro, def.intro) } : x;
  });
  if (version < 2) for (const y of YAODAO_OPENING_LABELS) if (!out.some((x) => x.id === y.id)) out.push(structuredClone(y));
  // 版本 3：标准开局黑 1 不在天元也识别（后台“标准开局”的总开关，可以再关掉）
  // 版本 4：标准开局默认显示开局知识库（后台每个开局可关）
  // 版本 5：没改过的默认介绍去掉胜负评价（上面）
  return out.map((x) => (x.kind !== 'standard' ? x : { ...x, ...(version < 3 ? { anywhere: true } : {}), ...(version < 4 ? { book: true } : {}) }));
}

/** 补齐旧版本存下的配置里缺少的字段（按层合并，数组整体替换）。 */
export function normalizeSiteConfig(raw: unknown): SiteConfig {
  const d = DEFAULT_SITE_CONFIG;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SiteConfig>;
  const out: SiteConfig = {
    openingLabels: Array.isArray(r.openingLabels) ? upgradeOpeningLabels(r.openingLabels, r.openingLabelsVersion ?? 1) : d.openingLabels,
    openingLabelsVersion: 5,
    openingGrades: Array.isArray(r.openingGrades) && r.openingGrades.length ? r.openingGrades : d.openingGrades,
    balancedWinrate: { ...d.balancedWinrate, ...r.balancedWinrate },
    rulesVersion: RULES_VERSION,
    rules: fixRules(r.rules, r.rulesVersion),
    ruleGroups: [],
    openingMethods: [],
    defaults: { ...d.defaults, ...r.defaults, presets: fixCreatePresets(r.defaults?.presets), view: fixViewDefaults(r.defaults?.view) },
    options: { ...d.options, ...r.options },
    bots: { ...d.bots, ...r.bots, gameAnalysis: { ...d.bots.gameAnalysis, ...r.bots?.gameAnalysis }, engineMemoryMb: { ...d.bots.engineMemoryMb, ...r.bots?.engineMemoryMb }, strength: { 4: { ...d.bots.strength[4], ...r.bots?.strength?.[4] }, 5: { ...d.bots.strength[5], ...r.bots?.strength?.[5] } }, human: { ...d.bots.human, ...r.bots?.human } },
    texts: { ...d.texts, ...r.texts, announcement: { ...d.texts.announcement, ...r.texts?.announcement } },
    minigame: {
      ...d.minigame,
      ...r.minigame,
      entries: { ...d.minigame.entries, ...r.minigame?.entries },
    },
    web: { features: { ...d.web.features, ...r.web?.features } },
    app: { minVersion: typeof r.app?.minVersion === 'number' && r.app.minVersion >= 0 ? Math.floor(r.app.minVersion) : d.app.minVersion },
    away: { ...d.away, ...r.away },
    customPuzzle: { ...d.customPuzzle, ...r.customPuzzle },
    gif: normalizeGifTiming(r.gif),
    match: normalizeMatch(r.match),
    economy: normalizeEconomy(r.economy),
    fair: normalizeFair(r.fair),
    packs: normalizePacks(r.packs),
    duo: fixDuoConfig(r.duo),
    chat: { phrases: Array.isArray(r.chat?.phrases) ? r.chat.phrases : d.chat.phrases, voiceGapSeconds: r.chat?.voiceGapSeconds ?? d.chat.voiceGapSeconds },
    startSfx: fixStartSfx(r.startSfx),
    speech: { lesson: typeof r.speech?.lesson === 'boolean' ? r.speech.lesson : d.speech.lesson, roomChat: typeof r.speech?.roomChat === 'boolean' ? r.speech.roomChat : d.speech.roomChat },
    fx: { ...d.fx, ...r.fx },
    roomBar: fixRoomBar(r.roomBar),
    roomLayout: r.roomLayout && typeof r.roomLayout === 'object' ? { layout: r.roomLayout.layout ?? null, opening: r.roomLayout.opening ?? null } : null,
    simple: fixSimpleConfig(r.simple),
    pickPresets: fixPickPresets(r.pickPresets),
    edgePoints: fixEdgePoints(r.edgePoints),
    home: normalizeHome(r.home),
    splash: normalizeSplash(r.splash),
  };
  out.ruleGroups = fixRuleGroups(r.ruleGroups, out.rules);
  const filled = fillMethods(out.rules, fixOpeningMethods(r.openingMethods));
  out.rules = filled.rules;
  out.openingMethods = filled.methods;
  return out;
}

/** 规则分类：旧配置没有就用出厂的；规则用到但列表里没有的分类补在后面 */
export function fixRuleGroups(list: RuleGroupItem[] | undefined, rules: SiteRule[]): RuleGroupItem[] {
  const base = Array.isArray(list) && list.length ? list.filter((g) => g && typeof g.key === 'string' && typeof g.name === 'string') : DEFAULT_RULE_GROUPS;
  const out = base.map((g) => ({ key: g.key, name: g.name }));
  for (const r of rules) if (!out.some((g) => g.key === r.group)) out.push(DEFAULT_RULE_GROUPS.find((g) => g.key === r.group) ?? { key: r.group, name: r.group });
  return out;
}

/** 分类显示的名字 */
export function ruleGroupName(site: SiteConfig, key: string): string {
  return site.ruleGroups.find((g) => g.key === key)?.name ?? key;
}

/** 有规则的分类（按后台顺序），每类带上它的规则 */
export function groupedRules(site: SiteConfig, rules: SiteRule[]): { key: string; name: string; rules: SiteRule[] }[] {
  return site.ruleGroups.map((g) => ({ ...g, rules: rules.filter((r) => r.group === g.key) })).filter((g) => g.rules.length > 0);
}


/** 步时的说法：0 是不限，其余同 shortDuration */
export function stepLabel(seconds: number): string {
  return seconds ? shortDuration(seconds) : '不限';
}

/** 一个时长（秒）的短写法：90 → 1分30秒、60 → 1分、30 → 30秒 */
export function shortDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (!m) return `${s}秒`;
  return s ? `${m}分${s}秒` : `${m}分`;
}

/** 建房和房间设置里能选的规则：启用的；平衡开局库里没有对应手数的开局时不列 AI 随机，没标边角点时不列边角 */
export function selectableRules(site: SiteConfig): SiteRule[] {
  return site.rules.filter((r) => r.enabled && ruleReady(site, r));
}

/** 这条规则现在能不能开局：AI 随机要库里有、边角要标了点 */
export function ruleReady(site: SiteConfig, r: { rule: RuleId; opening: OpeningId }): boolean {
  const lib = r.rule === 'renju' ? 'renju' : 'freestyle';
  const n = randomMoves(r.opening);
  if (n && site.balancedCounts) return site.balancedCounts[lib][n as 3 | 5] > 0;
  if (r.opening === 'edge') return site.edgePoints[lib].length > 0;
  return true;
}


/** 读入后台存的规则：旧版本换成出厂的（同 key 的名字、说明、启用、图解照旧）；开局方式不认识的丢掉 */
function fixRules(raw: unknown, version: number | undefined): SiteRule[] {
  const d = DEFAULT_SITE_CONFIG.rules;
  if (!Array.isArray(raw) || !raw.length) return structuredClone(d);
  const saved = (raw as SiteRule[]).filter((x) => x && typeof x.key === 'string');
  const merge = (x: SiteRule): SiteRule => {
    const def = d.find((y) => y.key === x.key);
    return upgradeSteps({ ...def, ...x } as SiteRule, x.stepsVersion, def);
  };
  if ((version ?? 1) < RULES_VERSION) {
    return d.map((def) => {
      const old = saved.find((x) => x.key === def.key);
      return old ? merge({ ...def, name: old.name, desc: old.desc, enabled: old.enabled, steps: old.steps, stepsVersion: old.stepsVersion }) : structuredClone(def);
    });
  }
  return saved.filter((x) => OPENINGS_KNOWN.has(x.opening)).map(merge);
}
const OPENINGS_KNOWN = new Set<string>(RULE_CHOICES.map((c) => c.opening));

/** 规则选择的第二层：一个分组里的开局方式（按开局方式表的顺序），每种带上它的规则 */
export interface RuleMethod {
  key: string;
  /** 第二个框显示的名字：只有一条两层规则时是它的名称，否则是开局方式的名字 */
  name: string;
  /** 第三个框的标签；开局方式没填时写「玩法」 */
  sub: string;
  rules: SiteRule[];
  /** 要不要显示第三个框 */
  third: boolean;
}

export function ruleMethodKey(r: { method: string; duo?: DuoMode }): string {
  return r.duo ? 'duo' : r.method;
}

/** 双人成棋：按后台开着的模式（和顺序）生成规则，放在趣味里 */
export function duoRules({ modes, texts }: Pick<DuoConfig, 'modes' | 'texts'>): SiteRule[] {
  return modes.map((m) => ({ key: m, group: '趣味', name: DUO_NAMES[m], rule: 'freestyle', opening: 'none', desc: `${duoDesc(texts, m)}。步时是选点、猜点每一步的时间。`, enabled: true, steps: [], showForbidden: false, method: 'duo', level: 3, duo: m }));
}

export function ruleMethods(rules: SiteRule[], methods: OpeningMethodItem[]): RuleMethod[] {
  const index = (k: string) => { const i = methods.findIndex((m) => m.key === k); return i < 0 ? 1e9 : i; };
  const keys = [...new Set(rules.map(ruleMethodKey))].sort((x, y) => index(x) - index(y));
  return keys.map((key) => {
    const rs = rules.filter((r) => ruleMethodKey(r) === key);
    const item = methods.find((m) => m.key === key);
    if (key === 'duo') return { key, name: '双人成棋', sub: '模式', rules: rs, third: rs.length > 1 };
    const single = rs.length === 1 && rs[0]!.level === 2;
    return { key, name: single ? rs[0]!.name : (item?.name ?? rs[0]!.name), sub: item?.sub || '玩法', rules: rs, third: !single };
  });
}

/** 第三个框选项的名字：双人成棋写模式，其余用规则的名称 */
export function ruleOptionName(r: { name: string; duo?: DuoMode }): string {
  return r.duo ? DUO_OPTION_NAMES[r.duo] : r.name;
}

/** 房间设置（规则 + 开局）对应的站点规则；找不到时退回同组合的第一条 */
export function siteRuleOf(site: SiteConfig, c: { rule: RuleId; opening: OpeningId }): SiteRule | undefined {
  return site.rules.find((x) => x.rule === c.rule && x.opening === c.opening);
}

/** 某一端能选的规则：网页版看“启用”，小游戏看 minigame.rules */
export function clientRules(site: SiteConfig, client: 'web' | 'minigame'): SiteRule[] {
  const all = selectableRules({ ...site, rules: site.rules.map((r) => ({ ...r, enabled: true })) });
  return client === 'web' ? all.filter((r) => r.enabled) : all.filter((r) => site.minigame.rules.includes(r.key));
}

/** 后台存的规则图解比出厂旧：换成出厂的图解和一句话说明 */
function upgradeSteps(r: SiteRule, saved: number | undefined, def: SiteRule | undefined): SiteRule {
  if (!def || (saved ?? 1) >= (def.stepsVersion ?? 1)) return r;
  return { ...r, steps: def.steps, desc: def.desc, stepsVersion: def.stepsVersion };
}
