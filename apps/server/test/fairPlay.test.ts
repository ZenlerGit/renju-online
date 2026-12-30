import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FAIR_CONFIG, DEFAULT_MATCH_CONFIG, DEFAULT_SITE_CONFIG, type FairConfig, type GameResult, type RoomView, type ServerMessage } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { EconomyService } from '../src/economy/service.ts';
import { Store } from '../src/db.ts';
import { PersonaService } from '../src/match/personas.ts';
import { MatchService } from '../src/match/service.ts';
import { RoomManager } from '../src/rooms.ts';
import { setCurrentSite } from '../src/site.ts';

const A = 'aaaaaaaa';
const B = 'bbbbbbbb';
let store: Store;
let n = 0;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  store = await Store.open(':memory:');
});
afterEach(() => vi.useRealTimers());

describe('防刷记录', () => {
  const play = (teams: [string[], string[]], result: GameResult, moves = 40, humans = [A, B], cfg: Partial<FairConfig> = {}) =>
    store.fair.judge({ id: `g${++n}`, roster: teams, result, moves }, humans, () => 9, { ...DEFAULT_FAIR_CONFIG, ...cfg });
  const win = (winner: 0 | 1, reason: 'five' | 'resign' = 'five'): GameResult => ({ kind: 'win', winner, reason });
  const seen = (userId: string, ip: string | null, ua: string | null) =>
    store.addUserEvent({ event: 'visit', userId, nickname: null, roomId: null, mode: null, detail: null, ip, ua, at: Date.now() });

  it('重复对局从存下的记录里数，有机器人的局不数；后台按一对人汇总', () => {
    for (let i = 0; i < 5; i++) expect(play([[A, 'x'], [B, 'y']], win(0)).counts).toBe(false);
    expect(play([[A], [B]], win(0)).shares[A]!.weight).toBe(1);
    expect(play([[B], [A]], win(0)).shares[A]!.weight).toBe(1);
    expect(play([[A], [B]], win(1, 'resign'), 2)).toMatchObject({ early: 0, shares: { [A]: { weight: 1 }, [B]: { weight: 0.6 } } });
    const r = store.fair.report(0);
    expect(r).toMatchObject({ games: 8, bot: 5, cut: 1, early: 1 });
    expect(r.pairs).toMatchObject([{ a: A, b: B, games: 3, wins: [1, 2], early: [1, 0], cut: 1, marks: [] }]);
    vi.advanceTimersByTime(25 * 3_600_000);
    expect(play([[A], [B]], win(0)).shares[A]!.weight).toBe(1);
  });

  it('清理：只删到期的', () => {
    play([[A], [B]], win(0));
    vi.advanceTimersByTime(2 * 86_400_000);
    play([[A], [B]], win(0));
    expect(store.fair.cleanup(Date.now() - 86_400_000)).toBe(1);
    expect(store.fair.report(0).games).toBe(1);
    expect(store.fair.cleanup(Date.now() - 86_400_000)).toBe(0);
  });

  it('网络和浏览器都一样才标；只存标记，不存网络地址；平常的不进名单', () => {
    seen(A, '10.0.0.1', '甲浏览器');
    seen(B, '10.0.0.1', '乙浏览器');
    seen(B, null, null);
    expect(play([[A], [B]], win(0)).marks).toEqual([]);
    expect(store.fair.report(0).pairs).toEqual([]);
    seen(B, '10.0.0.1', '甲浏览器');
    expect(play([[A], [B]], win(0), 40, [A, B], { sameDevice: false }).marks).toEqual([]);
    const v = play([[A], [B]], win(0));
    expect(v.marks).toEqual([{ a: A, b: B, why: 'device' }]);
    expect(JSON.stringify(v)).not.toContain('10.0.0.1');
    expect(store.fair.report(0).pairs[0]!.marks).toEqual(['device']);
  });
});

describe('排位接上防刷', () => {
  /** 甲乙连下 n 局排位，乙每局开局就认输；返回甲每局涨多少、看到的提示，和乙最后下过几局 */
  const rank = (fair: Partial<FairConfig>, rounds: number) => {
    setCurrentSite({ ...structuredClone(DEFAULT_SITE_CONFIG), match: { ...structuredClone(DEFAULT_MATCH_CONFIG), enabled: true, range: { ...DEFAULT_MATCH_CONFIG.range, start: 3000, max: 3000 } }, fair: { ...DEFAULT_FAIR_CONFIG, placementGames: 0, ...fair } }, 1);
    const rooms = new RoomManager(store);
    const account = new AccountService(store);
    const match = new MatchService(store, rooms, account, new PersonaService(store, rooms), new EconomyService(store, account));
    const score = (id: string) => store.match.ratings(id)['1']?.score ?? 1200;
    const ups: number[] = [];
    const notes: RoomView['match'][] = [];
    for (let i = 0; i < rounds; i++) {
      const was = score(A);
      const me = { nickname: '甲', want: { mode: 'rank' } };
      match.poll(A, me);
      const r = match.poll(B, me);
      if (r.state !== 'found') throw new Error('没配上');
      match.poll(A, me);
      const room = rooms.get(r.roomId)!;
      for (const id of [A, B]) room.join(id, id, { send: (m: ServerMessage) => void (id === A && m.t === 'room' && (notes[i] = m.room.match)), close: () => {} });
      room.broadcast();
      vi.advanceTimersByTime(5_000);
      expect(room.resign(B)).toBeUndefined();
      room.broadcast();
      for (const id of [A, B]) room.leave(id);
      ups.push(score(A) - was);
    }
    match.stop();
    rooms.stop();
    return { ups, notes, games: store.match.ratings(B)['1']!.games };
  };
  afterEach(() => setCurrentSite(structuredClone(DEFAULT_SITE_CONFIG), 0));

  it('只记录：分照常涨跌，记录里看得到会打折', () => {
    const { ups, notes } = rank({}, 5);
    expect(notes.every((m) => m?.changes?.[A] && !m.fair)).toBe(true);
    expect(ups.every((d) => d > 0)).toBe(true);
    expect(store.fair.report(0)).toMatchObject({ games: 5, cut: 3, early: 5 });
  });

  it('生效：重复赢同一个人越涨越少直到不涨，开局就退的每局都算输', () => {
    const { ups, notes, games } = rank({ apply: true }, 5);
    expect(notes.map((m) => m?.fair?.[A])).toEqual([undefined, undefined, { percent: 60, why: 'repeat' }, { percent: 30, why: 'repeat' }, { percent: 0, why: 'repeat' }]);
    expect(notes[4]!.changes![A]).toBeUndefined();
    expect(notes[4]!.fair![B]).toBeUndefined();
    expect(ups[0]).toBeGreaterThan(0);
    expect(ups[4]).toBe(0);
    expect(games).toBe(5);
  });
});
