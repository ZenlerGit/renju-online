import { describe, expect, it } from 'vitest';
import { addDuoRound, duoPercent, duoStats, NEW_DUO_SCORE, revealSync, spendDuoPower, type DuoMove, type DuoOutcome, type GameAction } from '../src/index.ts';

const a = { x: 7, y: 7 };
const b = { x: 8, y: 7 };
const sys = { x: 1, y: 1 };
const play = (rounds: DuoOutcome[], from = NEW_DUO_SCORE) => rounds.reduce((s, r) => addDuoRound(s, r), from);

describe('同心点', () => {
  it('揭晓：点到一起、没点到一起、超时没点', () => {
    const r = (star: typeof a | null, guess: typeof a | null) => revealSync({ star, guess }, () => sys);
    expect(r(a, { ...a })).toEqual({ point: a, outcome: 'hit' });
    expect(r(a, b)).toEqual({ point: a, outcome: 'miss' });
    expect(r(a, null)).toEqual({ point: a, outcome: 'miss' });
    expect(r(null, b)).toEqual({ point: b, outcome: 'none' });
    expect(r(null, null)).toEqual({ point: sys, outcome: 'none' });
  });

  it('连中三次换道具，没点到一起清零，★ 没点不影响', () => {
    expect(play(['hit', 'hit'])).toMatchObject({ hearts: 2, power: false });
    expect(play(['hit', 'none', 'hit', 'hit'])).toMatchObject({ hearts: 0, power: true, best: 3, total: 3 });
    expect(play(['hit', 'hit', 'miss', 'hit'])).toMatchObject({ hearts: 1, power: false, best: 2, hits: 3, total: 4 });
  });

  it('道具最多一个：♥ 停在满格，用掉后下一次点中再换', () => {
    const full = play(['hit', 'hit', 'hit', 'hit', 'hit', 'hit', 'hit']);
    expect(full).toMatchObject({ hearts: 3, power: true });
    expect(play(['none', 'hit'], spendDuoPower(full))).toMatchObject({ hearts: 0, power: true });
  });

  it('用了道具重下的那一手不算 ♥ 也不清零', () => {
    const s = spendDuoPower(play(['hit', 'hit', 'hit', 'hit']));
    expect(s).toMatchObject({ hearts: 1, power: false });
    expect(play(['miss'], s)).toMatchObject({ hearts: 1, total: 4 });
    expect(play(['miss', 'miss'], s)).toMatchObject({ hearts: 0, total: 5 });
  });

  it('默契度', () => {
    expect(duoPercent(NEW_DUO_SCORE)).toBeNull();
    expect(duoPercent(play(['hit', 'hit', 'miss']))).toBe(67);
  });
});

describe('从操作记录算成绩', () => {
  const mv = (duo: Partial<DuoMove>): GameAction => ({ type: 'move', by: 'x', ...a, at: 0, duo: { team: 0, star: a, guess: a, fakes: [], ...duo } });

  it('用道具的一手不算；↩ 之后重下的一手不算；两队分开', () => {
    const three = [mv({}), mv({}), mv({})];
    expect(duoStats(three).teams[0]).toMatchObject({ power: true, hearts: 0, hits: 3 });
    expect(duoStats([...three, mv({ used: true })]).teams[0]).toMatchObject({ power: false, hearts: 0, hits: 3, total: 3 });
    const undo: GameAction = { type: 'duoUndo', by: 'x', team: 0, at: 0 };
    expect(duoStats([...three, undo, mv({ guess: b }), mv({})]).teams[0]).toMatchObject({ power: false, hearts: 1, total: 4 });
    expect(duoStats([mv({ team: 1 })]).teams.map((t) => t.hits)).toEqual([0, 1]);
    expect(duoStats([mv({}), mv({})], 2).teams[0].power).toBe(true);
  });

  it('骗到：猜错并且猜的是对手放的假点', () => {
    const fakes = [{ ...b, by: 'foe' }];
    expect(duoStats([mv({ guess: b, fakes }), mv({ fakes }), mv({ guess: sys, fakes })]).fooled).toEqual({ foe: 1 });
    expect(duoStats([mv({ guess: b, fakes: [b] })]).fooled).toEqual({});
  });
});
