import type { ConfigPatch, GameConfig, TeamId } from './config.ts';
import type { GameResult, PlacedMove, Roster, Turn } from './game.ts';
import type { Point, Stone } from './board.ts';
import type { DuoBanView, DuoMode, DuoStats, DuoView } from './duo/index.ts';
import type { Position } from './position.ts';
import type { RuleId } from './rules/index.ts';
import type { ChatChannel, ChatMessage } from './chat.ts';
import type { OpeningId } from './config.ts';
import type { BotLevel } from './bot.ts';
import type { HumanProfile } from './human.ts';
import type { RoomMatchView } from './match.ts';
import type { OpeningAction, OpeningErrorCode } from './opening.ts';

/**
 * 客户端与服务端的 WebSocket 消息（JSON）。
 * 服务端是唯一权威：客户端只发“意图”，服务端校验后广播完整房间快照。
 */
export const PROTOCOL_VERSION = 18;

export type ClientMessage =
  /** avatar：头像（AVATARS 里的一个，空 = 默认的名字首字）；rapfi：这台设备能跑 Rapfi 网页版（能帮机器人算困难、大师）；key：设备钥匙 */
  | { t: 'hello'; v: number; userId: string; nickname: string; avatar?: string; rapfi?: boolean; multi?: boolean; key?: string }
  | { t: 'join'; roomId: string; uiMode?: 'simple' | 'full' }
  | { t: 'rename'; nickname: string; avatar?: string }
  | { t: 'sit'; team: TeamId; seat: number }
  | { t: 'stand' }
  | { t: 'ready'; ready: boolean }
  | { t: 'config'; patch: ConfigPatch }
  /** 座位上的非房主：提议改规则（不能改人数），发起投票 */
  | { t: 'propose'; patch: ConfigPatch }
  /** 回应改规则投票：座位上的真人投票；房主不论在不在座，同意直接通过、拒绝直接否决 */
  | { t: 'vote'; accept: boolean }
  | { t: 'start' }
  | { t: 'move'; x: number; y: number }
  /** 搅局：点一个位置（选好点、放干扰点、猜点，由现在的步骤决定）。key 是 DuoView.key */
  | { t: 'duoPoint'; key: string; x: number; y: number }
  /** 搅局：棋盘遮着时点了「放置」（开始想），或「不放置」（放弃这一步） */
  | { t: 'duoReady'; key: string; place: boolean }
  /** 搅局：放干扰点时先点了哪里（还没确定），只给队友看 */
  | { t: 'duoAim'; key: string; x: number; y: number }
  /** 搅局：用 🛡️ 消除 (x, y) 的禁点 */
  | { t: 'duoPower'; key: string; x?: number; y?: number }
  /** 认输：单人队立即生效，多人队需要同队在线队员都同意 */
  | { t: 'resign' }
  /** 托管：on 开 / 关；premium 用高级托管（后台开了才有） */
  | { t: 'auto'; on: boolean; premium?: boolean }
  /** 请求悔棋 / 提和：任意回合都行（悔棋撤回到本队最近一手），对方任意一人同意即可 */
  | { t: 'undo' }
  | { t: 'draw' }
  /** 回应当前的请求 */
  | { t: 'answer'; accept: boolean }
  /** 开局阶段的操作（摆子、选颜色、Swap2 选择、打点、选点），由轮到的队员发出 */
  | { t: 'opening'; action: OpeningAction }
  /**
   * 局后摆棋（只在没有对局时，只有座位上的人）：见 FreeOp。
   * rev 是自己看到的自由棋盘版本号；和服务器当前版本不一样说明别人先动了，这次操作丢掉（错误码 stale）。
   */
  | { t: 'free'; op: FreeOp; rev: number }
  /** 房主或该队队长（1 号位）：在空座位上添加机器人（只能在对局开始前） */
  | { t: 'addBot'; team: TeamId; seat: number; level: BotLevel }
  /** 房主或该队队长：移除座位上的机器人 */
  | { t: 'removeBot'; team: TeamId; seat: number }
  | { t: 'kick'; userId: string }
  /** 房主或该队队长：把座位上的真人请回观战席（只在没有对局时） */
  | { t: 'unseat'; userId: string }
  /** 房主：对局中掉线超过 60 秒的队员由一位在线观众接替 */
  | { t: 'substitute'; userId: string; by: string }
  | { t: 'chat'; channel: ChatChannel; text: string }
  /** 互动道具：扔给房间里的某个人（座位上的人、机器人或观众） */
  | { t: 'prop'; to: string; kind: PropKind }
  /** 发表情：自己的头像变成表情动画 */
  | { t: 'emote'; kind: EmoteKind }
  /** 房主：禁言 / 解除禁言 */
  | { t: 'mute'; userId: string; muted: boolean }
  | { t: 'transferHost'; userId: string }
  | { t: 'leave' }
  /** 房主：纯 AI 对局（赛博斗蛐蛐）控制：暂停 / 继续 / 停止 / 后退 / 前进 / 暂停时摆子 */
  | { t: 'aiControl'; op: 'pause' | 'resume' | 'stop' | 'back' | 'forward' | 'play' | 'enterCyber' | 'exitCyber'; x?: number; y?: number }
  /** 点“我还在”：房间闲置解散预告时续期 */
  | { t: 'alive' }
  /** 替机器人算好的一步（回应 botJob）；winrate 是机器人一方的胜率，speed 是这台设备每秒算多少步；ease 是拟人机器人这手有多显然（0–1），服务器按它定想多久 */
  | { t: 'botResult'; id: string; x: number; y: number; winrate?: number; speed?: number; ease?: number }
  | { t: 'ping' };

export type ErrorCode =
  | 'bad-request'
  | 'version'
  | 'no-room'
  | 'not-host'
  | 'seat-taken'
  | 'cyber-mode'
  | 'not-seated'
  | 'not-ready'
  | 'in-game'
  | 'room-full'
  | 'banned'
  | 'players-silenced'
  | 'not-your-turn'
  | 'occupied'
  | 'out-of-board'
  | 'forbidden'
  /** 反向五子棋：这一步不在强制着法里 */
  | 'forced'
  | 'duo-ban'
  | 'game-over'
  | 'not-in-game'
  | 'rate-limit'
  | 'time-up'
  | 'undo-limit'
  | 'undo-empty'
  | 'request-pending'
  | 'no-request'
  | 'muted'
  | 'not-offline'
  | 'bad-channel'
  | 'opening'
  /** 局后摆棋：别人先操作了，这次丢掉 */
  | 'stale'
  | 'no-game'
  /** 局面分析：本房间已有一个在算，或刚算完要等几秒 */
  | 'analysis-busy'
  /** 局面分析：这一局面已经分出胜负 */
  | 'position-over'
  /** 管理后台停用了这个规则（建房、改设置时） */
  | 'rule-disabled'
  | 'balanced-pool-empty'
  /** 管理后台关闭了局面分析 */
  | 'analysis-off'
  /** 管理后台没有开放这个难度的机器人 */
  | 'bot-level-off'
  /** 托管不可用（本队只有一人，或后台没开） */
  | 'auto-off'
  /** 道具 / 表情被房主或后台关掉了 */
  | 'props-off'
  | 'emotes-off'
  /** 改规则投票：被拒后冷却中 / 开局倒计时中不能发起 / 没有进行中的投票 / 设置和现在一样 */
  | 'vote-cooldown'
  | 'counting-down'
  | 'no-vote'
  | 'no-change'
  | 'auth'
  /** 匹配的对局：座位和规则是定好的 */
  | 'match-locked'
  | OpeningErrorCode;

export type ServerMessage =
  | { t: 'welcome'; userId: string }
  | { t: 'room'; room: RoomView }
  | { t: 'error'; code: ErrorCode; message: string }
  | { t: 'kicked' }
  /** 同一身份在别的页面进入了同一房间，本页面被断开 */
  | { t: 'replaced' }
  /** 房间长时间无人操作，已解散 */
  | { t: 'closed' }
  | { t: 'pong' }
  /** 一次性提示（如“悔棋被拒绝”），显示后消失 */
  | { t: 'notice'; text: string }
  /** 聊天：reset 为 true 时替换整个列表（进房、对局结束后队内频道公开），否则追加 */
  | { t: 'chat'; messages: ChatMessage[]; reset: boolean }
  /** 有人扔了互动道具：所有人都播一遍动画 */
  | { t: 'prop'; from: string; to: string; kind: PropKind }
  | { t: 'emote'; from: string; kind: EmoteKind }
  /** 请这台设备替机器人（或托管）算一步，算好回 botResult */
  | { t: 'botJob'; job: BotJob };

/**
 * 机器人的一步交给房间里玩家的设备算：服务器只派活和检查交回来的点合不合法。
 * nodes：困难、大师给 Rapfi 的计算量（节点数）；maxMs：最多算多久，到了就用当前最好的；
 * match：这个机器人这盘棋总共给引擎多少毫秒、还剩多少，引擎按它分配每步用多久（没有就是不限）；skill：棋力 %（没有就是 100）。
 */
export interface BotJob {
  id: string;
  rule: RuleId;
  moves: Point[];
  /** 不是黑白交替下出来的局面（搅局），有它就不看 moves；banned 是不能下的点 */
  pos?: Position;
  banned?: Point[];
  level: BotLevel;
  nodes: number;
  maxMs: number;
  match?: { totalMs: number; leftMs: number };
  skill?: number;
  /** 拟人机器人的性格：有它就按拟人的方式选点 */
  human?: HumanProfile;
}

export interface MemberView {
  userId: string;
  nickname: string;
  /** 头像（AVATARS 里的一个）；没选为 undefined，显示名字首字 */
  avatar?: string;
  online: boolean;
  /** 掉线时刻（服务端时间），在线为 null */
  offlineSince: number | null;
}

export interface SeatView extends MemberView {
  ready: boolean;
  /** 机器人的难度；真人为 undefined */
  bot?: BotLevel;
  /** 对局中机器人托管：passive 掉线后自动托管，manual 自己点的 */
  auto?: 'passive' | 'manual';
}

export interface GameView {
  id: string;
  number: number;
  config: GameConfig;
  roster: Roster;
  nicknames: Record<string, string>;
  colors: readonly [Stone, Stone];
  moves: readonly PlacedMove[];
  turn: Turn | null;
  result: GameResult | null;
  startedAt: number;
  /** 每队剩余局时（毫秒，截至 clock.turnStart） */
  clock: { remaining: [number, number]; turnStart: number };
  undoUsed: readonly [number, number];
  /** 开局阶段落下的子数（这些子不能悔） */
  openingMoves: number;
  /** 搅局的 ♥、🛡️、默契度 */
  duo?: DuoStats;
  /** 搅局现在的禁点 */
  bans?: DuoBanView[];
}

/** 局后摆棋：play 落一子（黑白自动交替），back 退一步，reset 回到终局 */
export type FreeOp = { op: 'play'; x: number; y: number } | { op: 'back' } | { op: 'reset' };

/** 局面分析的一个候选点。winrate 是“轮到走的一方”的胜率（0–1）。 */
export interface AnalysisPoint {
  x: number;
  y: number;
  winrate: number;
  /** 算出必胜（正数）或必败（负数）：还要几手 */
  mate?: number;
  /** 引擎预想的后续变化（从这个点开始） */
  pv: Point[];
}

/** 局后自由棋盘：上一局下完后留在棋盘上，座位上的人可以接着摆、退一步、回到终局 */
export interface FreeBoardView {
  /** 摆的是哪一局（房间还没下过棋为 null，空棋盘） */
  gameId: string | null;
  gameNumber: number | null;
  /** 那一局实际下了几手 */
  gameMoves: number;
  /** 当前棋盘：前 kept 手和实战一样，后面是摆出来的变化 */
  moves: { x: number; y: number; stone: Stone }[];
  kept: number;
  /** 版本号：每成功操作一次加 1 */
  rev: number;
  /** 最近一次是谁动的（还没人动为 null） */
  by: string | null;
}

/** 本房间历史对局列表的一项（GET /api/rooms/:id/games） */
export interface GameSummary {
  id: string;
  number: number;
  nicknames: Record<string, string>;
  roster: Roster;
  result: GameResult | null;
  moves: number;
  startedAt: number;
  endedAt: number | null;
  openingName?: string;
  /** 有人做过整盘分析 */
  analyzed?: true;
}

export type RequestKind = 'undo' | 'draw' | 'resign';

/** 正在等待回应的请求（同一时间最多一个） */
export interface RequestView {
  kind: RequestKind;
  by: string;
  team: TeamId;
  /** 可以回应的人 */
  answerers: string[];
  /** 已同意的人（认输需要全部同意） */
  approved: string[];
  expiresAt: number;
}

/** 改规则投票（同一时间最多一个） */
export interface VoteView {
  by: string;
  /** 通过后的完整设置 */
  config: GameConfig;
  /** 有票的人：发起时座位上的真人（含发起人；机器人默认同意，不在这里） */
  voters: string[];
  approved: string[];
  rejected: string[];
  /** 房主是否在座：不在座时房主看到横幅（直接通过 / 否决），不理也不算拒绝 */
  hostSeated: boolean;
  expiresAt: number;
}

/** 改规则投票被拒后，同一人要等这么久才能再发 */
export const VOTE_COOLDOWN_MS = 30_000;

export interface RoomView {
  id: string;
  hostId: string;
  config: GameConfig;
  /** seats[team][seat]，长度等于该队人数 */
  seats: [(SeatView | null)[], (SeatView | null)[]];
  spectators: MemberView[];
  /** 闲置解散预告：到这个时间（毫秒时间戳）还没人操作就解散；没有预告时为 null */
  closeAt?: number | null;
  status: 'waiting' | 'playing';
  /** 正在进行的一局；等待阶段为上一局（可能为空） */
  game: GameView | null;
  request: RequestView | null;
  /** 改规则投票 */
  vote: VoteView | null;
  /** 局后自由棋盘（没有对局时才有） */
  free: FreeBoardView | null;
  /** 被禁言的人 */
  muted: string[];
  gamesPlayed: number;
  /** 全员准备后自动开局的时刻（服务端时间）；没有倒计时为 null */
  startAt: number | null;
  /** 纯 AI 对局（赛博斗蛐蛐）是否已暂停 */
  aiPaused?: boolean;
  /** 纯 AI 对局暂停时，是否存在可前进的步 */
  aiCanForward?: boolean;
  /** 是否处于赛博斗蛐蛐模式（开启后背景科技风、禁止真人上座、重加满机器人不再弹窗） */
  cyberMode?: boolean;
  /** 搅局正在走的这一手（每个人看到的不同） */
  duo?: DuoView;
  /** 匹配配出来的房间 */
  match?: RoomMatchView;
  /** 服务端发出快照的时刻，客户端据此校正倒计时 */
  now: number;
}

export interface OpenRoomSummary {
  id: string;
  /** 房间名称（没有就是空字符串） */
  name: string;
  hostName: string;
  status: 'waiting' | 'playing';
  teamSizes: [number, number];
  /** 搅局的模式；没有就是普通房间 */
  duo?: DuoMode;
  seated: [number, number];
  rule: RuleId;
  opening: OpeningId;
  spectators: number;
  /** 座位上的人（两队按座位顺序），首页房间卡片画头像 */
  players: { nickname: string; avatar?: string }[];
  /** 当前这一局（等待中是上一局终局）下了几手 */
  moveCount: number;
  /** 棋盘局面（列表前 20 个房间才有），见 encodeBoard */
  board?: string;
}

/** 首页房间卡片的棋盘：每手两个字母，第一个是列（黑棋 a–o、白棋 A–O），第二个是行（a–o） */
export function encodeBoard(moves: readonly { x: number; y: number; stone: 'black' | 'white' }[]): string {
  return moves.map((m) => String.fromCharCode((m.stone === 'black' ? 97 : 65) + m.x) + String.fromCharCode(97 + m.y)).join('');
}

export function decodeBoard(s: string): { x: number; y: number; stone: 'black' | 'white' }[] {
  const out: { x: number; y: number; stone: 'black' | 'white' }[] = [];
  for (let i = 0; i + 1 < s.length; i += 2) {
    const c = s.charCodeAt(i);
    const black = c >= 97;
    out.push({ x: c - (black ? 97 : 65), y: s.charCodeAt(i + 1) - 97, stone: black ? 'black' : 'white' });
  }
  return out;
}

export const NICKNAME_MAX = 12;

/** 清理昵称：去掉首尾空白和控制字符，限制 1–12 个字。不合法返回 null。 */
export function sanitizeNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = Array.from(raw.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, NICKNAME_MAX).join('');
  return s.length > 0 ? s : null;
}

/** 可选的头像：不选就用名字的第一个字 */
export const AVATARS = ['🐱', '🐶', '🐼', '🦊', '🐯', '🐸', '🐧', '🐰'] as const;

/** 上传的头像：u:十六位十六进制.扩展名，文件在服务器 /avatars/ 下 */
export const UPLOADED_AVATAR = /^u:[0-9a-f]{16}\.(webp|jpg|png)$/;

/** 头像只接受 AVATARS 里的或上传过的；其他一律当作没选（空字符串） */
export function sanitizeAvatar(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return (AVATARS as readonly string[]).includes(raw) || UPLOADED_AVATAR.test(raw) ? raw : '';
}

/** 上传头像的图片地址；不是上传的返回 null */
export function avatarImage(avatar: string | undefined | null): string | null {
  return avatar && UPLOADED_AVATAR.test(avatar) ? `/avatars/${avatar.slice(2)}` : null;
}

/** 上传头像：压缩后的图片最大字节数 */
export const AVATAR_MAX_BYTES = 48 * 1024;

/** 互动道具（动画在网页里，这里只同步“谁扔给谁、扔的什么”） */
export const PROP_KINDS = ['rose', 'coffee', 'egg', 'tomato', 'dog', 'peng', 'bird'] as const;
export type PropKind = (typeof PROP_KINDS)[number];
/** 每人扔道具的最短间隔 */
export const PROP_INTERVAL_MS = 3000;

/** 表情（头像变脸；动画在网页里）。名字用于聊天记录 */
export const EMOTES = {
  happy: { name: '开心', icon: '😄' },
  angry: { name: '发怒', icon: '😡' },
  awkward: { name: '尴尬', icon: '😅' },
  cry: { name: '流泪', icon: '😭' },
  smug: { name: '得意', icon: '😎' },
  surprised: { name: '惊讶', icon: '😲' },
  question: { name: '疑问', icon: '🤔' },
  sleep: { name: '睡着', icon: '😴' },
} as const;
export type EmoteKind = keyof typeof EMOTES;
export const EMOTE_KINDS = Object.keys(EMOTES) as EmoteKind[];

export function isRoomId(s: unknown): s is string {
  return typeof s === 'string' && /^\d{6}$/.test(s);
}

