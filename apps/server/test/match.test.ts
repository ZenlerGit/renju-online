import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boosted, canMeet, carryStar, DEFAULT_MATCH_CONFIG, DEFAULT_SITE_CONFIG, matchRange, newStar, normalizeMatch, normalizeSiteConfig, personaStar, ratingSeg, segName, settleStar, starMove, starRank, starText, TOP_SEG, type MatchConfig, type MatchMode, type MatchWant, type Persona, type RoomView, type ServerMessage, type StarConfig, type StarState } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { pairUp, splitTeams, type Ticket } from '../src/match/pair.ts';

import { PersonaService } from '../src/match/personas.ts';
import { MatchService, playerCard } from '../src/match/service.ts';
import { RoomManager } from '../src/rooms.ts';
import { setCurrentSite } from '../src/site.ts';

const cfg = (more: Partial<MatchConfig> = {}): MatchConfig => ({ ...structuredClone(DEFAULT_MATCH_CONFIG), enabled: true, rank: true, ...more });
const SC = DEFAULT_MATCH_CONFIG.star;
const DAY = 86_400_000;
const WANT: MatchWant = { mode: 'casual', rules: ['freestyle'], size: 1 };
const T = (userId: string, since: number, want: Partial<MatchWant> = {}, seg = 0, score = 0): Ticket => ({ userId, nickname: userId, since, helpAt: since + 30_000, at: { seg, stars: 0, score }, want: { ...WANT, ...want } });
const ids = (g: { players: Ticket[] }) => g.players.map((p) => p.userId);

describe('配对', () => {
  it('匹配：先来先配，落单的继续等，到点补分身', () => {
    expect(pairUp([T('c', 3), T('a', 1), T('b', 2)], cfg(), 1000).map(ids)).toEqual([['a', 'b']]);
    expect(pairUp([T('a', 0)], cfg(), 29_999)).toEqual([]);
    expect(pairUp([T('a', 0)], cfg(), 30_000)[0]).toMatchObject({ bots: 1, size: 1 });
    expect(pairUp([T('a', 0)], cfg({ bot: false }), 9e6)).toEqual([]);
  });

  it('排位：挑段位最近的，等久了放宽；不和匹配的人配', () => {
    const c = cfg({ bot: false });
    const rank = { mode: 'rank' } as const;
    const a = T('a', 0, rank, 5);
    expect(pairUp([a, T('x', 1, rank, 6), T('y', 2, rank, 5)], c, 10).map(ids)).toEqual([['a', 'y']]);
    const b = T('b', 9_000, rank, 8);
    expect(pairUp([a, b], c, 9_999)).toEqual([]);
    expect(pairUp([a, b], c, 10_000)).toHaveLength(1);
    expect(matchRange(c, 9e6)).toBe(c.near.max);
    expect(pairUp([a, T('b', 0, {}, 5)], c, 9e6)).toEqual([]);
  });

  it('天元先找天元里分最近的，没有才找九霄，再低的等多久都不配', () => {
    const c = cfg({ bot: false });
    const rank = { mode: 'rank' } as const;
    const top = T('top', 0, rank, 26, 1600);
    expect(pairUp([top, T('k', 1, rank, 25), T('far', 2, rank, 26, 2000), T('near', 3, rank, 26, 1650)], c, 10).map(ids)[0]).toEqual(['top', 'near']);
    expect(pairUp([top, T('k', 1, rank, 25)], c, 10)).toHaveLength(1);
    expect(pairUp([top, T('k', 1, rank, 23)], c, 9e6)).toEqual([]);
    expect([canMeet(26, 24), canMeet(23, 26), canMeet(0, 25)]).toEqual([true, false, true]);
  });

  it('有一样规则对得上才开；2 对 2 要四个人，到点用分身补齐，两队差不多强', () => {
    const c = cfg();
    expect(pairUp([T('r', 0, { rules: ['renju'] }), T('f', 0)], c, 10)).toEqual([]);
    expect(pairUp([T('r', 0, { rules: ['renju'] }), T('b', 1, { rules: ['freestyle', 'renju'] })], c, 10)[0]).toMatchObject({ rule: 'renju', size: 1 });
    const four = [1, 9, 8, 2].map((s, i) => T(`p${s}`, i, { size: 2 }, s));
    expect(pairUp(four.slice(0, 3), c, 100)).toEqual([]);
    expect(pairUp(four.slice(0, 2), c, 30_000)[0]!.bots).toBe(2);
    expect(splitTeams(pairUp(four, c, 100)[0]!.players).map((t) => t.map((p) => p.userId))).toEqual([['p9', 'p1'], ['p8', 'p2']]);
  });
});

describe('段位', () => {
  const low = { score: 0, games: 0 };
  /** 从 s 起按 w 赢、l 输、d 和下几局 */
  const play = (s: StarState, games: string, c: StarConfig = SC, rating = low) => {
    const why: string[] = [];
    for (const g of games) {
      const r = settleStar(s, { score: g === 'w' ? 1 : g === 'l' ? 0 : 0.5, rating, topScore: s.score + (g === 'w' ? 10 : -10) }, c);
      s = r.next;
      why.push(r.why ?? '');
    }
    return { ...s, why, at: starText(starRank(s, c)) };
  };
  const plain = { ...SC, streak: 0 };

  it('27 小段、122 颗星，名字两种写法', () => {
    expect(SC.tiers.reduce((n, t, i) => n + t.stars * (i === 8 ? 2 : 3), 0)).toBe(122);
    expect([0, 12, 26].map((n) => segName(n, SC))).toEqual(['浦月听潮', '雨月惊雷', '天元归一']);
    expect([0, 12, 26].map((n) => segName(n, { ...SC, style: 'short' }))).toEqual(['一苇·浦汀', '五湖·听雨', '九霄·天元']);
  });

  it('满星再赢一局才升段，进去带 1 颗；0 颗再输退回上一小段满星，能设成少几颗', () => {
    expect(play(newStar(SC, 7, 3), 'w', plain)).toMatchObject({ seg: 7, stars: 4, best: 7 });
    expect(play(newStar(SC, 7, 4), 'w', plain)).toMatchObject({ seg: 8, stars: 1, best: 8, games: 1 });
    expect(play(newStar(SC, 7, 1), 'l', plain)).toMatchObject({ seg: 7, stars: 0 });
    expect(play(newStar(SC, 7, 0), 'l', plain)).toMatchObject({ seg: 6, stars: 4, best: 7 });
    expect(play(newStar(SC, 7, 0), 'l', { ...plain, fall: 1 })).toMatchObject({ seg: 6, stars: 3 });
    expect(play(newStar(SC, 7, 2), 'd')).toMatchObject({ seg: 7, stars: 2, games: 1 });
  });

  it('连赢 3 局起每胜两颗，多出来的带过去；和棋不断；七夕起没有', () => {
    expect(play(newStar(SC, 7), 'wwdww')).toMatchObject({ seg: 8, stars: 2, streak: 4, why: ['', '', '', 'streak', 'streak'] });
    expect(play(newStar(SC, 7), 'wwlw')).toMatchObject({ stars: 2, streak: 1 });
    expect(play(newStar(SC, 18), 'wwww')).toMatchObject({ seg: 18, stars: 4 });
  });

  it('一苇两岸不掉星；大段门口保 2 局，赢一局补满；五湖九霄不掉回去', () => {
    expect(play(newStar(SC, 5, 2), 'll')).toMatchObject({ seg: 5, stars: 2, why: ['safe', 'safe'] });
    expect(play(newStar(SC, 6, 0), 'll')).toMatchObject({ seg: 6, stars: 0, buffer: 0, why: ['soft', 'soft'] });
    expect(play(newStar(SC, 6, 0), 'lll')).toMatchObject({ seg: 5, stars: 3, buffer: 2 });
    expect(play(newStar(SC, 6, 0), 'llwlll')).toMatchObject({ seg: 6, stars: 0, buffer: 0 });
    expect(play(newStar(SC, 12, 0), 'llllll')).toMatchObject({ seg: 12, stars: 0, why: Array(6).fill('hard') });
    expect(play(newStar(SC, 24, 0), 'lllll').seg).toBe(24);
    expect(play(newStar(SC, 13, 0), 'l')).toMatchObject({ seg: 12, stars: 5 });
  });

  it('段位比水平低得多就多给星，一局最多 4 颗；新人没有', () => {
    const r = { score: SC.boost.base + SC.boost.step * 12, games: 10 };
    expect(ratingSeg(r.score, SC)).toBe(12);
    expect([10, 11].map((n) => boosted(n, r, SC))).toEqual([true, false]);
    expect(boosted(0, { ...r, games: 9 }, SC)).toBe(false);
    expect(play(newStar(SC, 0), 'w', SC, r)).toMatchObject({ seg: 0, stars: 2, why: ['boost'] });
    expect(play({ ...newStar(SC, 0), streak: 2 }, 'w', SC, r)).toMatchObject({ seg: 1, stars: 1 });
    expect(play({ ...newStar(SC, 0), streak: 2 }, 'w', { ...SC, most: 3 }, r)).toMatchObject({ seg: 0, stars: 3 });
  });

  it('进天元改记积分，从起始分开始；输了只减分不掉段，减到 0 为止', () => {
    const into = play(newStar(SC, 25, 7), 'w');
    expect(into).toMatchObject({ seg: TOP_SEG, stars: 0, score: 1500, best: 26, at: '天元归一 1500分' });
    expect(play(into, 'lllw')).toMatchObject({ seg: TOP_SEG, score: 1480 });
    expect(play({ ...into, score: 5 }, 'l')).toMatchObject({ seg: TOP_SEG, score: 0 });
    expect(settleStar({ ...into, score: 1500 }, { score: 1, weight: 0.5, rating: low, topScore: 1520 }, SC).next.score).toBe(1510);
    expect(starMove(newStar(SC, 25, 7), into, SC).delta).toBe(0);
    expect(starMove(into, { ...into, score: 1516.6 }, SC).delta).toBe(17);
    expect(starMove(newStar(SC, 0, 2), newStar(SC, 1, 2), SC).delta).toBe(3);
  });

  it('防刷权重：打折的赢只加一颗，不到一半赢了不加，输了照掉，0 完全不动', () => {
    const s = { ...newStar(SC, 7, 1), streak: 5 };
    const go = (score: 0 | 1, weight: number) => settleStar(s, { score, weight, rating: low, topScore: 0 }, SC).next;
    expect(go(1, 0.6)).toMatchObject({ stars: 2, streak: 6 });
    expect(go(1, 0.3)).toEqual(s);
    expect(go(0, 0.3)).toMatchObject({ stars: 0, streak: 0 });
    expect(go(0, 0)).toEqual(s);
  });

  it('新赛季按上赛季最高段位退回，天元退到五湖', () => {
    expect([0, 5, 8, 14, 20, 25, 26].map((b) => segName(carryStar(b, { ...SC, style: 'short' }).seg, { ...SC, style: 'short' }))).toEqual(['一苇·浦汀', '一苇·浦汀', '两岸·流辉', '三春·花间', '四岳·丘壑', '五湖·听雨', '五湖·听雨']);
    expect(carryStar(26, { ...SC, top: { ...SC.top, back: 3 } })).toEqual(newStar(SC, 9));
  });

  it('分身的段位由强弱定死', () => {
    expect([1, 5, 9].map((n) => starText(starRank(personaStar(n, SC), SC)))).toEqual(['溪月鸣泉 0星', '游星访鹤 0星', '彗星破穹 0星']);
  });
});

describe('赛季', () => {
  it('到期换下一个；上赛季留下最高到过的段位名；没下过的赛季不留', async () => {
    const store = await Store.open(':memory:');
    const s = store.stars;
    expect(s.season(SC, 0)).toEqual({ n: 1, startedAt: 0, endsAt: 90 * DAY });
    s.save('a', 1, { ...newStar(SC, 8, 2), best: 12, games: 5 }, SC);
    expect(s.get('a', 1, SC)).toEqual({ ...newStar(SC, 8, 2), best: 12, games: 5 });
    expect(s.season(SC, 90 * DAY - 1).n).toBe(1);
    expect(s.season(SC, 90 * DAY)).toMatchObject({ n: 2, startedAt: 90 * DAY });
    expect(s.get('a', 2, SC)).toEqual(newStar(SC, 6));
    // 隔几个赛季没来也只退一次
    expect(s.get('a', 4, SC)).toEqual(newStar(SC, 6));
    expect(s.history('a', 3)).toEqual([{ n: 1, title: '雨月惊雷' }]);
    // 称号记的是当时的名字，后来改段位名不影响
    s.save('a', 2, newStar(SC, 6), { ...SC, style: 'short' });
    expect(s.history('a', 3)).toEqual([{ n: 2, title: '三春·花间' }, { n: 1, title: '雨月惊雷' }]);
    expect(s.find('b', 2, SC)).toBeNull();
    // 隔很久没开也只往后数一个
    expect(s.season(SC, 999 * DAY).n).toBe(3);
    store.close();
  });
});

describe('后台设置', () => {
  it('旧配置没有匹配就是关着；不合法的换成默认', () => {
    expect(normalizeSiteConfig({}).match).toEqual(DEFAULT_MATCH_CONFIG);
    expect(DEFAULT_MATCH_CONFIG).toMatchObject({ enabled: false, rank: false });
    expect(normalizeMatch({ enabled: true, botAfterSeconds: -1, clock: { minutes: 0, moveSeconds: 20 }, near: { start: 9, max: 3 } })).toMatchObject({ enabled: true, rank: false, botAfterSeconds: 30, clock: { minutes: 5, moveSeconds: 20 }, near: { start: 9, max: 9 } });
    const star = normalizeMatch({ star: { tiers: [{ name: ' 起步 ', stars: 0, guard: 'x' }, null, { stars: 9, guard: 'hard', back: 0 }], days: 0, fall: 1, style: 'short', top: { start: 225 } } }).star;
    expect(star.tiers).toHaveLength(9);
    expect(star.tiers[0]).toEqual({ ...SC.tiers[0], name: '起步' });
    expect(star.tiers[2]).toMatchObject({ name: '三春', stars: 9, guard: 'hard', back: 0 });
    expect(star).toMatchObject({ days: 90, fall: 1, style: 'short', top: { start: 225, swing: 80 }, boost: SC.boost });
    expect(normalizeMatch({ rating: { start: 1000, spread: 40, minSpread: 90 } }).rating).toEqual({ start: 1000, spread: 40, minSpread: 40 });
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

  it('排位关着：点排位也只当匹配，不显示段位，赛季不开始', () => {
    use({ rank: false });
    const want = { mode: 'rank', rules: ['freestyle'] };
    match.poll('aaaaaaaa', { ...me, want });
    expect(match.info('aaaaaaaa').season).toBeNull();
    expect(playerCard(store, 'aaaaaaaa').rank).toBeUndefined();
    expect(match.poll('bbbbbbbb', { ...me, want }).state).toBe('found');
    expect(store.match.stats(0)).toMatchObject([{ mode: 'casual', matched: 1 }]);
    expect(store.getMeta('star_season')).toBeNull();
  });

  it('两人配上，都进房就自动开局；排位下完加星，之后是普通房间', async () => {
    use();
    const id = pair('rank');
    const room = rooms.get(id)!;
    const a = enter('aaaaaaaa', id);
    expect(a.view().match).toMatchObject({ stage: 'gather', ranks: { aaaaaaaa: '浦月听潮 0星' } });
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
    expect(m.noStars).toBeUndefined();
    expect(m.changes!.bbbbbbbb).toMatchObject({ from: { name: '浦月听潮', stars: 0 }, to: { name: '浦月听潮', stars: 1 }, delta: 1 });
    expect(m.changes!.aaaaaaaa).toMatchObject({ delta: 0, why: 'safe' });
    expect(match.info('bbbbbbbb').season).toMatchObject({ n: 1, games: 1, rank: { name: '浦月听潮', stars: 1 }, history: [] });
    expect(playerCard(store, 'aaaaaaaa').rank).toMatchObject({ name: '浦月听潮', stars: 0 });
    // 水平分跟着动，只有后台算星用，玩家看到的里面没有
    expect(store.match.rating('bbbbbbbb')!.score).toBeGreaterThan(1200);
    expect(store.match.rating('aaaaaaaa')!.score).toBeLessThan(1200);
    expect(JSON.stringify([a.view(), playerCard(store, 'bbbbbbbb'), match.info('bbbbbbbb')])).not.toMatch(/"(rating|rd|vol)"/);
    expect(room.matchLocked).toBe(false);
    expect(store.match.stats(0)).toMatchObject([{ mode: 'rank', matched: 1, done: 1, withBot: 0, quit: 0 }]);
    expect(match.poll('aaaaaaaa', me).state).toBe('waiting');
    // 接着在这个房间再来一局，不算星
    room.setReady('aaaaaaaa', true);
    room.setReady('bbbbbbbb', true);
    room.broadcast();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(a.view()).toMatchObject({ status: 'playing' });
    expect(a.view().match).toBeUndefined();
  });

  it('天元的人输给九霄的人：按分差减分，不掉段；对手还在九霄照样加星', async () => {
    use();
    store.stars.season(SC, Date.now());
    store.stars.save('aaaaaaaa', 1, { ...newStar(SC, 26), score: 1600 }, SC);
    store.stars.save('bbbbbbbb', 1, newStar(SC, 25, 2), SC);
    const id = pair('rank');
    const a = enter('aaaaaaaa', id);
    enter('bbbbbbbb', id);
    await vi.advanceTimersByTimeAsync(3_100);
    rooms.get(id)!.resign('aaaaaaaa');
    rooms.get(id)!.broadcast();
    const { aaaaaaaa: top, bbbbbbbb: foe } = a.view().match!.changes!;
    expect(top).toMatchObject({ to: { seg: 26, need: null } });
    expect(top!.delta).toBeLessThan(-17);
    expect(foe).toMatchObject({ to: { seg: 25, stars: 3 }, delta: 1 });
  });

  it('几个号先后来排位，两两配上，不用等分身；配上的不再配给别人', () => {
    use();
    const want = { mode: 'rank' };
    const found = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd'].map((id) => match.poll(id, { nickname: id, want }));
    expect(found.map((r) => r.state)).toEqual(['waiting', 'found', 'waiting', 'found']);
    const [a, b, c, d] = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd'].map((id) => (match.poll(id, { nickname: id, want }) as { roomId: string }).roomId);
    expect(a).toBe(b);
    expect(c).toBe(d);
    expect(a).not.toBe(c);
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

  it('四个人 2 对 2：排位时一队两人都记星，匹配不记', async () => {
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
      const find = (id: string) => store.stars.find(id, 1, SC);
      const before = four.map(find);
      const room = rooms.get(roomId)!;
      room.resign('aaaaaaaa');
      room.answer(losers.find((id) => id !== 'aaaaaaaa')!, true);
      room.broadcast();
      expect(views[0]!.view().match!.stage).toBe('over');
      expect(Object.keys(views[0]!.view().match!.changes ?? {})).toHaveLength(mode === 'rank' ? 4 : 0);
      four.forEach((id, i) => {
        if (mode === 'casual') expect(find(id)).toEqual(before[i]);
        else expect(find(id)).toMatchObject({ games: 1, stars: losers.includes(id) ? 0 : 1 });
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

  it('没人时分身上场：不标机器人，会自己下棋，说明不算星、两边的星都不动，下完离开，下次换一个', async () => {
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
      expect(a.view()).toMatchObject({ status: 'playing', match: { noStars: true, ranks: { [foe.userId]: '游星访鹤 0星' } } });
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
      expect(a.view().match).toMatchObject({ stage: 'over', noStars: true });
      expect(a.view().match!.changes).toBeUndefined();
      await vi.advanceTimersByTimeAsync(13_000);
      expect(a.view().seats.flat().some((s) => s?.userId === foe.userId)).toBe(false);
      expect(playerCard(store, foe.userId)).toMatchObject({ total: 1, wins: 1, rank: { name: '游星访鹤' } });
      expect(store.stars.find(foe.userId, 1, SC)).toBeNull();
      room.leave('aaaaaaaa');
    }
    expect(seen.sort()).toEqual(['阿一', '阿二']);
    expect(store.fair.report(0)).toMatchObject({ games: 2, bot: 2, pairs: [] });
    expect(store.stars.find('aaaaaaaa', 1, SC)).toBeNull();
    expect(store.match.stats(0)).toMatchObject([{ mode: 'rank', matched: 2, withBot: 2, done: 2 }]);
  });
});

/** 没学过东西的模型：只看离前几手的远近 */
function tinyModel() {
  const nums = (n: number, f: (i: number) => number = () => 0) => Buffer.from(Int16Array.from({ length: n }, (_, i) => f(i) * 500).buffer).toString('base64');
  const side = { index: [], flat: nums(1), slope: nums(1), vec: nums(16), far: nums(87, (i) => -(i % 29) / 4), mid: nums(8), bias: nums(16), tilt: nums(16), out: nums(16) };
  return { black: side, white: side, book: {} };
}
