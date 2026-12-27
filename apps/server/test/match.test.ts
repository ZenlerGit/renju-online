import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATCH_CONFIG, DEFAULT_SITE_CONFIG, matchRange, newRating, normalizeMatch, normalizeSiteConfig, rankLabel, rankOf, type MatchConfig, type MatchStyle, type Rating, type RoomView, type ServerMessage } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { pairUp, splitTeams, type Ticket } from '../src/match/pair.ts';
import { rateGame, rateSamples } from '../src/match/rate.ts';
import { MatchService } from '../src/match/service.ts';
import { RoomManager } from '../src/rooms.ts';
import { setCurrentSite } from '../src/site.ts';

const cfg = (style: MatchStyle, more: Partial<MatchConfig> = {}): MatchConfig => ({ ...structuredClone(DEFAULT_MATCH_CONFIG), enabled: true, style, ...more });
const RC = DEFAULT_MATCH_CONFIG.rating;
const rated = (score: number): Rating => ({ ...newRating(RC), score, games: 9 });
const T = (userId: string, since: number, more: Partial<Ticket> = {}): Ticket => ({ userId, nickname: userId, since, ratings: {}, want: { rules: ['freestyle'], speeds: ['fast'], sizes: [1] }, ...more });
const ids = (g: { players: Ticket[] }) => g.players.map((p) => p.userId);

describe('配对', () => {
  it('一键：先来先配，落单的继续等，到点补机器人', () => {
    const list = [T('c', 3), T('a', 1), T('b', 2)];
    expect(pairUp(list, cfg('quick'), 1000).map(ids)).toEqual([['a', 'b']]);
    expect(pairUp([T('a', 0)], cfg('quick'), 29_999)).toEqual([]);
    expect(pairUp([T('a', 0)], cfg('quick'), 30_000)[0]).toMatchObject({ bots: 1, size: 1 });
    expect(pairUp([T('a', 0)], cfg('quick', { bot: false }), 9e6)).toEqual([]);
  });

  it('段位：挑分最近的，等久了放宽', () => {
    const c = cfg('rank', { bot: false });
    const a = T('a', 0, { ratings: { freestyle: rated(1500) } });
    const far = T('far', 0, { ratings: { freestyle: rated(1580) } });
    const near = T('near', 0, { ratings: { freestyle: rated(1490) } });
    expect(ids(pairUp([a, far, near], c, 0)[0]!)).toEqual(['a', 'near']);
    const top = T('top', 9_000, { ratings: { freestyle: rated(1700) } });
    expect(matchRange(c, 9_000)).toBe(150);
    expect(pairUp([a, top], c, 9_000)).toEqual([]);
    expect(pairUp([a, top], c, 10_000)).toHaveLength(1);
    expect(matchRange(c, 9e6)).toBe(c.range.max);
  });

  it('自己挑：有一样对得上才开；2 对 2 要四个人，到点用机器人补齐', () => {
    const c = cfg('pick');
    const renju = T('r', 0, { want: { rules: ['renju'], speeds: ['fast', 'slow'], sizes: [1] } });
    const both = T('b', 1, { want: { rules: ['freestyle', 'renju'], speeds: ['slow'], sizes: [1, 2] } });
    expect(pairUp([renju, T('f', 0)], c, 10)).toEqual([]);
    expect(pairUp([renju, both], c, 10)[0]).toMatchObject({ rule: 'renju', speed: 'slow', size: 1 });
    const four = ['a', 'b', 'c', 'd'].map((x, i) => T(x, i, { want: { rules: ['freestyle'], speeds: ['fast'], sizes: [2] } }));
    expect(pairUp(four.slice(0, 3), c, 100)).toEqual([]);
    expect(ids(pairUp(four, c, 100)[0]!)).toHaveLength(4);
    const short = pairUp(four.slice(0, 2), c, 30_000)[0]!;
    expect(short.bots).toBe(2);
    expect(splitTeams(short, c).map((t) => t.map((p) => p?.userId ?? null))).toEqual([['a', null], ['b', null]]);
    const scored = pairUp([1100, 1500, 1400, 1200].map((s, i) => T(`p${s}`, i, { want: four[0]!.want, ratings: { 'freestyle:2': rated(s) } })), c, 100)[0]!;
    expect(splitTeams(scored, c).map((t) => t.map((p) => p!.userId))).toEqual([['p1500', 'p1100'], ['p1400', 'p1200']]);
  });

  it('应战台：不自动配真人', () => {
    expect(pairUp([T('a', 0), T('b', 0)], cfg('board'), 1000)).toEqual([]);
    expect(pairUp([T('a', 0)], cfg('board'), 30_000)[0]!.bots).toBe(1);
  });
});

describe('段位', () => {
  it('赢了涨、输了跌，赢强的涨得多；没定级只显示进度', () => {
    const one = (a: number, b: number) => rateGame([[rated(a)], [rated(b)]], 1, RC).flat() as [Rating, Rating];
    const [w, l] = one(1200, 1200);
    expect(w.score).toBeGreaterThan(1200);
    expect(l.score).toBeLessThan(1200);
    const [up] = one(1200, 1500);
    expect(up.score).toBeGreaterThan(w.score);
    expect(rankLabel({ score: 1200, games: 2 }, RC)).toBe('定级 2/5');
    expect(rankLabel({ score: 1200, games: 5 }, RC)).toBe('6级');
    expect([0, 1575, 1650, 9999].map((s) => rankOf(s, RC).name)).toEqual(['10级', '1级', '一段', '九段']);
    expect(rankOf(130, { ...RC, ranks: ['铜', '银'], base: 100, step: 20 }).name).toBe('银');
  });

  it('2 对 2：同队一起涨跌，和棋同分不动，赢强队涨得多，拿不准的动得多', () => {
    const team = (s: number, rd = 200): Rating[] => [0, 1].map(() => ({ ...rated(s), rd }));
    const [win, lose] = rateGame([team(1200), team(1200)], 1, RC);
    for (const r of win) expect(r.score).toBeGreaterThan(1200);
    for (const r of lose) expect(r.score).toBeLessThan(1200);
    expect(rateGame([team(1200), team(1200)], 0, RC)[1][0]!.score).toBeCloseTo(win[0]!.score);
    expect(rateGame([team(1200), team(1200)], 0.5, RC)[0][0]!.score).toBeCloseTo(1200);
    expect(rateGame([team(1200), team(1500)], 1, RC)[0][0]!.score).toBeGreaterThan(win[0]!.score);
    const [mixed] = rateGame([[...team(1200, 300).slice(1), ...team(1200, 60).slice(1)], team(1200)], 1, RC);
    expect(mixed[0]!.score).toBeGreaterThan(mixed[1]!.score);
  });

  it('调分时看的样子：老手比新人动得少，改了快慢跟着变', () => {
    const at = rateSamples(RC);
    expect(at.map((s) => s.size)).toEqual([1, 2]);
    for (const s of at) expect(s.fresh).toBeGreaterThan(s.old);
    expect(rateSamples({ ...RC, minSpread: 100 })[0]!.old).toBeGreaterThan(at[0]!.old);
  });
});

describe('后台设置', () => {
  it('旧配置没有匹配就是关着；不合法的换成默认', () => {
    expect(normalizeSiteConfig({}).match).toEqual(DEFAULT_MATCH_CONFIG);
    expect(normalizeMatch({ enabled: true, style: 'x', botAfterSeconds: -1, range: { start: 900, max: 10 } })).toMatchObject({ enabled: true, style: 'quick', botAfterSeconds: 30, range: { start: 900, max: 900 } });
    expect(normalizeMatch({ rating: { spread: 40, minSpread: 90, ranks: [' 铜 ', '', 3], step: 0 } }).rating).toMatchObject({ spread: 40, minSpread: 40, ranks: ['铜'], step: 75 });
    expect(normalizeMatch({ rating: { ranks: [] } }).rating.ranks).toHaveLength(19);
    expect(normalizeMatch({ style: 'toString' }).style).toBe('quick');
  });
});

describe('排队到开局', () => {
  let store: Store;
  let rooms: RoomManager;
  let match: MatchService;
  const me = { nickname: '甲' };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    store = new Store(':memory:');
    rooms = new RoomManager(store);
    match = new MatchService(store, rooms, new AccountService(store));
  });
  afterEach(() => {
    match.stop();
    rooms.stop();
    setCurrentSite(structuredClone(DEFAULT_SITE_CONFIG), 0);
    vi.useRealTimers();
  });
  const use = (style: MatchStyle, more: Partial<MatchConfig> = {}) => setCurrentSite({ ...structuredClone(DEFAULT_SITE_CONFIG), match: cfg(style, more) }, 1);
  const enter = (id: string, roomId: string) => {
    let view: RoomView | null = null;
    const conn = { send: (m: ServerMessage) => void (m.t === 'room' && (view = m.room)), close: () => {} };
    rooms.get(roomId)!.join(id, id, conn);
    rooms.get(roomId)!.broadcast();
    return { conn, view: () => view! };
  };
  const pair = () => {
    expect(match.poll('aaaaaaaa', me).state).toBe('waiting');
    const r = match.poll('bbbbbbbb', me);
    if (r.state !== 'found') throw new Error('没配上');
    expect(match.poll('aaaaaaaa', me)).toEqual(r);
    return r.roomId;
  };

  it('两人配上，都进房就自动开局；段位下完算分，之后是普通房间', async () => {
    use('rank');
    const id = pair();
    const room = rooms.get(id)!;
    const a = enter('aaaaaaaa', id);
    expect(a.view().match).toMatchObject({ stage: 'gather', ranks: { aaaaaaaa: '定级 0/5' } });
    expect(a.view().status).toBe('waiting');
    enter('bbbbbbbb', id);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(a.view()).toMatchObject({ status: 'playing', match: { stage: 'play' }, config: { undoLimit: 0 } });
    expect(room.matchLocked).toBe(true);
    expect(match.poll('aaaaaaaa', me)).toEqual({ state: 'found', roomId: id });
    room.resign('aaaaaaaa');
    room.broadcast();
    const m = a.view().match!;
    expect(m.stage).toBe('over');
    expect(m.changes!.bbbbbbbb).toEqual({ from: '定级 0/5', to: '定级 1/5' });
    expect(store.match.ratings('bbbbbbbb').freestyle!.score).toBeGreaterThan(1200);
    expect(store.match.ratings('aaaaaaaa').freestyle!.games).toBe(1);
    expect(room.matchLocked).toBe(false);
    expect(store.match.stats(0)).toMatchObject([{ style: 'rank', matched: 1, done: 1, withBot: 0, quit: 0 }]);
    expect(match.poll('aaaaaaaa', me).state).toBe('waiting');
    // 接着在这个房间再来一局，不算段位分
    room.setReady('aaaaaaaa', true);
    room.setReady('bbbbbbbb', true);
    room.broadcast();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(a.view()).toMatchObject({ status: 'playing' });
    expect(a.view().match).toBeUndefined();
  });

  it('等人时断线重连照样开局；有人一直没来，来了的人留在普通房间', async () => {
    use('quick');
    const id = pair();
    const room = rooms.get(id)!;
    const a = enter('aaaaaaaa', id);
    room.disconnect('aaaaaaaa', a.conn);
    const again = enter('aaaaaaaa', id);
    expect(again.view().seats.flat().map((s) => s?.userId)).toEqual(['aaaaaaaa', 'bbbbbbbb']);
    await vi.advanceTimersByTimeAsync(20_100);
    expect(again.view().match!.stage).toBe('absent');
    expect(again.view().seats.flat().filter(Boolean)).toHaveLength(1);
    expect(match.poll('aaaaaaaa', me).state).toBe('waiting');
  });

  it('最后一刻都到齐，倒计时跨过截止时刻也照样开局', async () => {
    use('quick');
    const id = pair();
    const a = enter('aaaaaaaa', id);
    await vi.advanceTimersByTimeAsync(19_000);
    enter('bbbbbbbb', id);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(a.view().status).toBe('playing');
  });

  it('四个人 2 对 2 打段位：一队两人都记进 2 对 2 的分；别的做法记分但不给玩家看', async () => {
    for (const style of ['rank', 'pick'] as const) {
      use(style);
      const want = { rules: ['freestyle'], sizes: [2] };
      const four = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd'];
      four.forEach((id) => match.poll(id, { ...me, want }));
      const { roomId } = match.poll('aaaaaaaa', { ...me, want }) as { roomId: string };
      const views = four.map((id) => enter(id, roomId));
      await vi.advanceTimersByTimeAsync(3_100);
      expect(views[0]!.view().status).toBe('playing');
      const lost = views[0]!.view().seats.findIndex((t) => t.some((s) => s?.userId === 'aaaaaaaa'));
      const losers = views[0]!.view().seats[lost]!.map((s) => s!.userId);
      const before = four.map((id) => store.match.ratings(id)['freestyle:2']?.score ?? 1200);
      const room = rooms.get(roomId)!;
      room.resign('aaaaaaaa');
      room.answer(losers.find((id) => id !== 'aaaaaaaa')!, true);
      room.broadcast();
      expect(views[0]!.view().match!.stage).toBe('over');
      expect(Object.keys(views[0]!.view().match!.changes ?? {})).toHaveLength(style === 'rank' ? 4 : 0);
      four.forEach((id, i) => {
        const r = store.match.ratings(id);
        expect(Object.keys(r)).toEqual(['freestyle:2']);
        expect(r['freestyle:2']!.score > before[i]!).toBe(!losers.includes(id));
      });
    }
  });

  it.each([false, true])('一直没人就配拟人机器人，和机器人下算不算分看后台：%s', async (botCounts) => {
    use('rank', { botAfterSeconds: 5, rating: { ...RC, botCounts } });
    match.poll('aaaaaaaa', me);
    await vi.advanceTimersByTimeAsync(5_100);
    const r = match.poll('aaaaaaaa', me);
    expect(r.state).toBe('found');
    const a = enter('aaaaaaaa', (r as { roomId: string }).roomId);
    expect(a.view().seats[1][0]!.bot).toBe(6);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(a.view().status).toBe('playing');
    rooms.get((r as { roomId: string }).roomId)!.resign('aaaaaaaa');
    expect(store.match.ratings('aaaaaaaa').freestyle?.games).toBe(botCounts ? 1 : undefined);
  });

  it('应战台：看得见谁在等，点了就开；不问了就下台', async () => {
    use('board');
    match.poll('aaaaaaaa', { ...me, want: { rules: ['renju'] } });
    match.poll('bbbbbbbb', me);
    expect(match.info('bbbbbbbb').offers).toMatchObject([{ userId: 'aaaaaaaa', nickname: '甲', rule: 'renju' }]);
    const id = match.take('bbbbbbbb', 'aaaaaaaa', me)!;
    expect(rooms.get(id)!.config.rule).toBe('renju');
    expect(match.info(null).waiting).toBe(0);
    expect(match.take('cccccccc', 'aaaaaaaa', me)).toBeNull();
    match.poll('dddddddd', me);
    await vi.advanceTimersByTimeAsync(9_100);
    expect(match.info(null).waiting).toBe(0);
    expect(store.match.stats(0)[0]).toMatchObject({ matched: 1, quit: 1 });
  });
});
