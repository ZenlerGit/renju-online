import { describe, expect, it } from 'vitest';
import { addDuoRound, duoPercent, duoStats, duoSeats, NEW_DUO_SCORE, type DuoMove, type DuoOutcome, type GameAction } from '../src/index.ts';

const a = { x: 7, y: 7 };
const b = { x: 8, y: 7 };
const sys = { x: 1, y: 1 };
const play = (rounds: DuoOutcome[], from = NEW_DUO_SCORE) => rounds.reduce((s, r) => addDuoRound(s, r), from);

describe('♥、🛡️ 和默契度', () => {
  it('连中三次换 🛡️，没猜中清零，★ 没点不影响', () => {
    expect(play(['hit', 'hit'])).toMatchObject({ hearts: 2, power: false });
    expect(play(['hit', 'none', 'hit', 'hit'])).toMatchObject({ hearts: 0, power: true, best: 3, total: 3 });
    expect(play(['hit', 'hit', 'miss', 'hit'])).toMatchObject({ hearts: 1, power: false, best: 2, hits: 3, total: 4 });
  });

  it('🛡️ 最多一个：♥ 停在满格，用掉后下一次猜中再换', () => {
    const full = play(['hit', 'hit', 'hit', 'hit', 'hit', 'hit', 'hit']);
    expect(full).toMatchObject({ hearts: 3, power: true });
    expect(play(['none', 'hit'], { ...full, power: false })).toMatchObject({ hearts: 0, power: true });
  });

  it('每手轮换放真点和猜', () => {
    expect([0, 1, 2, 3].map((n) => duoSeats(n))).toEqual([[0, 1], [1, 0], [0, 1], [1, 0]]);
  });

  it('默契度', () => {
    expect(duoPercent(NEW_DUO_SCORE)).toBeNull();
    expect(duoPercent(play(['hit', 'hit', 'miss']))).toBe(67);
  });
});

describe('从操作记录算成绩', () => {
  const mv = (duo: Partial<DuoMove>): GameAction => ({ type: 'move', by: 'x', ...a, at: 0, duo: { team: 0, star: a, guess: a, fakes: [], ...duo } });

  it('用 🛡️ 的一手不算；两队分开', () => {
    const three = [mv({}), mv({}), mv({})];
    expect(duoStats(three).teams[0]).toMatchObject({ power: true, hearts: 0, hits: 3 });
    expect(duoStats([...three, mv({ used: true })]).teams[0]).toMatchObject({ power: false, hearts: 0, hits: 3, total: 3 });
    expect(duoStats([mv({ team: 1 })]).teams.map((t) => t.hits)).toEqual([0, 1]);
    expect(duoStats([mv({}), mv({})], 2).teams[0].power).toBe(true);
  });

  it('骗到：猜错并且猜的是对手放的假点', () => {
    const fakes = [{ ...b, by: 'foe' }];
    expect(duoStats([mv({ guess: b, fakes }), mv({ fakes }), mv({ guess: sys, fakes })]).fooled).toEqual({ foe: 1 });
    expect(duoStats([mv({ guess: b, fakes: [b] })]).fooled).toEqual({});
  });
});
