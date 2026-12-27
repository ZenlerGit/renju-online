import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATCH_CONFIG, DEFAULT_SITE_CONFIG, matchRange, NEW_RATING, normalizeMatch, normalizeSiteConfig, rankLabel, rankOf, type MatchConfig, type MatchStyle, type Rating, type RoomView, type ServerMessage } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { pairUp, splitTeams, type Ticket } from '../src/match/pair.ts';
import { rateGame } from '../src/match/rate.ts';
import { MatchService } from '../src/match/service.ts';
import { RoomManager } from '../src/rooms.ts';
import { setCurrentSite } from '../src/site.ts';

const cfg = (style: MatchStyle, more: Partial<MatchConfig> = {}): MatchConfig => ({ ...structuredClone(DEFAULT_MATCH_CONFIG), enabled: true, style, ...more });
const rated = (score: number): Rating => ({ ...NEW_RATING, score, games: 9 });
const T = (userId: string, since: number, more: Partial<Ticket> = {}): Ticket => ({ userId, nickname: userId, since, ratings: {}, want: { rules: ['freestyle'], speeds: ['fast'], sizes: [1] }, ...more });
const ids = (g: { players: Ticket[] }) => g.players.map((p) => p.userId);

describe('配对', () => {
  it('一键：先来先配，落单的继续等，到点补机器人', () => {
    const list = [T('c', 3), T('a', 1), T('b', 2)];
    expect(pairUp(list, cfg('quick'), 1000).map(ids)).toEqual([['a', 'b']]);
    expect(pairUp([T('a', 0)], cfg('quick'), 29_999)).toEqual([]);
    expect(pairUp([T('a', 0)], cfg('quick'), 30_000)[0]).toMatchObject({ bots: 1, size: 1 });
    expect(pairUp([T('a', 0)], cfg('quick', { botAfterSeconds: 0 }), 9e6)).toEqual([]);
  });

  it('段位：挑分最近的，等久了放宽', () => {
    const c = cfg('rank', { botAfterSeconds: 0 });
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
    expect(splitTeams(short).map((t) => t.map((p) => p?.userId ?? null))).toEqual([['a', null], ['b', null]]);
  });

  it('应战台：不自动配真人', () => {
    expect(pairUp([T('a', 0), T('b', 0)], cfg('board'), 1000)).toEqual([]);
    expect(pairUp([T('a', 0)], cfg('board'), 30_000)[0]!.bots).toBe(1);
  });
});

describe('段位', () => {
  it('赢了涨、输了跌，赢强的涨得多；没定级只显示进度', () => {
    const [w, l] = rateGame(rated(1200), rated(1200), 1);
    expect(w.score).toBeGreaterThan(1200);
    expect(l.score).toBeLessThan(1200);
    const [up] = rateGame(rated(1200), rated(1500), 1);
    expect(up.score).toBeGreaterThan(w.score);
    expect(rankLabel({ score: 1200, games: 2 })).toBe('定级 2/5');
    expect(rankLabel({ score: 1200, games: 5 })).toBe('6级');
    expect([rankOf(0).name, rankOf(1575).name, rankOf(1650).name, rankOf(9999).name]).toEqual(['10级', '1级', '一段', '九段']);
  });
});

describe('后台设置', () => {
  it('旧配置没有匹配就是关着；不合法的换成默认', () => {
    expect(normalizeSiteConfig({}).match).toEqual(DEFAULT_MATCH_CONFIG);
    expect(normalizeMatch({ enabled: true, style: 'x', botAfterSeconds: -1, range: { start: 900, max: 10 } })).toMatchObject({ enabled: true, style: 'quick', botAfterSeconds: 30, range: { start: 900, max: 900 } });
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
    expect(a.view().match).toMatchObject({ stage: 'gather', rated: true, ranks: { aaaaaaaa: '定级 0/5' } });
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
    expect(m.changes!.bbbbbbbb!.after.score).toBeGreaterThan(m.changes!.bbbbbbbb!.before.score);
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

  it('一直没人就配拟人机器人，不算段位分', async () => {
    use('rank', { botAfterSeconds: 5 });
    match.poll('aaaaaaaa', me);
    await vi.advanceTimersByTimeAsync(5_100);
    const r = match.poll('aaaaaaaa', me);
    expect(r.state).toBe('found');
    const a = enter('aaaaaaaa', (r as { roomId: string }).roomId);
    expect(a.view().match!.rated).toBe(false);
    expect(a.view().seats[1][0]!.bot).toBe(6);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(a.view().status).toBe('playing');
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
