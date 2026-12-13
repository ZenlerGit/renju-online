import { describe, expect, it } from 'vitest';
import {
  applyAction,
  canReadChat,
  createGame,
  currentTurn,
  defaultConfig,
  GameError,
  parseCoord,
  replay,
  sanitizeChat,
  writableChannels,
  type GameState,
  type Roster,
} from '../src/index.ts';

function play(state: GameState, coords: string[]): GameState {
  return coords.reduce((s, c) => {
    const p = parseCoord(c)!;
    return applyAction(s, { type: 'move', by: currentTurn(s)!.userId, x: p.x, y: p.y, at: 0 });
  }, state);
}

describe('substitute', () => {
  const roster: Roster = [['a1', 'a2'], ['b1', 'b2']];
  const cfg = { ...defaultConfig(), teamSizes: [2, 2] as [number, number] };

  it('the substitute takes the same seat and the turn order is unchanged', () => {
    let s = play(createGame(cfg, roster), ['h8', 'h9']); // 轮到 a2
    expect(currentTurn(s)!.userId).toBe('a2');
    s = applyAction(s, { type: 'substitute', team: 0, seat: 1, from: 'a2', to: 'x', at: 0 });
    expect(currentTurn(s)!.userId).toBe('x');
    expect(s.roster[0]).toEqual(['a1', 'x']);
    expect(s.moves[0]!.by).toBe('a1'); // 历史不变
    const r = replay(s.config, roster, s.actions);
    expect(r.roster).toEqual(s.roster);
  });

  it('rejects a wrong seat or a player already in the game', () => {
    const s = createGame(cfg, roster);
    expect(() => applyAction(s, { type: 'substitute', team: 0, seat: 0, from: 'a2', to: 'x', at: 0 })).toThrow(GameError);
    expect(() => applyAction(s, { type: 'substitute', team: 0, seat: 1, from: 'a2', to: 'b1', at: 0 })).toThrow(GameError);
  });
});

describe('chat visibility', () => {
  const inGame = { channel: 'public' as const, gameId: 'g1' };

  it('single mode: everyone talks in public', () => {
    expect(writableChannels('single', 0, true)).toEqual(['public']);
    expect(canReadChat(inGame, 'single', 0, 'g1')).toBe(true);
  });

  it('split mode: players cannot read spectators during the game', () => {
    expect(writableChannels('split', 'spectator', true)).toEqual(['public']);
    expect(writableChannels('split', 1, true)).toEqual(['players']);
    expect(canReadChat(inGame, 'split', 0, 'g1')).toBe(false);
    expect(canReadChat(inGame, 'split', 'spectator', 'g1')).toBe(true);
    expect(canReadChat({ channel: 'players', gameId: 'g1' }, 'split', 'spectator', 'g1')).toBe(true);
  });

  it('team mode: team chat is private until the game ends', () => {
    expect(writableChannels('team', 0, true)).toEqual(['players', 'team0']);
    const msg = { channel: 'team0' as const, gameId: 'g1' };
    expect(canReadChat(msg, 'team', 0, 'g1')).toBe(true);
    expect(canReadChat(msg, 'team', 1, 'g1')).toBe(false);
    expect(canReadChat(msg, 'team', 'spectator', 'g1')).toBe(false);
    // 赛后（没有进行中的对局，或已开始下一局）公开
    expect(canReadChat(msg, 'team', 1, null)).toBe(true);
    expect(canReadChat(msg, 'team', 1, 'g2')).toBe(true);
  });

  it('only public outside of games', () => {
    expect(writableChannels('team', 0, false)).toEqual(['public']);
  });

  it('sanitizes and limits to 200 characters', () => {
    expect(sanitizeChat('  好棋\n ')).toBe('好棋');
    expect(sanitizeChat('a'.repeat(300))).toHaveLength(200);
    expect(sanitizeChat('   ')).toBeNull();
  });
});

describe('对局中切换聊天模式', () => {
  it('已发的消息按发送时的模式决定谁能看', () => {
    // 在“一个频道”模式下发的公共消息，切到“分开”后玩家仍能看到
    const before = { channel: 'public' as const, gameId: 'g1', mode: 'single' as const };
    expect(canReadChat(before, 'split', 0, 'g1')).toBe(true);
    // 切换之后发到观众频道的消息，玩家看不到
    const after = { channel: 'public' as const, gameId: 'g1', mode: 'split' as const };
    expect(canReadChat(after, 'split', 0, 'g1')).toBe(false);
    expect(canReadChat(after, 'single', 0, 'g1')).toBe(false);
    // 旧数据没有 mode：按当前模式
    expect(canReadChat({ channel: 'public', gameId: 'g1' }, 'single', 0, 'g1')).toBe(true);
  });
});
