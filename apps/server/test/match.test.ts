import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATCH_CONFIG, DEFAULT_SITE_CONFIG, matchRange, newRating, normalizeMatch, normalizeSiteConfig, quickLevel, quickRank, rankLabel, rankOf, type MatchConfig, type MatchMode, type MatchWant, type Persona, type Rating, type RoomView, type ServerMessage } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { pairUp, splitTeams, type Ticket } from '../src/match/pair.ts';
import { rateGame, rateSamples } from '../src/match/rate.ts';
import { PersonaService } from '../src/match/personas.ts';
import { MatchService, playerCard } from '../src/match/service.ts';
import { RoomManager } from '../src/rooms.ts';
import { setCurrentSite } from '../src/site.ts';

const cfg = (more: Partial<MatchConfig> = {}): MatchConfig => ({ ...structuredClone(DEFAULT_MATCH_CONFIG), enabled: true, ...more });
const RC = DEFAULT_MATCH_CONFIG.rating;
const rated = (score: number): Rating => ({ ...newRating(RC), score, games: 9 });
const WANT: MatchWant = { mode: 'casual', rules: ['freestyle'], size: 1 };
const T = (userId: string, since: number, want: Partial<MatchWant> = {}, score?: number): Ticket => ({ userId, nickname: userId, allRules: ['freestyle', 'renju'], since, helpAt: since + 30_000, ratings: score ? { 1: rated(score), 2: rated(score) } : {}, want: { ...WANT, ...want } });
const ids = (g: { players: Ticket[] }) => g.players.map((p) => p.userId);

describe('配对', () => {
  it('匹配：先来先配，落单的继续等，到点补分身', () => {
    expect(pairUp([T('c', 3), T('a', 1), T('b', 2)], cfg(), 1000).map(ids)).toEqual([['a', 'b']]);
    expect(pairUp([T('a', 0)], cfg(), 29_999)).toEqual([]);
    expect(pairUp([T('a', 0)], cfg(), 30_000)[0]).toMatchObject({ bots: 1, size: 1 });
    expect(pairUp([T('a', 0)], cfg({ bot: false }), 9e6)).toEqual([]);
  });

  it('排位：挑分最近的，等久了放宽；不和匹配的人配', () => {
    const c = cfg({ bot: false });
    const rank = { mode: 'rank' } as const;
    const a = T('a', 0, rank, 1500);
    expect(ids(pairUp([a, T('far', 0, rank, 1580), T('near', 0, rank, 1490)], c, 0)[0]!)).toEqual(['a', 'near']);
    const top = T('top', 9_000, rank, 1700);
    expect(matchRange(c, 9_000)).toBe(150);
    expect(pairUp([a, top], c, 9_000)).toEqual([]);
    expect(pairUp([a, top], c, 10_000)).toHaveLength(1);
    expect(matchRange(c, 9e6)).toBe(c.range.max);
    expect(pairUp([a, T('b', 0, {}, 1500)], c, 9e6)).toEqual([]);
  });

  it('有一样规则对得上才开；2 对 2 要四个人，到点用分身补齐，两队差不多强', () => {
    const c = cfg();
    expect(pairUp([T('r', 0, { rules: ['renju'] }), T('f', 0)], c, 10)).toEqual([]);
    expect(pairUp([T('r', 0, { rules: ['renju'] }), T('b', 1, { rules: ['freestyle', 'renju'] })], c, 10)[0]).toMatchObject({ rule: 'renju', size: 1 });
    const four = [1100, 1500, 1400, 1200].map((s, i) => T(`p${s}`, i, { size: 2 }, s));
    expect(pairUp(four.slice(0, 3), c, 100)).toEqual([]);
    expect(pairUp(four.slice(0, 2), c, 30_000)[0]!.bots).toBe(2);
    expect(splitTeams(pairUp(four, c, 100)[0]!.players, 2, c).map((t) => t.map((p) => p.userId))).toEqual([['p1500', 'p1100'], ['p1400', 'p1200']]);
  });

  it('快速开局：先配选了的规则，等久了没选的也行；不和匹配的人配', () => {
    const c = cfg({ bot: false });
    const quick = { mode: 'quick' } as const;
    const f = T('f', 0, quick);
    const r = T('r', 1_000, { ...quick, rules: ['renju'] });
    expect(pairUp([f, r], c, 5_999)).toEqual([]);
    // 等得久的让一步，用刚来的人选的规则
    expect(pairUp([f, r], c, 6_000)[0]).toMatchObject({ mode: 'quick', rule: 'renju', bots: 0 });
    expect(pairUp([f, r], cfg({ bot: false, quick: { ...c.quick, anyRuleSeconds: 0 } }), 9e6)).toEqual([]);
    expect(pairUp([f, T('x', 0)], c, 9e6)).toEqual([]);
    // 只有分身时还是下自己选的规则
    expect(pairUp([T('r', 0, { ...quick, rules: ['renju'] })], cfg(), 30_000)[0]).toMatchObject({ rule: 'renju', bots: 1 });
  });

  it('快速开局：赢了下次的分身强一级，输了弱一级，不出 1 到 9', () => {
    expect(quickLevel([], 3)).toBe(3);
    expect(quickLevel([1, 1, 0, -1], 3)).toBe(4);
    expect(quickLevel(Array(20).fill(1), 3)).toBe(9);
    expect(quickLevel(Array(20).fill(-1), 3)).toBe(1);
  });
});

describe('快速开局的等级', () => {
  it('攒够分升级，越往后要得越多；最高级封顶；换一套名字级数跟着变', () => {
    const { levels } = DEFAULT_MATCH_CONFIG.quick;
    expect([0, 2, 3, 8, 9, 134, 135, 9999].map((p) => quickRank(p, levels).n)).toEqual([1, 1, 2, 2, 3, 9, 10, 10]);
    expect(quickRank(0, levels)).toEqual({ n: 1, name: '落子', progress: 0 });
    expect(quickRank(6, levels)).toEqual({ n: 2, name: '连二', progress: 0.5 });
    expect(quickRank(9999, levels)).toEqual({ n: 10, name: '连五', progress: 1 });
    expect(quickRank(99, { names: ['新', '老'], step: 1 })).toEqual({ n: 2, name: '老', progress: 1 });
    expect(quickRank(5, { names: ['独'], step: 1 })).toEqual({ n: 1, name: '独', progress: 1 });
    expect(normalizeMatch({ quick: { levels: { names: [' 铜 ', '', 3], step: 0 } } }).quick.levels).toEqual({ names: ['铜'], step: 3 });
    expect(normalizeMatch({ quick: { levels: { names: [], step: 5 } } }).quick.levels).toEqual({ ...levels, step: 5 });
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
    expect(normalizeMatch({ enabled: true, botAfterSeconds: -1, clock: { minutes: 0, moveSeconds: 20 }, range: { start: 900, max: 10 } })).toMatchObject({ enabled: true, botAfterSeconds: 30, clock: { minutes: 5, moveSeconds: 20 }, range: { start: 900, max: 900 } });
    expect(normalizeMatch({ rating: { spread: 40, minSpread: 90, ranks: [' 铜 ', '', 3], step: 0 } }).rating).toMatchObject({ spread: 40, minSpread: 40, ranks: ['铜'], step: 75 });
    expect(normalizeMatch({ quick: { enabled: true, botAfterSeconds: 0, anyRuleSeconds: 0, startLevel: 10 } })).toMatchObject({ enabled: false, quick: { enabled: true, botAfterSeconds: 15, anyRuleSeconds: 0, startLevel: 3 } });
    expect(normalizeMatch({ rating: { ranks: [] } }).rating.ranks).toHaveLength(19);
  });
});

describe('排队到开局', () => {
  let store: Store;
  let rooms: RoomManager;
  let match: MatchService;
  let personas: PersonaService;
  const me = { nickname: '甲' };
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    store = await Store.open(':memory:');
    rooms = new RoomManager(store);
    personas = new PersonaService(store, rooms);
    match = new MatchService(store, rooms, new AccountService(store), personas);
  });
  afterEach(() => {
    match.stop();
    rooms.stop();
    setCurrentSite(structuredClone(DEFAULT_SITE_CONFIG), 0);
    vi.useRealTimers();
  });
  const use = (more: Partial<MatchConfig> = {}) => setCurrentSite({ ...structuredClone(DEFAULT_SITE_CONFIG), match: cfg(more) }, 1);
  const enter = (id: string, roomId: string) => {
    let view: RoomView | null = null;
    const conn = { send: (m: ServerMessage) => void (m.t === 'room' && (view = m.room)), close: () => {} };
    rooms.get(roomId)!.join(id, id, conn);
    rooms.get(roomId)!.broadcast();
    return { conn, view: () => view! };
  };
  const pair = (mode: MatchMode) => {
    const me = { nickname: '甲', want: { mode } };
    expect(match.poll('aaaaaaaa', me).state).toBe('waiting');
    const r = match.poll('bbbbbbbb', me);
    if (r.state !== 'found') throw new Error('没配上');
    expect(match.poll('aaaaaaaa', me)).toEqual(r);
    return r.roomId;
  };

  it('两人配上，都进房就自动开局；段位下完算分，之后是普通房间', async () => {
    use();
    const id = pair('rank');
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
    expect(store.match.ratings('bbbbbbbb')[1]!.score).toBeGreaterThan(1200);
    expect(store.match.ratings('aaaaaaaa')[1]!.games).toBe(1);
    expect(room.matchLocked).toBe(false);
    expect(store.match.stats(0)).toMatchObject([{ mode: 'rank', matched: 1, done: 1, withBot: 0, quit: 0 }]);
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
    use();
    const id = pair('casual');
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
    use();
    const id = pair('casual');
    const a = enter('aaaaaaaa', id);
    await vi.advanceTimersByTimeAsync(19_000);
    enter('bbbbbbbb', id);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(a.view().status).toBe('playing');
  });

  it('四个人 2 对 2：排位时一队两人都记分，匹配不记分', async () => {
    use();
    for (const mode of ['rank', 'casual'] as const) {
      const want = { mode, rules: ['freestyle'], size: 2 };
      const four = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd'];
      four.forEach((id) => match.poll(id, { ...me, want }));
      const { roomId } = match.poll('aaaaaaaa', { ...me, want }) as { roomId: string };
      const views = four.map((id) => enter(id, roomId));
      await vi.advanceTimersByTimeAsync(3_100);
      expect(views[0]!.view().status).toBe('playing');
      const losers = views[0]!.view().seats.find((t) => t.some((s) => s?.userId === 'aaaaaaaa'))!.map((s) => s!.userId);
      const before = four.map((id) => store.match.ratings(id));
      const room = rooms.get(roomId)!;
      room.resign('aaaaaaaa');
      room.answer(losers.find((id) => id !== 'aaaaaaaa')!, true);
      room.broadcast();
      expect(views[0]!.view().match!.stage).toBe('over');
      expect(Object.keys(views[0]!.view().match!.changes ?? {})).toHaveLength(mode === 'rank' ? 4 : 0);
      four.forEach((id, i) => {
        const r = store.match.ratings(id);
        if (mode === 'casual') expect(r).toEqual(before[i]);
        else {
          expect(Object.keys(r)).toEqual(['2']);
          expect(r[2]!.score > 1200).toBe(!losers.includes(id));
        }
      });
    }
  });

  it('匹配看得见谁在等，点了就开；排位的不列出来；不问了就算走了', async () => {
    use();
    match.poll('aaaaaaaa', { ...me, want: { rules: ['renju'] } });
    match.poll('eeeeeeee', { ...me, want: { mode: 'rank' } });
    expect(match.info('bbbbbbbb').offers).toMatchObject([{ userId: 'aaaaaaaa', nickname: '甲', rules: ['renju'] }]);
    expect(match.take('bbbbbbbb', 'eeeeeeee', me)).toBeNull();
    const id = match.take('bbbbbbbb', 'aaaaaaaa', me)!;
    expect(rooms.get(id)!.config.rule).toBe('renju');
    expect(match.take('cccccccc', 'aaaaaaaa', me)).toBeNull();
    await vi.advanceTimersByTimeAsync(9_100);
    expect(match.info(null).waiting).toBe(0);
    expect(store.match.stats(0)).toMatchObject([{ mode: 'casual', matched: 1 }, { mode: 'rank', quit: 1 }]);
  });

  const add = (nickname: string, more: Partial<Persona> = {}) => store.personas.save({ id: '', nickname, avatar: '', level: 5, tricky: 1, pace: 1, on: true, ...more });

  it('没有分身能上场就一直等', async () => {
    use({ botAfterSeconds: 2 });
    add('没模型');
    for (let i = 0; i < 6; i++) {
      expect(match.poll('aaaaaaaa', me).state).toBe('waiting');
      await vi.advanceTimersByTimeAsync(1_000);
    }
  });

  it('没人时分身上场：看着和真人一样，会自己下棋，输赢都记分，下完离开，下次换一个', async () => {
    expect(personas.install({ black: {}, white: {}, book: {} })).toBe(false);
    expect(personas.install({ ...tinyModel(), personas: [{ nickname: '阿一', level: 5, on: true }, { nickname: '阿二', level: 5, on: true }, { nickname: '歇着', on: false }] })).toBe(true);
    personas.install({ ...tinyModel(), personas: [{ nickname: '阿一', level: 9, on: true }] });
    expect(store.personas.list().map((p) => p.nickname).sort()).toEqual(['歇着', '阿一', '阿二']);
    use({ botAfterSeconds: 5 });
    const seen: string[] = [];
    for (let round = 0; round < 2; round++) {
      const want = { mode: 'rank', rules: ['freestyle'] };
      let r = match.poll('aaaaaaaa', { ...me, want });
      for (let i = 0; i < 8 && r.state === 'waiting'; i++) {
        await vi.advanceTimersByTimeAsync(1_000);
        r = match.poll('aaaaaaaa', { ...me, want });
      }
      const { roomId } = r as { roomId: string };
      const a = enter('aaaaaaaa', roomId);
      const room = rooms.get(roomId)!;
      await vi.advanceTimersByTimeAsync(8_000);
      const foe = a.view().seats.flat().find((s) => s!.userId !== 'aaaaaaaa')!;
      expect(foe).toMatchObject({ online: true });
      expect(foe.bot).toBeUndefined();
      expect(JSON.stringify(a.view())).not.toMatch(/机器人|拟人|persona|bot:/);
      seen.push(foe.nickname);
      expect(a.view().status).toBe('playing');
      // 我在边上乱下，分身会连成五
      for (let n = 0; n < 80 && a.view().status === 'playing'; n++) {
        const g = a.view().game!;
        if (g.turn!.userId === 'aaaaaaaa') {
          const at = [...Array(225).keys()].map((c) => ({ x: (c * 4) % 15, y: Math.floor((c * 4) / 15) % 15 })).find((p) => !g.moves.some((m) => m.x === p.x && m.y === p.y))!;
          room.move('aaaaaaaa', at.x, at.y);
          room.broadcast();
        }
        await vi.advanceTimersByTimeAsync(21_000);
      }
      expect(a.view().game!.result).toMatchObject({ kind: 'win' });
      await vi.advanceTimersByTimeAsync(13_000);
      expect(a.view().seats.flat().some((s) => s?.userId === foe.userId)).toBe(false);
      expect(playerCard(store, foe.userId)).toMatchObject({ total: 1, wins: 1, ratings: { 1: { games: 1 } } });
      room.leave('aaaaaaaa');
    }
    expect(seen.sort()).toEqual(['阿一', '阿二']);
    expect(store.match.ratings('aaaaaaaa')[1]).toMatchObject({ games: 2 });
    expect(store.match.stats(0)).toMatchObject([{ mode: 'rank', matched: 2, withBot: 2, done: 2 }]);
  });

  it('快速开局单独开：匹配照样关着；真人配上不记段位分，对阵页显示等级，下完涨等级，能再排', async () => {
    use({ enabled: false, quick: { ...DEFAULT_MATCH_CONFIG.quick, enabled: true } });
    const ask = async (path: string, want: object) => {
      let status = 0;
      const auth = { authUserId: () => 'cccccccc' } as unknown as AccountService;
      const service = new MatchService(store, rooms, auth, personas);
      status = (await service.routes().request(path, { method: 'POST', body: JSON.stringify({ ...me, want }) }, { incoming: {} } as never)).status;
      service.stop();
      return status;
    };
    expect(await ask('/api/rooms/match', { mode: 'casual' })).toBe(403);
    expect(await ask('/api/rooms/match', { mode: 'rank' })).toBe(403);
    expect(await ask('/api/rooms/match/take', { mode: 'quick' })).toBe(403);
    expect(await ask('/api/rooms/match', { mode: 'quick' })).toBe(200);
    for (const games of [0, 1]) {
      const id = pair('quick');
      const a = enter('aaaaaaaa', id);
      enter('bbbbbbbb', id);
      expect(a.view().match).toMatchObject({ mode: 'quick', ranks: { aaaaaaaa: '1 级 · 落子', bbbbbbbb: '1 级 · 落子' } });
      await vi.advanceTimersByTimeAsync(3_100);
      expect(a.view().status).toBe('playing');
      const room = rooms.get(id)!;
      room.resign('aaaaaaaa');
      room.broadcast();
      expect(a.view().match).toMatchObject({ stage: 'over' });
      expect(a.view().match!.changes).toMatchObject({ aaaaaaaa: { from: '1 级 · 落子', to: '1 级 · 落子', delta: 1 }, bbbbbbbb: { from: '1 级 · 落子', to: games ? '2 级 · 连二' : '1 级 · 落子', delta: 2 } });
    }
    expect(store.match.ratings('bbbbbbbb')).toEqual({});
    expect(store.match.quickResults('aaaaaaaa')).toEqual([-1, -1]);
    expect(store.match.quickResults('bbbbbbbb', 1)).toEqual([1]);
    expect(match.info('bbbbbbbb').quick).toMatchObject({ n: 2, name: '连二' });
    expect(playerCard(store, 'aaaaaaaa').quick).toMatchObject({ n: 1 });
    expect(match.info(null).quick).toBeNull();
    // 排着队时后台关掉，就不再配
    match.poll('aaaaaaaa', { ...me, want: { mode: 'quick' } });
    use({ enabled: true });
    expect(match.info('bbbbbbbb').quick).toBeNull();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(match.info(null).waiting).toBe(0);
  });

  it('四个号一起点快速开局：两两配成两局，没有分身，谁也不会配到自己', () => {
    use({ enabled: false, quick: { ...DEFAULT_MATCH_CONFIG.quick, enabled: true } });
    const all = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd'];
    const ask = (id: string) => match.poll(id, { nickname: id, want: { mode: 'quick' } });
    all.forEach(ask);
    const got = all.map(ask).map((r) => (r.state === 'found' ? r.roomId : ''));
    expect(got[0]).toBe(got[1]);
    expect(got[2]).toBe(got[3]);
    expect(got[0]).not.toBe(got[2]);
    expect(store.match.stats(0)).toMatchObject([{ mode: 'quick', matched: 2, withBot: 0 }]);
    // 同一个号开两个网页，不会和自己配上
    match.stop();
    match = new MatchService(store, rooms, new AccountService(store), personas);
    ask('eeeeeeee');
    expect(ask('eeeeeeee').state).toBe('waiting');
  });

  it('快速开局没人时，来的分身和玩家强弱相近，2 对 2 也能补齐，看不出是分身', async () => {
    const level = { 弱: 1, 中: 3, 强: 9 } as const;
    personas.install({ ...tinyModel(), personas: Object.entries(level).map(([nickname, lv]) => ({ nickname, level: lv, on: true })) });
    const open = async (startLevel: number, size: 1 | 2) => {
      use({ enabled: false, quick: { ...DEFAULT_MATCH_CONFIG.quick, enabled: true, botAfterSeconds: 5, anyRuleSeconds: 2, startLevel } });
      const want = { mode: 'quick', size };
      let r = match.poll('aaaaaaaa', { ...me, want });
      for (let i = 0; i < 9 && r.state === 'waiting'; i++) {
        await vi.advanceTimersByTimeAsync(1_000);
        r = match.poll('aaaaaaaa', { ...me, want });
      }
      const { roomId } = r as { roomId: string };
      const a = enter('aaaaaaaa', roomId);
      await vi.advanceTimersByTimeAsync(9_000);
      const v = a.view();
      expect(v.status).toBe('playing');
      expect(JSON.stringify(v)).not.toMatch(/机器人|拟人|分身|persona|bot:/);
      const others = v.seats.flat().filter((s) => s!.userId !== 'aaaaaaaa');
      expect(others.every((s) => s!.online && s!.bot === undefined)).toBe(true);
      const room = rooms.get(roomId)!;
      room.resign('aaaaaaaa');
      room.broadcast();
      await vi.advanceTimersByTimeAsync(6_000);
      room.broadcast();
      expect(a.view().match!.stage).toBe('over');
      room.leave('aaaaaaaa');
      room.broadcast();
      await vi.advanceTimersByTimeAsync(13_000);
      return others.map((s) => s!.nickname);
    };
    expect(await open(9, 1)).toEqual(['强']);
    // 输过一局，从 4 级配成 3 级
    expect(await open(4, 1)).toEqual(['中']);
    expect((await open(4, 2)).sort()).toEqual(['中', '弱', '强'].sort());
  });
});

/** 没学过东西的模型：只看离前几手的远近 */
function tinyModel() {
  const nums = (n: number, f: (i: number) => number = () => 0) => Buffer.from(Int16Array.from({ length: n }, (_, i) => f(i) * 500).buffer).toString('base64');
  const side = { index: [], flat: nums(1), slope: nums(1), vec: nums(16), far: nums(87, (i) => -(i % 29) / 4), mid: nums(8), bias: nums(16), tilt: nums(16), out: nums(16) };
  return { black: side, white: side, book: {} };
}
