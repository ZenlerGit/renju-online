import { describe, expect, it } from 'vitest';
import { addSyncRound, NEW_SYNC_SCORE, revealSync, syncPercent, spendSyncPower, type SyncReveal } from '../src/duo/sync.ts';

const a = { x: 7, y: 7 };
const b = { x: 8, y: 7 };
const sys = { x: 1, y: 1 };
const play = (rounds: SyncReveal['outcome'][], from = NEW_SYNC_SCORE) => rounds.reduce(addSyncRound, from);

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
    expect(play(['none', 'hit'], spendSyncPower(full))).toMatchObject({ hearts: 0, power: true });
  });

  it('用了道具重下的那一手不算 ♥ 也不清零', () => {
    const s = spendSyncPower(play(['hit', 'hit', 'hit', 'hit']));
    expect(s).toMatchObject({ hearts: 1, power: false });
    expect(play(['miss'], s)).toMatchObject({ hearts: 1, total: 4 });
    expect(play(['miss', 'miss'], s)).toMatchObject({ hearts: 0, total: 5 });
  });

  it('默契度', () => {
    expect(syncPercent(NEW_SYNC_SCORE)).toBeNull();
    expect(syncPercent(play(['hit', 'hit', 'miss']))).toBe(67);
  });
});
