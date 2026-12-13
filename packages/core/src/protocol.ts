import type { ConfigPatch, GameConfig, TeamId } from './config.ts';
import type { GameResult, PlacedMove, Roster, Turn } from './game.ts';
import type { Stone } from './board.ts';
import type { RuleId } from './rules/index.ts';
import type { OpeningId } from './config.ts';

/**
 * 客户端与服务端的 WebSocket 消息（JSON）。
 * 服务端是唯一权威：客户端只发“意图”，服务端校验后广播完整房间快照。
 */
export const PROTOCOL_VERSION = 1;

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
  | { t: 'resign' }
  | { t: 'kick'; userId: string }
  | { t: 'transferHost'; userId: string }
  | { t: 'leave' }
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
  | 'not-your-turn'
  | 'occupied'
  | 'out-of-board'
  | 'forbidden'
  | 'game-over'
  | 'not-in-game'
  | 'rate-limit';

export type ServerMessage =
  | { t: 'welcome'; userId: string }
  | { t: 'room'; room: RoomView }
  | { t: 'error'; code: ErrorCode; message: string }
  | { t: 'kicked' }
  /** 同一身份在别的页面进入了同一房间，本页面被断开 */
  | { t: 'replaced' }
  | { t: 'pong' };

export interface MemberView {
  userId: string;
  nickname: string;
  online: boolean;
}

export interface SeatView extends MemberView {
  ready: boolean;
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
}

export interface RoomView {
  id: string;
  hostId: string;
  config: GameConfig;
  /** seats[team][seat]，长度等于该队人数 */
  seats: [(SeatView | null)[], (SeatView | null)[]];
  spectators: MemberView[];
  status: 'waiting' | 'playing';
  /** 正在进行的一局；等待阶段为上一局（可能为空） */
  game: GameView | null;
  gamesPlayed: number;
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
