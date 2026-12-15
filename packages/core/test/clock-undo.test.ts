import { describe, expect, it } from 'vitest';
import {
  applyAction,
  canRequestUndo,
  clockDeadline,
  createGame,
  currentTurn,
  defaultConfig,
  GameError,
  parseCoord,
  replay,
  undoLeft,
  type GameConfig,
  type GameState,
  type Roster,
} from '../src/index.ts';

const cfg = (over: Partial<GameConfig> = {}): GameConfig => ({ ...defaultConfig(), ...over });
const roster: Roster = [['alice'], ['bob']];
const S = 1000;

/** 依次落子，每手用时 stepMs */
function play(state: GameState, coords: string[], stepMs = 0): GameState {
  return coords.reduce((s, c) => {
    const p = parseCoord(c)!;
    const turn = currentTurn(s)!;
    return applyAction(s, { type: 'move', by: turn.userId, x: p.x, y: p.y, at: s.clock.turnStart + stepMs });
  }, state);
}

describe('clock', () => {
  it('deducts thinking time and adds the increment', () => {
    // 局时 10 分、步时 60 秒、加 5 秒
    const s = play(createGame(cfg(), roster, 0), ['h8'], 20 * S);
    expect(s.clock.remaining).toEqual([600 * S - 20 * S + 5 * S, 600 * S]);
    expect(s.clock.turnStart).toBe(20 * S);
  });

  it('deadline is the earlier of move time and game time', () => {
    const s = createGame(cfg(), roster, 0);
    expect(clockDeadline(s)).toEqual({ team: 0, at: 60 * S });
    const tight = createGame(cfg({ clock: { gameSeconds: 60, moveSeconds: 999, incrementSeconds: 0 } }), roster, 0);
    expect(clockDeadline(tight)!.at).toBe(60 * S);
  });

  it('rejects a move after the deadline; timeout loses', () => {
    const s = createGame(cfg(), roster, 0);
    expect(() => applyAction(s, { type: 'move', by: 'alice', x: 7, y: 7, at: 61 * S })).toThrow(GameError);
    expect(() => applyAction(s, { type: 'timeout', team: 0, at: 59 * S })).toThrow(GameError);
    const t = applyAction(s, { type: 'timeout', team: 0, at: 61 * S });
    expect(t.result).toEqual({ kind: 'win', winner: 1, reason: 'timeout' });
  });

  it('resume restarts the current step without charging downtime', () => {
    const s = applyAction(createGame(cfg(), roster, 0), { type: 'resume', at: 500 * S });
    expect(clockDeadline(s)!.at).toBe(560 * S);
    expect(s.clock.remaining[0]).toBe(600 * S);
  });
});

describe('undo', () => {
  it('works on any turn, needs at least one own move', () => {
    const one = play(createGame(cfg(), roster), ['h8']);
    expect(canRequestUndo(one, 0)).toBeNull();
    expect(canRequestUndo(one, 1)).toBe('undo-empty');
    const two = play(one, ['h9']);
    expect(canRequestUndo(two, 0)).toBeNull();
  });

  it('right after own move: removes only that move, same player moves again', () => {
    const s = play(createGame(cfg(), roster), ['h8', 'h9', 'i8']);
    const u = applyAction(s, { type: 'undo', by: 'alice', team: 0, accepted: true, at: 0 });
    expect(u.moves.map((m) => [m.x, m.y])).toEqual([
      [7, 7],
      [7, 6],
    ]);
    expect(currentTurn(u)!.userId).toBe('alice');
  });

  it('removes the opponent move and own move; same player moves again', () => {
    const s = play(createGame(cfg(), roster), ['h8', 'h9', 'i8', 'i9']);
    const u = applyAction(s, { type: 'undo', by: 'alice', team: 0, accepted: true, at: 0 });
    expect(u.moves.map((m) => [m.x, m.y])).toEqual([
      [7, 7],
      [7, 6],
    ]);
    expect(u.board.isEmpty(8, 7)).toBe(true);
    expect(currentTurn(u)!.userId).toBe('alice');
    expect(undoLeft(u, 0)).toBe(2);
  });

  it('a rejected request still uses one of the 3 tries', () => {
    let s = play(createGame(cfg(), roster), ['h8', 'h9']);
    for (let i = 0; i < 3; i++) s = applyAction(s, { type: 'undo', by: 'alice', team: 0, accepted: false, at: 0 });
    expect(s.moves).toHaveLength(2);
    expect(canRequestUndo(s, 0)).toBe('undo-limit');
    expect(() => applyAction(s, { type: 'undo', by: 'alice', team: 0, accepted: true, at: 0 })).toThrow(GameError);
  });

  it('in 2v2 the same team member re-plays the undone move', () => {
    const r: Roster = [['a1', 'a2'], ['b1', 'b2']];
    // a1 h8, b1 h9, a2 i8, b2 i9 → 轮到 a1
    const s = play(createGame(cfg({ teamSizes: [2, 2] }), r), ['h8', 'h9', 'i8', 'i9']);
    expect(currentTurn(s)!.userId).toBe('a1');
    const u = applyAction(s, { type: 'undo', by: 'a1', team: 0, accepted: true, at: 0 });
    // 撤回 b2 和 a2 的棋，轮到 a2 重下，然后 b2
    expect(currentTurn(u)!.userId).toBe('a2');
    const next = play(u, ['j8']);
    expect(currentTurn(next)!.userId).toBe('b2');
  });

  it('does not restore time', () => {
    const s = play(createGame(cfg(), roster, 0), ['h8', 'h9'], 10 * S);
    const before = s.clock.remaining[0];
    const u = applyAction(s, { type: 'undo', by: 'alice', team: 0, accepted: true, at: s.clock.turnStart + 7 * S });
    expect(u.clock.remaining[0]).toBe(before - 7 * S);
  });
});

describe('draw and replay', () => {
  it('agreed draw ends the game; rejected draw does not', () => {
    const s = play(createGame(cfg(), roster), ['h8']);
    // 任意回合都能提和：刚下完的一方也行
    expect(applyAction(s, { type: 'draw', by: 'alice', team: 0, accepted: true, at: 0 }).result).toEqual({ kind: 'draw', reason: 'agreed' });
    const no = applyAction(s, { type: 'draw', by: 'bob', team: 1, accepted: false, at: 0 });
    expect(no.result).toBeNull();
    const yes = applyAction(no, { type: 'draw', by: 'bob', team: 1, accepted: true, at: 0 });
    expect(yes.result).toEqual({ kind: 'draw', reason: 'agreed' });
  });

  it('replay reproduces clocks and undo counts', () => {
    let s = play(createGame(cfg(), roster, 1000), ['h8', 'h9', 'i8'], 3 * S);
    s = applyAction(s, { type: 'undo', by: 'bob', team: 1, accepted: false, at: s.clock.turnStart + S });
    const r = replay(s.config, s.roster, s.actions, 1000);
    expect(r.clock).toEqual(s.clock);
    expect(r.undoUsed).toEqual(s.undoUsed);
  });
});
