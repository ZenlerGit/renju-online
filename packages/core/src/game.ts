import { Board, inBoard, type Point, type Stone } from './board.ts';
import type { GameConfig, TeamId } from './config.ts';
import { otherTeam } from './config.ts';
import { getRule } from './rules/index.ts';

/**
 * 对局 = 配置 + 座位名单 + 一串操作记录（事件溯源）。
 * 任何时刻的局面都由 replay(config, roster, actions) 算出，
 * 断线重连、中途观战、悔棋、复盘、棋谱都基于这一点。
 */

/** 每队按座位顺序的玩家 id。 */
export type Roster = [string[], string[]];

export type GameAction =
  | { type: 'move'; by: string; x: number; y: number; at: number }
  | { type: 'resign'; by: string; team: TeamId; at: number };

export interface PlacedMove extends Point {
  stone: Stone;
  team: TeamId;
  by: string;
}

export type GameResult =
  | { kind: 'win'; winner: TeamId; reason: 'five' | 'resign' | 'forbidden' | 'timeout' }
  | { kind: 'draw'; reason: 'board-full' | 'agreed' };

export interface Turn {
  team: TeamId;
  /** 该队第几个座位（0 开始） */
  seat: number;
  userId: string;
  stone: Stone;
}

export interface GameState {
  readonly config: GameConfig;
  readonly roster: Roster;
  readonly actions: readonly GameAction[];
  readonly board: Board;
  readonly moves: readonly PlacedMove[];
  /** 每队下一个行动的座位序号（未取模） */
  readonly pointers: readonly [number, number];
  /** 每队执的颜色。无开局规则时先手方执黑。 */
  readonly colors: readonly [Stone, Stone];
  readonly result: GameResult | null;
}

export type GameErrorCode = 'game-over' | 'not-your-turn' | 'out-of-board' | 'occupied' | 'forbidden' | 'not-in-game';

export class GameError extends Error {
  readonly code: GameErrorCode;
  constructor(code: GameErrorCode, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

export function createGame(config: GameConfig, roster: Roster): GameState {
  const first = config.firstTeam;
  const colors: [Stone, Stone] = first === 0 ? ['black', 'white'] : ['white', 'black'];
  return {
    config,
    roster,
    actions: [],
    board: new Board(),
    moves: [],
    pointers: [0, 0],
    colors,
    result: null,
  };
}

export function teamOfStone(state: GameState, stone: Stone): TeamId {
  return state.colors[0] === stone ? 0 : 1;
}

/** 当前该谁行动。对局结束返回 null。 */
export function currentTurn(state: GameState): Turn | null {
  if (state.result) return null;
  const stone: Stone = state.moves.length % 2 === 0 ? 'black' : 'white';
  const team = teamOfStone(state, stone);
  const members = state.roster[team];
  const seat = state.pointers[team] % members.length;
  return { team, seat, userId: members[seat]!, stone };
}

export function teamOfUser(state: GameState, userId: string): TeamId | null {
  if (state.roster[0].includes(userId)) return 0;
  if (state.roster[1].includes(userId)) return 1;
  return null;
}

/** 校验并执行一个操作，返回新状态（旧状态不变）。非法操作抛 GameError。 */
export function applyAction(state: GameState, action: GameAction): GameState {
  if (state.result) throw new GameError('game-over');
  switch (action.type) {
    case 'move':
      return applyMove(state, action);
    case 'resign': {
      if (teamOfUser(state, action.by) !== action.team) throw new GameError('not-in-game');
      return { ...state, actions: [...state.actions, action], result: { kind: 'win', winner: otherTeam(action.team), reason: 'resign' } };
    }
  }
}

function applyMove(state: GameState, action: Extract<GameAction, { type: 'move' }>): GameState {
  const turn = currentTurn(state)!;
  if (turn.userId !== action.by) throw new GameError('not-your-turn');
  const { x, y } = action;
  if (!inBoard(x, y, state.board.size)) throw new GameError('out-of-board');
  if (!state.board.isEmpty(x, y)) throw new GameError('occupied');

  const rule = getRule(state.config.rule);
  const board = state.board.clone();
  const pointers: [number, number] = [state.pointers[0], state.pointers[1]];
  pointers[turn.team] += 1;
  const move: PlacedMove = { x, y, stone: turn.stone, team: turn.team, by: action.by };
  const actions = [...state.actions, action];

  // 有禁手时黑棋下出禁手直接判负（棋子仍记录在棋盘上，便于复盘）
  const forbidden = rule.forbidden(board, x, y, turn.stone);
  board.place(x, y, turn.stone);
  const moves = [...state.moves, move];
  let result: GameResult | null = null;
  if (forbidden) result = { kind: 'win', winner: otherTeam(turn.team), reason: 'forbidden' };
  else if (rule.isWin(board, x, y, turn.stone)) result = { kind: 'win', winner: turn.team, reason: 'five' };
  else if (board.isFull()) result = { kind: 'draw', reason: 'board-full' };

  return { ...state, board, moves, pointers, actions, result };
}

/** 从操作记录重建局面。 */
export function replay(config: GameConfig, roster: Roster, actions: readonly GameAction[]): GameState {
  return actions.reduce(applyAction, createGame(config, roster));
}
