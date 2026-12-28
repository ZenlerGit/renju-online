import { describe, expect, it } from 'vitest';
import { DEFAULT_FAIR_CONFIG as C, fairNote, fairText, fairWeight, judgeFair, mailbox, normalizeFair, type FairGame, type FairPlayer } from '../src/index.ts';

const H = 3_600_000;
const NOW = 1000 * H;
const P = (id: string, more: Partial<FairPlayer> = {}): FairPlayer => ({ id, games: 20, ...more });
const game = (more: Partial<FairGame> = {}): FairGame => ({ teams: [[P('a')], [P('b')]], result: { kind: 'win', winner: 0, reason: 'five' }, moves: 40, at: NOW, past: [], ...more });
const met = (n: number, hoursAgo = 1, teams: [string[], string[]] = [['b'], ['a']]) => Array.from({ length: n }, () => ({ at: NOW - hoursAgo * H, teams }));
const weights = (g: FairGame, c = C) => Object.fromEntries(Object.entries(judgeFair(g, c).shares).map(([id, s]) => [id, s.weight]));

describe('防刷', () => {
  it('平常的一局照常算', () => {
    expect(judgeFair(game(), C)).toEqual({ counts: true, early: null, marks: [], shares: { a: { weight: 1, why: [], placing: false }, b: { weight: 1, why: [], placing: false } } });
  });

  it('同样两个人短时间里越下算得越少，换先后手也算；过了时间重新算', () => {
    expect([0, 1, 2, 3, 4, 9].map((n) => weights(game({ past: met(n) })).a)).toEqual([1, 1, 0.6, 0.3, 0, 0]);
    expect(judgeFair(game({ past: met(4) }), C)).toMatchObject({ counts: false, shares: { b: { why: ['repeat'] } } });
    expect(weights(game({ past: met(9, 24) })).a).toBe(1);
    expect(weights(game({ past: met(9, 1, [['a'], ['c']]) })).a).toBe(1);
  });

  it('2 对 2：只看对面的人，同队的不算；各算各的', () => {
    const teams: FairGame['teams'] = [[P('a'), P('c')], [P('b'), P('d')]];
    expect(weights(game({ teams, past: met(3) }))).toEqual({ a: 0.3, b: 0.3, c: 1, d: 1 });
    expect(weights(game({ teams, past: met(3, 1, [['a', 'c'], ['x', 'y']]) }))).toEqual({ a: 1, b: 1, c: 1, d: 1 });
  });

  it('没下几手就认输、超时、掉线：算输的一方足额算；下满了或正常输不算提前退', () => {
    for (const reason of ['resign', 'timeout', 'away'] as const) {
      const v = judgeFair(game({ moves: 3, result: { kind: 'win', winner: 0, reason }, past: met(4) }), C);
      expect(v).toMatchObject({ early: 1, counts: true, shares: { a: { weight: 0 }, b: { weight: 1 } } });
      expect(judgeFair(game({ moves: C.earlyMoves, result: { kind: 'win', winner: 0, reason } }), C).early).toBeNull();
    }
    expect(judgeFair(game({ moves: 9 }), C).early).toBeNull();
    expect(judgeFair(game({ moves: 3, result: { kind: 'draw', reason: 'agreed' } }), C).early).toBeNull();
  });

  it('有机器人的局谁都不算，提前退也不算', () => {
    const v = judgeFair(game({ teams: [[P('a')], [P('x', { bot: true })]], moves: 2, result: { kind: 'win', winner: 1, reason: 'resign' } }), C);
    expect(v).toMatchObject({ counts: false, shares: { a: { weight: 0, why: ['bot'] }, x: { weight: 0 } } });
  });

  it('定级期：自己照常算，已经定级的对手打折；和重复的折扣相乘', () => {
    const teams: FairGame['teams'] = [[P('a', { games: 4 })], [P('b')]];
    expect(judgeFair(game({ teams }), C).shares).toEqual({ a: { weight: 1, why: [], placing: true }, b: { weight: 0.5, why: ['placing'], placing: false } });
    expect(weights(game({ teams, past: met(2) }))).toEqual({ a: 0.6, b: 0.3 });
    expect(weights(game({ teams: [[P('a', { games: 0 })], [P('b', { games: 0 })]] }))).toEqual({ a: 1, b: 1 });
    expect(weights(game({ teams: [[P('a', { games: 5 })], [P('b')]] }))).toEqual({ a: 1, b: 1 });
  });

  it('同邮箱、同设备只标出来，照常算分；同队的不标', () => {
    const same = { email: 'Tom.X+1@gmail.com', devices: ['d1', 'd2'] };
    const teams: FairGame['teams'] = [[P('a', same)], [P('b', { email: 'tomx@googlemail.com', devices: ['d2'] })]];
    expect(judgeFair(game({ teams }), C)).toMatchObject({ marks: [{ a: 'a', b: 'b', why: 'email' }, { a: 'a', b: 'b', why: 'device' }], shares: { a: { weight: 1 }, b: { weight: 1 } } });
    expect(judgeFair(game({ teams }), { ...C, sameDevice: false }).marks).toHaveLength(1);
    expect(judgeFair(game({ teams: [[P('a', same), P('c', same)], [P('b'), P('d')]] }), C).marks).toEqual([]);
    expect(mailbox('a.b+c@qq.com')).toBe('a.b@qq.com');
  });

  it('只记录时权重都是 1，生效了才打折；没有的人不算', () => {
    const v = judgeFair(game({ past: met(3) }), C);
    expect(fairWeight(v, 'a', C)).toBe(1);
    expect(fairWeight(v, 'a', { ...C, apply: true })).toBe(0.3);
    expect(fairWeight(v, 'zz', { ...C, apply: true })).toBe(0);
  });

  it('给玩家看的提示：只在生效且打了折时有；有机器人的局不说原因', () => {
    const on = { ...C, apply: true };
    const say = (g: FairGame, id: string) => { const n = fairNote(judgeFair(g, on), id, on); return n && fairText(n); };
    expect(fairNote(judgeFair(game({ past: met(9) }), C), 'a', C)).toBeNull();
    expect(say(game(), 'a')).toBeNull();
    expect(say(game({ past: met(2) }), 'a')).toBe('和同一个人下多了，这局算 60%');
    expect(say(game({ past: met(9) }), 'a')).toBe('和同一个人下多了，这局不算分');
    const teams: FairGame['teams'] = [[P('a', { games: 0 })], [P('b')]];
    expect(say(game({ teams }), 'a')).toBeNull();
    expect(say(game({ teams }), 'b')).toBe('对手还在定级，这局算 50%');
    const bot = judgeFair(game({ teams: [[P('a')], [P('x', { bot: true })]] }), on);
    expect(fairNote(bot, 'a', on)).toEqual({ percent: 0 });
    expect(fairText({ percent: 0 })).toBe('这局不算分');
  });

  it('设置不合法的换成默认', () => {
    expect(normalizeFair(undefined)).toEqual(C);
    expect(normalizeFair({ apply: 'yes', repeatHours: 0, repeatPercents: [100, 200, 'x', 50], earlyMoves: 8, sameDevice: false })).toEqual({ ...C, repeatPercents: [100, 50], earlyMoves: 8, sameDevice: false });
    expect(normalizeFair({ keepDays: 7 }).keepDays).toBe(90);
    expect(normalizeFair({ keepDays: 30 }).keepDays).toBe(30);
    expect(normalizeFair({ repeatPercents: [] }).repeatPercents).toEqual(C.repeatPercents);
  });
});
