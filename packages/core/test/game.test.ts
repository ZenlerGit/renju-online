import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyConfigPatch,
  createGame,
  currentTurn,
  defaultConfig,
  GameError,
  movesFromString,
  movesToString,
  parseCoord,
  replay,
  sanitizeNickname,
  sanitizeAvatar,
  avatarImage,
  toCoord,
  type GameAction,
  type GameConfig,
  type GameState,
  type Roster,
} from '../src/index.ts';

const cfg = (over: Partial<GameConfig> = {}): GameConfig => ({ ...defaultConfig(), ...over });

function play(state: GameState, coords: string[]): GameState {
  return coords.reduce((s, c) => {
    const p = parseCoord(c)!;
    const turn = currentTurn(s)!;
    return applyAction(s, { type: 'move', by: turn.userId, x: p.x, y: p.y, at: 0 });
  }, state);
}

describe('coordinates', () => {
  it('round-trips H8 and corners', () => {
    expect(toCoord({ x: 7, y: 7 })).toBe('H8');
    expect(parseCoord('a15')).toEqual({ x: 0, y: 0 });
    expect(parseCoord('O1')).toEqual({ x: 14, y: 14 });
    expect(parseCoord('p1')).toBeNull();
    expect(parseCoord('a16')).toBeNull();
  });

  it('move strings round-trip', () => {
    const pts = movesFromString('h8i9j10a1');
    expect(movesToString(pts)).toBe('h8i9j10a1');
  });
});

describe('1v1 freestyle', () => {
  const roster: Roster = [['alice'], ['bob']];

  it('first team plays black and turns alternate', () => {
    let s = createGame(cfg(), roster);
    expect(currentTurn(s)).toMatchObject({ team: 0, userId: 'alice', stone: 'black' });
    s = play(s, ['h8']);
    expect(currentTurn(s)).toMatchObject({ team: 1, userId: 'bob', stone: 'white' });
  });

  it('firstTeam = 1 gives black to team 1', () => {
    const s = createGame(cfg({ firstTeam: 1 }), roster);
    expect(currentTurn(s)).toMatchObject({ team: 1, userId: 'bob', stone: 'black' });
  });

  it('rejects out-of-turn, occupied and off-board moves', () => {
    const s = play(createGame(cfg(), roster), ['h8']);
    const err = (a: GameAction) => {
      try {
        applyAction(s, a);
      } catch (e) {
        return (e as GameError).code;
      }
      return null;
    };
    expect(err({ type: 'move', by: 'alice', x: 0, y: 0, at: 0 })).toBe('not-your-turn');
    expect(err({ type: 'move', by: 'bob', x: 7, y: 7, at: 0 })).toBe('occupied');
    expect(err({ type: 'move', by: 'bob', x: 15, y: 0, at: 0 })).toBe('out-of-board');
  });

  it('five in a row wins, and six also wins in freestyle', () => {
    const five = play(createGame(cfg(), roster), ['a1', 'a3', 'b1', 'b3', 'c1', 'c3', 'd1', 'd3', 'e1']);
    expect(five.result).toEqual({ kind: 'win', winner: 0, reason: 'five' });
    expect(() => applyAction(five, { type: 'move', by: 'bob', x: 4, y: 12, at: 0 })).toThrow(GameError);

    const six = play(createGame(cfg(), roster), ['a1', 'a3', 'b1', 'b3', 'c1', 'c3', 'e1', 'e3', 'f1', 'f3', 'd1']);
    expect(six.result).toEqual({ kind: 'win', winner: 0, reason: 'five' });
  });

  it('diagonal five wins', () => {
    const s = play(createGame(cfg(), roster), ['a1', 'a5', 'b2', 'a6', 'c3', 'a7', 'd4', 'a8', 'e5']);
    expect(s.result).toMatchObject({ winner: 0 });
  });

  it('resign gives the win to the other team', () => {
    const s = applyAction(createGame(cfg(), roster), { type: 'resign', by: 'bob', team: 1, at: 0 });
    expect(s.result).toEqual({ kind: 'win', winner: 0, reason: 'resign' });
  });

  it('replay reproduces the same state', () => {
    const s = play(createGame(cfg(), roster), ['h8', 'h9', 'i8']);
    const r = replay(s.config, s.roster, s.actions);
    expect(r.moves).toEqual(s.moves);
    expect(currentTurn(r)).toEqual(currentTurn(s));
  });
});

describe('team rotation', () => {
  it('2v2 goes A1 → B1 → A2 → B2 → A1', () => {
    let s = createGame(cfg({ teamSizes: [2, 2] }), [['a1', 'a2'], ['b1', 'b2']]);
    const order: string[] = [];
    for (const c of ['h8', 'h9', 'h10', 'h11', 'h12']) {
      order.push(currentTurn(s)!.userId);
      s = play(s, [c]);
    }
    expect(order).toEqual(['a1', 'b1', 'a2', 'b2', 'a1']);
  });

  it('uneven teams (3 vs 1) rotate inside each team independently', () => {
    let s = createGame(cfg({ teamSizes: [3, 1] }), [['a1', 'a2', 'a3'], ['b1']]);
    const order: string[] = [];
    for (const c of ['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1']) {
      order.push(currentTurn(s)!.userId);
      s = play(s, [c]);
    }
    expect(order).toEqual(['a1', 'b1', 'a2', 'b1', 'a3', 'b1', 'a1']);
  });
});

describe('config patches', () => {
  it('clamps team sizes to 1–4 and keeps clocks finite', () => {
    const c = applyConfigPatch(defaultConfig(), { teamSizes: [0, 12], clock: { moveSeconds: 5000, gameSeconds: -1 } });
    expect(c.teamSizes).toEqual([1, 4]);
    expect(c.clock.moveSeconds).toBe(999);
    expect(c.clock.gameSeconds).toBe(60);
  });

  it('accepts available openings and ignores unknown ones', () => {
    expect(applyConfigPatch(defaultConfig(), { opening: 'rif' }).opening).toBe('rif');
    expect(applyConfigPatch(defaultConfig(), { opening: 'bogus' as never }).opening).toBe('none');
  });
});

describe('nicknames', () => {
  it('trims and limits to 12 characters', () => {
    expect(sanitizeNickname('  小明  ')).toBe('小明');
    expect(sanitizeNickname('一二三四五六七八九十十一十二')).toBe('一二三四五六七八九十十一');
    expect(sanitizeNickname('   ')).toBeNull();
    expect(sanitizeNickname(42)).toBeNull();
    // 头像：默认里的、上传过的可以；其他（含路径穿越）当没选
    expect(sanitizeAvatar('🐱')).toBe('🐱');
    expect(sanitizeAvatar('🐢')).toBe('');
    expect(sanitizeAvatar('u:0123456789abcdef.webp')).toBe('u:0123456789abcdef.webp');
    expect(sanitizeAvatar('u:../../etc/passwd')).toBe('');
    expect(avatarImage('u:0123456789abcdef.jpg')).toBe('/avatars/0123456789abcdef.jpg');
    expect(avatarImage('🐱')).toBeNull();
  });
});
