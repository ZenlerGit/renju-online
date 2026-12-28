import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATCH_CONFIG, DEFAULT_SITE_CONFIG, matchRange, newRating, normalizeMatch, normalizeSiteConfig, personaRating, rankLabel, rankOf, rateGame, type MatchConfig, type MatchMode, type MatchWant, type Persona, type Rating, type RoomView, type ServerMessage } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { pairUp, splitTeams, type Ticket } from '../src/match/pair.ts';
import { PersonaService } from '../src/match/personas.ts';
import { MatchService, playerCard } from '../src/match/service.ts';
import { RoomManager } from '../src/rooms.ts';
import { setCurrentSite } from '../src/site.ts';

const cfg = (more: Partial<MatchConfig> = {}): MatchConfig => ({ ...structuredClone(DEFAULT_MATCH_CONFIG), enabled: true, rank: true, ...more });
const RC = DEFAULT_MATCH_CONFIG.rating;
const rated = (score: number, games = 9): Rating => ({ score, games });
const WANT: MatchWant = { mode: 'casual', rules: ['freestyle'], size: 1 };
const T = (userId: string, since: number, want: Partial<MatchWant> = {}, score?: number): Ticket => ({ userId, nickname: userId, since, helpAt: since + 30_000, ratings: score ? { 1: rated(score), 2: rated(score) } : {}, want: { ...WANT, ...want } });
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
});

describe('段位', () => {
  const scores = (a: Rating[], b: Rating[], s: 0 | 0.5 | 1 = 1) => rateGame([a, b], s, RC).map((t) => t.map((r) => r.score));

  it('Elo：同分的赢输各一半；赢强的涨得多，赢弱的涨得少；和棋往中间靠；一方涨多少另一方跌多少', () => {
    expect(scores([rated(1200)], [rated(1200)])).toEqual([[1216], [1184]]);
    expect(scores([rated(1200)], [rated(1200)], 0)).toEqual([[1184], [1216]]);
    expect(scores([rated(1200)], [rated(1200)], 0.5)).toEqual([[1200], [1200]]);
    // 差 400 分，弱的预计得 1/11
    expect(scores([rated(1200)], [rated(1600)])).toEqual([[1229], [1571]]);
    expect(scores([rated(1600)], [rated(1200)])).toEqual([[1603], [1197]]);
    expect(scores([rated(1200)], [rated(1600)], 0.5)).toEqual([[1213], [1587]]);
  });

  it('定级时涨跌快，各按各的；以前的小数分取整；最低 0 分', () => {
    expect(scores([newRating(RC)], [rated(1200)])).toEqual([[1240], [1184]]);
    expect(rateGame([[rated(1200, 4)], [rated(1200.4)]], 1, RC)).toEqual([[{ score: 1240, games: 5 }], [{ score: 1184, games: 10 }]]);
    expect(scores([rated(5)], [rated(5)], 0)[0]).toEqual([0]);
  });

  it('分身的分由强弱定死，直接有段位', () => {
    expect([1, 5, 9].map((n) => personaRating(n, RC).score)).toEqual([900, 1200, 1500]);
    expect(rankLabel(personaRating(5, RC), RC)).toBe('六级 · 眠三');
  });

  it('没定级只显示进度，之后按分换段位', () => {
    expect(rankLabel({ score: 1200, games: 2 }, RC)).toBe('定级 2/5');
    expect(rankLabel({ score: 1200, games: 5 }, RC)).toBe('六级 · 眠三');
    expect([0, 1575, 1650, 9999].map((s) => rankOf(s, RC).name)).toEqual(['十级 · 落子', '一级 · 天元', '初段 · 花月', '九段 · 五连']);
    expect(rankOf(130, { ...RC, ranks: ['铜', '银'], titles: [], base: 100, step: 20 }).name).toBe('银');
    // 雅称从后台读，和段位一一对应，空的只显示段位名
    const named = normalizeMatch({ rating: { ranks: ['铜', '银', '金'], titles: ['一', '', '三'], base: 0, step: 10 } }).rating;
    expect([0, 10, 20].map((s) => rankOf(s, named).name)).toEqual(['铜 · 一', '银', '金 · 三']);
    expect(normalizeMatch({}).rating.titles).toHaveLength(RC.ranks.length);
  });

  it('2 对 2：按两队平均分比，同队一起涨跌', () => {
    expect(scores([rated(1000), rated(1400)], [rated(1200), rated(1200)])).toEqual([[1016, 1416], [1184, 1184]]);
    expect(scores([rated(1200), rated(1200, 0)], [rated(1200), rated(1200)])).toEqual([[1216, 1240], [1184, 1184]]);
  });
});

describe('后台设置', () => {
  it('旧配置没有匹配就是关着；不合法的换成默认', () => {
    expect(normalizeSiteConfig({}).match).toEqual(DEFAULT_MATCH_CONFIG);
    expect(normalizeMatch({ enabled: true, botAfterSeconds: -1, clock: { minutes: 0, moveSeconds: 20 }, range: { start: 900, max: 10 } })).toMatchObject({ enabled: true, botAfterSeconds: 30, clock: { minutes: 5, moveSeconds: 20 }, range: { start: 900, max: 900 } });
    expect(normalizeMatch({ rating: { kNew: 0, k: 20, ranks: [' 铜 ', '', 3], step: 0 } }).rating).toMatchObject({ kNew: 80, k: 20, ranks: ['铜'], step: 75 });
    expect(DEFAULT_MATCH_CONFIG).toMatchObject({ enabled: false, rank: false });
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
    expect(m.unrated).toBeUndefined();
    expect(m.changes!.bbbbbbbb).toEqual({ from: '定级 0/5', to: '定级 1/5', score: 1240, delta: 40 });
    expect(m.changes!.aaaaaaaa).toMatchObject({ score: 1160, delta: -40 });
    expect(match.info('bbbbbbbb').ratings).toEqual({ 1: { score: 1240, games: 1 } });
    expect(store.match.ratings('aaaaaaaa')[1]).toEqual({ score: 1160, games: 1 });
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

  it('排位关着：点排位也只当匹配，不算分，不显示已有的分', () => {
    use({ rank: false });
    store.match.saveRating('aaaaaaaa', '1', rated(1500));
    const want = { mode: 'rank', rules: ['freestyle'] };
    match.poll('aaaaaaaa', { ...me, want });
    expect(match.info('bbbbbbbb').offers).toHaveLength(1);
    expect(match.info('aaaaaaaa').ratings).toEqual({});
    expect(match.poll('bbbbbbbb', { ...me, want }).state).toBe('found');
    expect(store.match.stats(0)).toMatchObject([{ mode: 'casual', matched: 1 }]);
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

  it('没人时分身上场：不标机器人，会自己下棋，说明不算分、两边的分都不动，下完离开，下次换一个', async () => {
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
      expect(a.view()).toMatchObject({ status: 'playing', match: { unrated: true, ranks: { [foe.userId]: '六级 · 眠三' } } });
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
      expect(a.view().match).toMatchObject({ stage: 'over', unrated: true });
      expect(a.view().match!.changes).toBeUndefined();
      await vi.advanceTimersByTimeAsync(13_000);
      expect(a.view().seats.flat().some((s) => s?.userId === foe.userId)).toBe(false);
      expect(playerCard(store, foe.userId)).toMatchObject({ total: 1, wins: 1, ratings: { 1: { score: 1200 } } });
      expect(store.match.ratings(foe.userId)).toEqual({});
      room.leave('aaaaaaaa');
    }
    expect(seen.sort()).toEqual(['阿一', '阿二']);
    expect(store.fair.report(0)).toMatchObject({ games: 2, bot: 2, pairs: [] });
    expect(store.match.ratings('aaaaaaaa')).toEqual({});
    expect(store.match.stats(0)).toMatchObject([{ mode: 'rank', matched: 2, withBot: 2, done: 2 }]);
  });
});

/** 没学过东西的模型：只看离前几手的远近 */
function tinyModel() {
  const nums = (n: number, f: (i: number) => number = () => 0) => Buffer.from(Int16Array.from({ length: n }, (_, i) => f(i) * 500).buffer).toString('base64');
  const side = { index: [], flat: nums(1), slope: nums(1), vec: nums(16), far: nums(87, (i) => -(i % 29) / 4), mid: nums(8), bias: nums(16), tilt: nums(16), out: nums(16) };
  return { black: side, white: side, book: {} };
}
