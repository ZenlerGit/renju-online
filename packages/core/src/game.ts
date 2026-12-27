import { Board, inBoard, type Point, type Stone } from './board.ts';
import type { GameConfig, TeamId } from './config.ts';
import type { ForbiddenKind } from './rules/types.ts';
import { isSeededOpening, normalizeConfig, otherTeam } from './config.ts';
import { FORCED_TEXT, getRule, isForcedOk } from './rules/index.ts';
import { bannedFor, duoSeats, newBan, openBan, samePoint, turnsDone, type DuoBan, type DuoMove } from './duo/index.ts';
import { applyOpening, createOpening, OpeningError, openingStep, type OpeningAction, type OpeningErrorCode, type OpeningState, type OpeningStep } from './opening.ts';

/**
 * 对局 = 配置 + 座位名单 + 开始时间 + 一串操作记录（事件溯源）。
 * 任何时刻的局面（包括双方剩余时间、悔棋次数）都由 replay() 算出，
 * 断线重连、中途观战、服务器重启、复盘、棋谱都基于这一点。
 *
 * “请求—同意”的过程（悔棋、和棋、认输要队友同意）不在这里：
 * 服务端房间负责等待回应，有了结论才写入一条操作。
 */

/** 每队按座位顺序的玩家 id。 */
export type Roster = [string[], string[]];

export type GameAction =
  /** auto：机器人托管时替这个人下的 */
  | { type: 'move'; by: string; x: number; y: number; at: number; auto?: true; duo?: DuoMove }
  /** 搅局：点错了，这一手不落子，点错的位置变禁点 */
  | { type: 'duoMiss'; by: string; duo: DuoMove; at: number }
  /** 搅局：用 🛡️ 消除一个禁点，不占一手 */
  | { type: 'duoUnban'; by: string; team: TeamId; x: number; y: number; at: number; /** 隔一手才生效；早先的棋谱里没有，是马上生效 */ next?: true }
  /** 搅局：用 🛡️ 去掉一个错的 ? */
  | { type: 'duoHint'; by: string; team: TeamId; x: number; y: number; at: number }
  /** 搅局：猜点的人到时间没点，判负 */
  | { type: 'duoTimeout'; team: TeamId; at: number }
  /** 服务端：为平衡开局一次性写入引擎库中的 3–5 手。 */
  | { type: 'balancedSeed'; stones: Point[]; at: number }
  /** 开局阶段的操作（摆子、交换、打点、选点），见 opening.ts */
  | { type: 'opening'; by: string; action: OpeningAction; at: number; auto?: true }
  /** 认输（多人时已获队友同意） */
  | { type: 'resign'; by: string; team: TeamId; at: number }
  /** 悔棋请求的结论。无论是否同意都消耗一次。同意则撤回到本方最近一手（含）。 */
  | { type: 'undo'; by: string; team: TeamId; accepted: boolean; at: number }
  /** 和棋请求的结论 */
  | { type: 'draw'; by: string; team: TeamId; accepted: boolean; at: number }
  /** 当前行动方超时（由服务端在到点时写入） */
  | { type: 'timeout'; team: TeamId; at: number }
  /** 步时不限的对局里，这一队的真人都掉线太久，判负（由服务端写入） */
  | { type: 'away'; team: TeamId; at: number }
  /** 服务器重启后恢复对局：本步从此刻重新计时，停机时间不算 */
  | { type: 'resume'; at: number }
  /** 换人：掉线的队员由观众接替，接替者坐到同一座位，轮次不变 */
  | { type: 'substitute'; team: TeamId; seat: number; from: string; to: string; at: number };

export interface PlacedMove extends Point {
  stone: Stone;
  team: TeamId;
  by: string;
  /** 机器人托管时下的 */
  auto?: true;
}

export type GameResult =
  /** forbidden：禁手判负时是哪种禁手 */
  | { kind: 'win'; winner: TeamId; reason: 'five' | 'resign' | 'forbidden' | 'timeout' | 'gave-five' | 'away'; forbidden?: ForbiddenKind }
  | { kind: 'draw'; reason: 'board-full' | 'agreed' };

export interface Turn {
  team: TeamId;
  /** 该队第几个座位（0 开始） */
  seat: number;
  userId: string;
  stone: Stone;
  /** 开局阶段：这一步要做什么（摆几颗、选颜色、打点、选点）；正常落子阶段为 undefined */
  opening?: OpeningStep;
}

/** 计时状态（毫秒）。 */
export interface ClockState {
  /** 每队剩余局时 */
  remaining: [number, number];
  /** 当前这一步开始计时的时刻 */
  turnStart: number;
}

export interface GameState {
  readonly config: GameConfig;
  readonly roster: Roster;
  readonly startedAt: number;
  readonly actions: readonly GameAction[];
  readonly board: Board;
  readonly moves: readonly PlacedMove[];
  /** 搅局点错、没有落子的手数。轮到哪种颜色按落子和这些一起数 */
  readonly skipped: number;
  /** 搅局的禁点（含已经失效的） */
  readonly bans: readonly DuoBan[];
  /** 每队下一个行动的座位序号（未取模） */
  readonly pointers: readonly [number, number];
  /** 每队执的颜色。无开局规则时先手方执黑。 */
  readonly colors: readonly [Stone, Stone];
  readonly clock: ClockState;
  /** 每队已用的悔棋次数 */
  readonly undoUsed: readonly [number, number];
  readonly result: GameResult | null;
  /** 开局规则的进行状态；开局结束（或无开局规则）为 null */
  readonly opening: OpeningState | null;
  /** 开局阶段落下的子数：这些子不能悔 */
  readonly openingMoves: number;
}

export type GameErrorCode =
  | 'game-over'
  | 'not-your-turn'
  | 'out-of-board'
  | 'occupied'
  | 'forbidden'
  | 'forced'
  | 'duo-ban'
  | 'not-in-game'
  | 'time-up'
  | 'undo-limit'
  | 'undo-empty'
  | 'opening'
  | OpeningErrorCode;

export class GameError extends Error {
  readonly code: GameErrorCode;
  constructor(code: GameErrorCode, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

export function createGame(config: GameConfig, roster: Roster, startedAt = 0): GameState {
  const cfg = normalizeConfig(config);
  const first = cfg.firstTeam;
  const colors: [Stone, Stone] = first === 0 ? ['black', 'white'] : ['white', 'black'];
  const total = cfg.clock.gameSeconds * 1000;
  return {
    config: cfg,
    roster,
    startedAt,
    actions: [],
    board: new Board(),
    moves: [],
    skipped: 0,
    bans: [],
    pointers: [0, 0],
    colors,
    clock: { remaining: [total, total], turnStart: startedAt },
    undoUsed: [0, 0],
    result: null,
    opening: cfg.opening === 'none' || isSeededOpening(cfg.opening) ? null : createOpening(cfg.opening, first, cfg.edgePoints, cfg.picks),
    openingMoves: 0,
  };
}

export function teamOfStone(state: GameState, stone: Stone): TeamId {
  return state.colors[0] === stone ? 0 : 1;
}

/** 当前该谁行动。对局结束返回 null。 */
export function currentTurn(state: GameState): Turn | null {
  if (state.result) return null;
  const stone: Stone = turnsDone(state) % 2 === 0 ? 'black' : 'white';
  const step = state.opening ? openingStep(state.opening) : null;
  // 开局阶段由开局规则决定轮到哪支队伍；之后按颜色轮流。队内都由轮到的队员操作（A2）。
  const team = step ? step.team : teamOfStone(state, stone);
  const members = state.roster[team];
  const n = state.pointers[team];
  // 搅局落的子记在猜的人名下
  const seat = state.config.duo && members.length > 1 ? duoSeats(n)[1] : n % members.length;
  return step ? { team, seat, userId: members[seat]!, stone, opening: step } : { team, seat, userId: members[seat]!, stone };
}

export function teamOfUser(state: GameState, userId: string): TeamId | null {
  if (state.roster[0].includes(userId)) return 0;
  if (state.roster[1].includes(userId)) return 1;
  return null;
}

/** 当前行动方的超时时刻：步时和局时先到的那个（步时不限就只看局时；搅局的步时由房间管，也只看局时）。对局结束返回 null。 */
export function clockDeadline(state: GameState): { team: TeamId; at: number } | null {
  const turn = currentTurn(state);
  if (!turn) return null;
  const move = state.config.duo ? 0 : state.config.clock.moveSeconds;
  const bank = state.clock.remaining[turn.team];
  const limit = move ? Math.min(move * 1000, bank) : bank;
  return { team: turn.team, at: state.clock.turnStart + Math.max(0, limit) };
}

/** 该队还能悔棋几次。 */
export function undoLeft(state: GameState, team: TeamId): number {
  return Math.max(0, state.config.undoLimit - state.undoUsed[team]);
}

/**
 * 悔棋要撤回几手：从最后一手往回数，直到撤掉本队最近的一手（任意回合都能悔）。
 * 轮到本队时通常是 2 手（对方刚下的 + 本方上一手），本方刚下完是 1 手。本队在开局之后还没下过，返回 0。
 */
export function undoCount(state: GameState, team: TeamId): number {
  for (let i = state.moves.length - 1; i >= state.openingMoves; i--) {
    if (state.moves[i]!.team === team) return state.moves.length - i;
  }
  return 0;
}

/** 现在能否请求悔棋：任意回合、还有次数、本方在开局之后下过棋。返回错误码或 null。 */
export function canRequestUndo(state: GameState, team: TeamId): GameErrorCode | null {
  if (state.result) return 'game-over';
  if (undoLeft(state, team) <= 0) return 'undo-limit';
  // 开局阶段的子和操作不能悔
  if (state.opening || undoCount(state, team) === 0) return 'undo-empty';
  return null;
}

/** 现在能否提和：任意回合都可以。 */
export function canOfferDraw(state: GameState, _team: TeamId): GameErrorCode | null {
  if (state.result) return 'game-over';
  return null;
}

/**
 * 校验并执行一个操作，返回新状态（旧状态不变）。非法操作抛 GameError。
 * strict 为 false 时不检查时间（重放已存下的记录：记录写入时已校验过，旧版本的记录也没有计时）。
 */
export function applyAction(state: GameState, action: GameAction, strict = true): GameState {
  if (state.result) throw new GameError('game-over');
  const actions = [...state.actions, action];
  switch (action.type) {
    case 'move':
      return applyMove(state, action, strict);
    case 'balancedSeed':
      return applyBalancedSeed(state, action);
    case 'opening':
      return applyOpeningAction(state, action, strict);
    case 'resign': {
      if (teamOfUser(state, action.by) !== action.team) throw new GameError('not-in-game');
      return { ...state, actions, result: { kind: 'win', winner: otherTeam(action.team), reason: 'resign' } };
    }
    case 'timeout': {
      const deadline = clockDeadline(state)!;
      if (deadline.team !== action.team || (strict && action.at < deadline.at)) throw new GameError('not-your-turn', '还没到时间');
      const remaining = spend(state, action.team, deadline.at);
      return { ...state, actions, clock: { remaining, turnStart: deadline.at }, result: { kind: 'win', winner: otherTeam(action.team), reason: 'timeout' } };
    }
    case 'duoMiss':
      return applyDuoMiss(state, action, strict);
    case 'duoUnban': {
      if (teamOfUser(state, action.by) !== action.team) throw new GameError('not-in-game');
      return { ...state, actions, bans: action.next ? openBan(state, action) : state.bans.filter((b) => !samePoint(b, action)) };
    }
    case 'duoHint':
      if (teamOfUser(state, action.by) !== action.team) throw new GameError('not-in-game');
      return { ...state, actions };
    case 'duoTimeout':
      return { ...state, actions, result: { kind: 'win', winner: otherTeam(action.team), reason: 'timeout' } };
    case 'away':
      return { ...state, actions, result: { kind: 'win', winner: otherTeam(action.team), reason: 'away' } };
    case 'substitute': {
      const row = state.roster[action.team];
      if (row[action.seat] !== action.from) throw new GameError('not-in-game', '座位上不是这个人');
      if (teamOfUser(state, action.to) !== null) throw new GameError('not-in-game', '接替者已经在对局中');
      const roster: Roster = [state.roster[0].slice(), state.roster[1].slice()];
      roster[action.team][action.seat] = action.to;
      // 已下的棋子仍记在原来的人名下
      return { ...state, actions, roster };
    }
    case 'resume':
      return { ...state, actions, clock: { ...state.clock, turnStart: action.at } };
    case 'draw': {
      if (teamOfUser(state, action.by) !== action.team) throw new GameError('not-in-game');
      const err = canOfferDraw(state, action.team);
      if (err) throw new GameError(err);
      return { ...state, actions, result: action.accepted ? { kind: 'draw', reason: 'agreed' } : null };
    }
    case 'undo':
      return applyUndo(state, action, actions, strict);
  }
}

function applyBalancedSeed(state: GameState, action: Extract<GameAction, { type: 'balancedSeed' }>): GameState {
  if (!isSeededOpening(state.config.opening) || state.moves.length || action.stones.length < 3 || action.stones.length > 5) throw new GameError('opening');
  let seeded = state;
  for (const p of action.stones) {
    const turn = currentTurn(seeded);
    if (!turn) throw new GameError('game-over');
    seeded = applyMove(seeded, { type: 'move', by: turn.userId, x: p.x, y: p.y, at: action.at }, false);
    if (seeded.result) throw new GameError('opening');
  }
  return { ...seeded, actions: [...state.actions, action], openingMoves: seeded.moves.length };
}

/** 把从本步开始到 at 的用时记到该队局时上。 */
function spend(state: GameState, team: TeamId, at: number): [number, number] {
  const remaining: [number, number] = [state.clock.remaining[0], state.clock.remaining[1]];
  remaining[team] -= Math.max(0, at - state.clock.turnStart);
  return remaining;
}

function checkTime(state: GameState, at: number): void {
  const deadline = clockDeadline(state);
  if (deadline && at > deadline.at) throw new GameError('time-up');
}

function applyOpeningAction(state: GameState, action: Extract<GameAction, { type: 'opening' }>, strict: boolean): GameState {
  const turn = currentTurn(state)!;
  if (!state.opening || !turn.opening) throw new GameError('opening', '开局已经结束');
  if (turn.userId !== action.by) throw new GameError('not-your-turn');
  if (strict) checkTime(state, action.at);
  let opening: OpeningState;
  try {
    opening = applyOpening(state.opening, turn.team, action.action);
  } catch (e) {
    if (e instanceof OpeningError) throw new GameError(e.code);
    throw e;
  }
  const colors: [Stone, Stone] = opening.blackTeam === 0 ? ['black', 'white'] : ['white', 'black'];
  const board = state.board.clone();
  const moves = state.moves.slice();
  for (const p of opening.moves.slice(state.moves.length)) {
    const stone: Stone = moves.length % 2 === 0 ? 'black' : 'white';
    board.place(p.x, p.y, stone);
    moves.push({ x: p.x, y: p.y, stone, team: turn.team, by: action.by, ...(action.auto ? { auto: true as const } : {}) });
  }
  const pointers: [number, number] = [state.pointers[0], state.pointers[1]];
  pointers[turn.team] += 1;
  const remaining = spend(state, turn.team, action.at);
  remaining[turn.team] += state.config.clock.incrementSeconds * 1000;
  const done = opening.stage === 'done';
  return {
    ...state,
    actions: [...state.actions, action],
    board,
    moves,
    pointers,
    colors,
    clock: { remaining, turnStart: action.at },
    opening: done ? null : opening,
    openingMoves: done ? moves.length : 0,
  };
}

function applyMove(state: GameState, action: Extract<GameAction, { type: 'move' }>, strict: boolean): GameState {
  const turn = currentTurn(state)!;
  if (turn.opening) throw new GameError('opening', '开局阶段请按开局规则操作');
  if (strict && turn.userId !== action.by) throw new GameError('not-your-turn');
  const { x, y } = action;
  if (!inBoard(x, y, state.board.size)) throw new GameError('out-of-board');
  if (!state.board.isEmpty(x, y)) throw new GameError('occupied');
  if (bannedFor(state, turn.team).some((b) => samePoint(b, action))) throw new GameError('duo-ban');
  if (strict) checkTime(state, action.at);

  const rule = getRule(state.config.rule);
  // 反向五子棋的强制着法：不在合法点里的落子直接拒绝（不判负）
  const forced = rule.legalMoves?.(state.board, turn.stone) ?? null;
  if (!isForcedOk(forced, x, y)) throw new GameError('forced', FORCED_TEXT[forced!.reason]);
  const board = state.board.clone();
  const pointers: [number, number] = [state.pointers[0], state.pointers[1]];
  pointers[turn.team] += 1;
  const move: PlacedMove = { x, y, stone: turn.stone, team: turn.team, by: action.by, ...(action.auto ? { auto: true as const } : {}) };
  const actions = [...state.actions, action];
  const remaining = spend(state, turn.team, action.at);
  remaining[turn.team] += state.config.clock.incrementSeconds * 1000;

  // 有禁手时黑棋下出禁手直接判负（棋子仍记录在棋盘上，便于复盘）
  const forbidden = rule.forbidden(board, x, y, turn.stone);
  board.place(x, y, turn.stone);
  const moves = [...state.moves, move];
  let result: GameResult | null = null;
  if (forbidden) result = { kind: 'win', winner: otherTeam(turn.team), reason: 'forbidden', forbidden };
  else if (rule.isWin(board, x, y, turn.stone)) result = { kind: 'win', winner: turn.team, reason: 'five' };
  // 反向五子棋：自己连五判负
  else if (rule.loses?.(board, x, y, turn.stone)) result = { kind: 'win', winner: otherTeam(turn.team), reason: 'gave-five' };
  else if (board.isFull()) result = { kind: 'draw', reason: 'board-full' };

  return drawIfStuck({ ...state, board, moves, pointers, actions, bans: state.bans.filter((b) => !samePoint(b, action)), clock: { remaining, turnStart: action.at }, result });
}

/** 搅局点错了或没选点：不落子，轮到对方；有点错的位置就变禁点 */
function applyDuoMiss(state: GameState, action: Extract<GameAction, { type: 'duoMiss' }>, strict: boolean): GameState {
  const turn = currentTurn(state)!;
  if (strict && turn.userId !== action.by) throw new GameError('not-your-turn');
  const p = action.duo.guess;
  if (p && !inBoard(p.x, p.y, state.board.size)) throw new GameError('out-of-board');
  if (p && !state.board.isEmpty(p.x, p.y)) throw new GameError('occupied');
  if (strict) checkTime(state, action.at);
  const pointers: [number, number] = [state.pointers[0], state.pointers[1]];
  pointers[turn.team] += 1;
  return drawIfStuck({
    ...state,
    actions: [...state.actions, action],
    pointers,
    skipped: state.skipped + 1,
    bans: p ? [...state.bans, newBan(state, turn.team, p)] : state.bans,
    clock: { remaining: spend(state, turn.team, action.at), turnStart: action.at },
  });
}

/** 轮到的一方剩下的空点全是禁点：和下满一样算和棋 */
function drawIfStuck(state: GameState): GameState {
  const turn = currentTurn(state);
  if (!turn || !state.bans.length) return state;
  const shut = new Set(bannedFor(state, turn.team).map((b) => `${b.x},${b.y}`));
  return state.board.size ** 2 - state.moves.length > shut.size ? state : { ...state, result: { kind: 'draw', reason: 'board-full' } };
}

function applyUndo(state: GameState, action: Extract<GameAction, { type: 'undo' }>, actions: GameAction[], strict: boolean): GameState {
  if (teamOfUser(state, action.by) !== action.team) throw new GameError('not-in-game');
  const err = canRequestUndo(state, action.team);
  if (err) throw new GameError(err);
  const undoUsed: [number, number] = [state.undoUsed[0], state.undoUsed[1]];
  undoUsed[action.team] += 1;
  if (!action.accepted) return { ...state, actions, undoUsed };

  if (strict) checkTime(state, action.at);
  return takeBack({ ...state, undoUsed }, action.team, action.at, actions);
}

/** 撤回到本队最近一手（含）为止；由下那几手的队员重新下。时间不恢复，这段用时记给当前行动方。 */
function takeBack(state: GameState, team: TeamId, at: number, actions: GameAction[]): GameState {
  const n = undoCount(state, team);
  const board = state.board.clone();
  const pointers: [number, number] = [state.pointers[0], state.pointers[1]];
  const removed = state.moves.slice(-n);
  for (const m of removed) {
    board.remove(m.x, m.y);
    pointers[m.team] -= 1;
  }
  const remaining = spend(state, currentTurn(state)!.team, at);
  return {
    ...state,
    actions,
    board,
    pointers,
    moves: state.moves.slice(0, -n),
    clock: { remaining, turnStart: at },
  };
}

/** 从操作记录重建局面。 */
export function replay(config: GameConfig, roster: Roster, actions: readonly GameAction[], startedAt = 0): GameState {
  return actions.reduce((s, a) => applyAction(s, a, false), createGame(config, roster, startedAt));
}
