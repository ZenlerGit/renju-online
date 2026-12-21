import type { Stone } from './board.ts';
import type { RuleId } from './rules/index.ts';
import type { GameResult } from './game.ts';
import { getRule, FORBIDDEN_NAMES } from './rules/index.ts';

/**
 * 分享出去的一盘棋（GET /api/games/:id，给游客看的只读页 /g/:id）。
 * 只含昵称，不含任何 userId。
 */
export interface SharedGame {
  id: string;
  roomId: string;
  /** 本房间第几局 */
  number: number;
  rule: RuleId;
  balancedOpening?: { id: string; name: string; blackWinrate: number };
  openingName?: string;
  /** 两队：昵称和执子颜色（颜色由开局决定） */
  teams: [SharedTeam, SharedTeam];
  /** 每一手（含开局阶段），按顺序 */
  /** auto：这一手是机器人托管时下的；who：下这手的人的昵称（只在一队不止一人时有，整盘分析记失误用） */
  moves: { x: number; y: number; stone: Stone; auto?: true; who?: string }[];
  result: GameResult | null;
  startedAt: number;
  endedAt: number | null;
  /** 原房间还能进（房间号还在） */
  roomOpen: boolean;
}

export interface SharedTeam {
  names: string[];
  stone: Stone;
}

const STONE_NAME: Record<Stone, string> = { black: '黑', white: '白' };

/** 结果短句：“黑胜”“白胜”“和棋”“未结束” */
export function sharedResultShort(g: SharedGame): string {
  const r = g.result;
  if (!r) return '未结束';
  if (r.kind === 'draw') return '和棋';
  return `${STONE_NAME[g.teams[r.winner].stone]}胜`;
}

/** 结果说明：“连成五子”“白方认输”… */
export function sharedResultReason(g: SharedGame): string {
  const r = g.result;
  if (!r) return '对局没有下完';
  if (r.kind === 'draw') return r.reason === 'board-full' ? '棋盘下满' : '双方同意和棋';
  const loser = STONE_NAME[g.teams[r.winner === 0 ? 1 : 0].stone];
  if (r.reason === 'five') return '连成五子';
  if (r.reason === 'resign') return `${loser}方认输`;
  if (r.reason === 'timeout') return `${loser}方超时`;
  if (r.reason === 'away') return `${loser}方掉线超时`;
  return `${loser}方禁手${r.forbidden ? `（${FORBIDDEN_NAMES[r.forbidden]}）` : ''}`;
}

/** 黑方在前：“A vs B” */
export function sharedVersus(g: SharedGame): string {
  const [a, b] = g.teams[0].stone === 'black' ? [g.teams[0], g.teams[1]] : [g.teams[1], g.teams[0]];
  const side = (t: SharedTeam) => (t.names.length ? t.names.join('、') : '?');
  return `${side(a)} vs ${side(b)}`;
}

/** 网页标题（微信 ··· 分享卡片的标题取它）：“A vs B · 黑胜 · 47手 | 五子棋多人混战” */
export function sharedTitle(g: SharedGame): string {
  return `${sharedVersus(g)} · ${sharedResultShort(g)} · ${g.moves.length}手${g.openingName ? ` · ${g.openingName}` : ''} | 五子棋多人混战`;
}

export function sharedRuleName(g: SharedGame): string {
  try {
    return getRule(g.rule).name;
  } catch {
    return g.rule;
  }
}
