import type { ConfigPatch, GameConfig, TeamId } from './config.ts';
import type { GameResult, PlacedMove, Roster, Turn } from './game.ts';
import type { Point, Stone } from './board.ts';
import type { RuleId } from './rules/index.ts';
import type { ChatChannel, ChatMessage } from './chat.ts';
import type { OpeningId } from './config.ts';
import type { BotLevel } from './bot.ts';
import type { OpeningAction, OpeningErrorCode } from './opening.ts';
import type { ReviewState } from './review.ts';

/**
 * 客户端与服务端的 WebSocket 消息（JSON）。
 * 服务端是唯一权威：客户端只发“意图”，服务端校验后广播完整房间快照。
 */
export const PROTOCOL_VERSION = 7;

export type ClientMessage =
  | { t: 'hello'; v: number; userId: string; nickname: string }
  | { t: 'join'; roomId: string }
  | { t: 'rename'; nickname: string }
  | { t: 'sit'; team: TeamId; seat: number }
  | { t: 'stand' }
  | { t: 'ready'; ready: boolean }
  | { t: 'config'; patch: ConfigPatch }
  | { t: 'start' }
  | { t: 'move'; x: number; y: number }
  /** 认输：单人队立即生效，多人队需要同队在线队员都同意 */
  | { t: 'resign' }
  /** 托管：on 开 / 关；premium 用高级托管（后台开了才有） */
  | { t: 'auto'; on: boolean; premium?: boolean }
  /** 请求悔棋 / 提和：只能在本队回合，对方任意一人同意即可 */
  | { t: 'undo' }
  | { t: 'draw' }
  /** 回应当前的请求 */
  | { t: 'answer'; accept: boolean }
  /** 开局阶段的操作（摆子、选颜色、Swap2 选择、打点、选点），由轮到的队员发出 */
  | { t: 'opening'; action: OpeningAction }
  /** 复盘（只在没有对局时）：见 ReviewOp */
  | { t: 'review'; op: ReviewOp }
  /** 房主：在空座位上添加机器人（只能在对局开始前） */
  | { t: 'addBot'; team: TeamId; seat: number; level: BotLevel }
  /** 房主：移除座位上的机器人 */
  | { t: 'removeBot'; team: TeamId; seat: number }
  | { t: 'kick'; userId: string }
  /** 房主：把座位上的真人请回观战席（只在没有对局时） */
  | { t: 'unseat'; userId: string }
  /** 房主：对局中掉线超过 60 秒的队员由一位在线观众接替 */
  | { t: 'substitute'; userId: string; by: string }
  | { t: 'chat'; channel: ChatChannel; text: string }
  /** 房主：禁言 / 解除禁言 */
  | { t: 'mute'; userId: string; muted: boolean }
  | { t: 'transferHost'; userId: string }
  | { t: 'leave' }
  /** 点“我还在”：房间闲置解散预告时续期 */
  | { t: 'alive' }
  | { t: 'ping' };

export type ErrorCode =
  | 'bad-request'
  | 'version'
  | 'no-room'
  | 'not-host'
  | 'seat-taken'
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
  | 'not-reviewer'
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
  | { t: 'chat'; messages: ChatMessage[]; reset: boolean };

export interface MemberView {
  userId: string;
  nickname: string;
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
}

/**
 * 复盘操作。
 * sit：坐上复盘位（空着时任何人可坐；房主可以直接换成自己）；leave：自己下来；kick：房主让复盘位上的人下来；
 * load：复盘某一局（gameId 为 null 时是空棋盘摆谱）；analyze：让 AI 分析当前局面（约 10 秒）；
 * 其余为复盘位上的人操作棋盘。
 */
export type ReviewOp =
  | { op: 'sit' }
  | { op: 'leave' }
  | { op: 'kick' }
  | { op: 'load'; gameId: string | null }
  | { op: 'play'; x: number; y: number }
  | { op: 'back' | 'forward' | 'first' | 'last' }
  | { op: 'jump'; node: number }
  /** 回到实战（主线） */
  | { op: 'main' }
  | { op: 'analyze' };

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

/** 复盘里某个局面的分析 */
export interface ReviewAnalysis {
  /** 复盘树上的哪个节点 */
  node: number;
  status: 'queued' | 'running' | 'done' | 'failed';
  /** 排队时前面还有几个 */
  ahead: number;
  /** 开始计算的时刻（服务端时间），用来显示倒计时 */
  startedAt: number | null;
  /** 预计计算秒数 */
  seconds: number;
  /** 按好坏排序，第一个是最佳点 */
  points: AnalysisPoint[];
  /** 是否来自强力引擎（false 时是简易 AI，仅供参考） */
  strong: boolean;
}

/** 直播中的复盘棋盘 */
export interface ReviewView {
  /** 复盘位上的人；空着为 null */
  by: string | null;
  /** 复盘的是第几局；空棋盘为 null */
  gameNumber: number | null;
  tree: ReviewState;
  /** 这棵树上已经分析过 / 正在分析的局面 */
  analyses: ReviewAnalysis[];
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
  /** 复盘棋盘（没有对局时才可能有） */
  review: ReviewView | null;
  /** 被禁言的人 */
  muted: string[];
  gamesPlayed: number;
  /** 全员准备后自动开局的时刻（服务端时间）；没有倒计时为 null */
  startAt: number | null;
  /** 服务端发出快照的时刻，客户端据此校正倒计时 */
  now: number;
}

export interface OpenRoomSummary {
  id: string;
  status: 'waiting' | 'playing';
  teamSizes: [number, number];
  seated: [number, number];
  rule: RuleId;
  opening: OpeningId;
  spectators: number;
}

export const NICKNAME_MAX = 12;

/** 清理昵称：去掉首尾空白和控制字符，限制 1–12 个字。不合法返回 null。 */
export function sanitizeNickname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = Array.from(raw.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, NICKNAME_MAX).join('');
  return s.length > 0 ? s : null;
}

export function isRoomId(s: unknown): s is string {
  return typeof s === 'string' && /^\d{6}$/.test(s);
}

/**
 * 个人局面分析（不进房间）：POST /api/games/analyze 提交，GET /api/games/analyze/:id 查进度。
 * （挂在 /api/games 下：线上 nginx 只把 /api/rooms、site、games、manage 转给五子棋。）
 * 小游戏的“AI 分析次数”就是用在这里；全服排队，一次算一个，人多时每个人少算几秒。
 */
export interface AnalyzeRequest {
  rule: RuleId;
  /** 从第一手开始，黑白交替 */
  moves: Point[];
}

export interface AnalyzeJobView {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  /** 排队时前面还有几个 */
  ahead: number;
  /** 开始计算的时刻（服务端时间） */
  startedAt: number | null;
  /** 这次实际算几秒（排队的人多时会少于 10 秒） */
  seconds: number;
  points: AnalysisPoint[];
  /** 是否来自强力引擎（false 时是简易 AI，只给排序，不估胜率） */
  strong: boolean;
  /** 失败原因 */
  error?: string;
  /** 服务端现在的时间，客户端用来算倒计时 */
  now: number;
}
