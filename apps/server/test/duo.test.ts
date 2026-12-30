import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { botLevelOf, DEFAULT_DUO_CONFIG, DEFAULT_SITE_CONFIG, type DuoBanRule, type DuoConfig, isBotId, type BotJob, type ConfigPatch, type DuoView, type GameAction, type RoomView, type ServerMessage } from '@renju/core';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';
import type { Room } from '../src/room.ts';
import { setCurrentSite } from '../src/site.ts';

/** 棋盘遮罩的时间到了 */
const COVER = DEFAULT_DUO_CONFIG.readySeconds * 1000 + 100;
/** 每一步的时间到了 */
const STEP = DEFAULT_DUO_CONFIG.moveSeconds * 1000 + 100;
const A = 'star-aaaa';
const B = 'guess-bbbb';
const C = 'foe1-cccc';
const D = 'foe2-dddd';

let store: Store;
let rooms: RoomManager;
let room: Room;
/** 派给玩家设备替机器人算的活 */
const jobs: BotJob[] = [];
const seen = new Map<string, RoomView>();
const conns = new Map<string, { send(m: ServerMessage): void; close(): void }>();

function enter(id: string) {
  const conn = {
    send: (m: ServerMessage) => {
      if (m.t === 'room') seen.set(id, structuredClone(m.room));
      if (m.t !== 'botJob') return;
      jobs.push(m.job);
      const p = botPoint(m.job.moves);
      if (p) queueMicrotask(() => { room.botResult(id, m.job.id, p.x, p.y); room.broadcast(); });
    },
    close: () => {},
  };
  conns.set(id, conn);
  expect(room.join(id, id, conn)).toBeUndefined();
}
/**
 * 机器人的手：从最下面一行起，每隔三列、两行放一颗，连不成五。
 * 测的是双人成棋的流程，机器人真下的话，对面乱下时它几手就连五、对局结束，测试就卡住了
 */
function botPoint(moves: readonly { x: number; y: number }[]): { x: number; y: number } | null {
  for (let y = 14; y >= 0; y -= 2) for (let x = 0; x < 15; x += 3) if (!moves.some((m) => m.x === x && m.y === y)) return { x, y };
  return null;
}
const tick = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); room.broadcast(); };
const duo = (id: string): DuoView => seen.get(id)!.duo!;
const game = () => room.view().game!;
const point = (id: string, x: number, y: number) => { const e = room.duoPoint(id, duo(id).key, x, y); room.broadcast(); return e; };
const aim = (id: string, x: number, y: number) => { const e = room.duoAim(id, duo(id).key, x, y); room.broadcast(); return e; };
const power = (id: string, x: number, y: number) => { const e = room.duoPower(id, duo(id).key, { x, y }); room.broadcast(); return e; };
const hint = (id: string) => { const e = room.duoPower(id, duo(id).key, null); room.broadcast(); return e; };
const ready = (id: string, place = true) => { const e = room.duoReady(id, duo(id).key, place); room.broadcast(); return e; };
/** 后台改搅局的设置 */
const setDuo = (patch: Partial<DuoConfig>) => setCurrentSite({ ...DEFAULT_SITE_CONFIG, duo: { ...DEFAULT_DUO_CONFIG, ...patch } }, 1);
/** 后台换一套禁点方案 */
const scheme = (rule: DuoBanRule) => setDuo({ schemes: [{ id: 't', name: '测试', ...rule }], scheme: 't' });
/** 固定的平衡开局：最上面一行隔一格放 5 颗 */
const SEED = [0, 2, 4, 6, 8].map((x, i) => ({ x, y: 0, stone: i % 2 ? 'white' : 'black' }));
const lastMove = () => { const m = game().moves.at(-1)!; return [m.x, m.y]; };

async function open(patch: ConfigPatch, seats: [string, 0 | 1, number][]) {
  room = rooms.create(A, { firstTeam: 0, ...patch })!;
  for (const [id] of seats) enter(id);
  for (const [id, t, s] of seats) expect(room.sit(id, t, s)).toBeUndefined();
  for (const [id] of seats) expect(room.setReady(id, true)).toBeUndefined();
  room.broadcast();
  // 随机到乙队执黑：开局 5 手后轮到甲队（白）
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.9);
  await tick(4_000);
  random.mockRestore();
  expect(room.status).toBe('playing');
}
const four: [string, 0 | 1, number][] = [[A, 0, 0], [B, 0, 1], [C, 1, 0], [D, 1, 1]];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  store = await Store.open(':memory:');
  store.setMeta('balanced:freestyle', JSON.stringify([{ id: 'seed', name: '平衡', stones: SEED, blackWinrate: 0.5, engine: 'rapfi', createdAt: 0 }]));
  setCurrentSite(DEFAULT_SITE_CONFIG, 1);
  rooms = new RoomManager(store);
  seen.clear();
  jobs.length = 0;
});
afterEach(() => { rooms.stop(); vi.useRealTimers(); });

describe('搅局 · 建房和座位', () => {
  it('打机器人：对面直接坐好机器人，设置固定', () => {
    room = rooms.create(A, { duo: 'pick3', rule: 'renju', undoLimit: 3, teamSizes: [3, 3] })!;
    expect(room.config).toMatchObject({ teamSizes: [2, 1], rule: 'freestyle', opening: 'random5', undoLimit: 0, silencePlayers: true, clock: { gameSeconds: 600, moveSeconds: 60, incrementSeconds: 0 } });
    expect(botLevelOf(room.view().seats[1][0]!.userId)).toBe(1);
    enter(A);
    expect(room.setConfig(A, { silencePlayers: false })).toBe('bad-request');
    expect(room.addBot(A, 0, 1, 1)).toBe('bad-request');
    expect(room.sit(A, 1, 0)).not.toBeUndefined();
  });

  it('搅局凑不齐换成打机器人，再换回来；对面的人挪过来', () => {
    room = rooms.create(A, { duo: 'stir' })!;
    enter(A); enter(B);
    room.sit(A, 0, 0); room.sit(B, 1, 1);
    expect(room.setConfig(A, { duo: 'pick3' })).toBeUndefined();
    let v = room.view();
    expect(v.seats[0].map((s) => s?.userId)).toEqual([A, B]);
    expect(isBotId(v.seats[1][0]!.userId)).toBe(true);
    expect(room.setConfig(A, { duo: 'stir' })).toBeUndefined();
    v = room.view();
    expect(v.seats[1]).toEqual([null, null]);
    expect(v.config).toMatchObject({ teamSizes: [2, 2], opening: 'random5' });
  });

  it('房主选机器人难度；2 对 2 时加机器人就是换成打机器人，移走就换回来', () => {
    room = rooms.create(A, { duo: 'stir' })!;
    enter(A); enter(B);
    room.sit(A, 0, 0); room.sit(B, 1, 0);
    expect(room.addBot(B, 1, 1, 2)).toBe('not-host');
    expect(room.addBot(A, 1, 1, 3)).toBeUndefined();
    const level = () => botLevelOf(room.view().seats[1][0]!.userId);
    expect(room.config.duo).toBe('pick3');
    expect(room.view().seats[0].map((s) => s?.userId)).toEqual([A, B]);
    expect(level()).toBe(3);
    room.setReady(B, true);
    expect(room.addBot(A, 1, 0, 2)).toBeUndefined();
    expect(level()).toBe(2);
    expect(room.view().seats[0][1]!.ready).toBe(false);
    expect(room.removeBot(A, 1, 0)).toBeUndefined();
    expect(room.config.duo).toBe('stir');
    expect(room.view().seats[1]).toEqual([null, null]);
  });
});

describe('搅局 · 局时步时', () => {
  const clock = { gameSeconds: 900, moveSeconds: 30, incrementSeconds: 0 };

  it('建房时选的时间算数，不加时、步时不能不限；换模式时间不变', () => {
    room = rooms.create(A, { duo: 'stir', clock: { ...clock, incrementSeconds: 5 } })!;
    enter(A);
    expect(room.config.clock).toEqual(clock);
    room.setConfig(A, { duo: 'pick3' });
    expect(room.config.clock).toEqual(clock);
    room.setConfig(A, { clock: { ...clock, moveSeconds: 0 } });
    expect(room.config.clock.moveSeconds).toBe(DEFAULT_DUO_CONFIG.moveSeconds);
  });

  it('每一步按步时倒计时，几步加起来超过步时不判负', async () => {
    await open({ duo: 'stir', clock: clock }, four);
    // 倒计时 3 秒开局，到这里已经过了 1 秒
    expect(duo(A).until - Date.now()).toBe(29_000);
    await tick(9_000);
    ready(A); ready(C); ready(D);
    expect(duo(A).until - Date.now()).toBe(30_000);
    await tick(28_000);
    point(A, 7, 7); point(C, 8, 8); point(D, 9, 9);
    expect(duo(B).until - Date.now()).toBe(30_000);
    await tick(29_000);
    expect(room.status).toBe('playing');
    point(B, 7, 7);
    await tick(1_300);
    expect(lastMove()).toEqual([7, 7]);
  });

  it('局时用完判负，不等步时', async () => {
    await open({ duo: 'stir', clock: { ...clock, gameSeconds: 60, moveSeconds: 45 } }, four);
    ready(A); ready(C); ready(D);
    await tick(40_000);
    point(A, 7, 7); point(C, 8, 8); point(D, 9, 9);
    expect(duo(B).step).toBe('guess');
    await tick(20_000);
    expect(game().result).toMatchObject({ kind: 'win', winner: 1, reason: 'timeout' });
  });

  it('不是房主的人能提议改时间，通过后还是搅局', () => {
    room = rooms.create(A, { duo: 'stir' })!;
    enter(A); enter(B);
    room.sit(A, 0, 0); room.sit(B, 0, 1);
    expect(room.propose(B, { clock })).toBeUndefined();
    room.castVote(A, true);
    expect(room.config).toMatchObject({ duo: 'stir', teamSizes: [2, 2], clock });
  });

  it('房主从普通玩法换进来，再换回去', () => {
    room = rooms.create(A, { teamSizes: [1, 1] })!;
    enter(A); enter(B);
    room.sit(A, 0, 0); room.sit(B, 1, 0);
    expect(room.setConfig(A, { duo: 'stir', clock })).toBeUndefined();
    expect(room.view().seats.map((t) => t.length)).toEqual([2, 2]);
    expect(room.setConfig(A, { duo: null, teamSizes: [1, 1], rule: 'freestyle', opening: 'none', clock, undoLimit: 2 })).toBeUndefined();
    expect(room.config.duo).toBeUndefined();
    expect(room.config).toMatchObject({ silencePlayers: false, undoLimit: 2 });
    expect(room.view().seats.map((t) => t.map((x) => x?.userId))).toEqual([[A], [B]]);
  });
});

describe('搅局 · 2 对 2', () => {
  const start = async () => { await open({ duo: 'stir' }, four); };
  /** 走完一手：选好点的人选 star，对面放 fakes，猜的人点 guess */
  async function round(star: [number, number], fakes: [number, number][], guess: [number, number]) {
    const v = duo(A);
    const foes = v.team === 0 ? [C, D] : [A, B];
    point(v.star, ...star);
    fakes.forEach((f, i) => point(foes[i]!, ...f));
    point(v.guesser, ...guess);
    await tick(1_300);
  }

  it('没揭晓的好点只有选好点的人知道，干扰点只有对面知道；点错不落子，变成禁点，轮到对面', async () => {
    await start();
    expect([A, B, C, D].map((id) => duo(id).ask)).toEqual(['star', null, 'fake', 'fake']);
    point(A, 7, 7);
    point(C, 8, 8);
    expect(duo(A).marks).toEqual([{ x: 7, y: 7, kind: 'star', own: true }]);
    expect(duo(B).marks).toEqual([]);
    expect(duo(D).marks).toEqual([{ x: 8, y: 8, kind: 'fake' }]);
    for (const id of [B, C, D]) expect(JSON.stringify(seen.get(id))).not.toContain('"x":7,"y":7');
    // 确定了就不能再改
    expect(point(C, 9, 9)).toBe('not-your-turn');
    expect(point(A, 9, 9)).toBe('not-your-turn');
    // 谁还没点，只有一起放干扰点的两个人互相知道
    expect(duo(A).waiting).toEqual([C, D]);
    expect(duo(B).waiting).toEqual([A, C, D]);
    expect(duo(D).waiting).toEqual([A, D]);
    point(D, 9, 9);
    expect(duo(B)).toMatchObject({ step: 'guess', ask: 'guess' });
    expect(duo(B).marks.map((m) => Object.keys(m).sort().join())).toEqual(Array(3).fill('kind,x,y'));
    expect(new Set(duo(B).marks.map((m) => m.kind))).toEqual(new Set(['q']));
    expect(point(B, 1, 1)).toBe('bad-request');
    expect(room.move(B, 7, 7)).toBe('bad-request');
    point(B, 8, 8);
    expect(duo(B)).toMatchObject({ step: 'reveal', marks: [{ x: 7, y: 7, kind: 'star' }, { x: 8, y: 8, kind: 'fake' }] });
    await tick(1_300);
    expect(game().moves).toHaveLength(5);
    expect(game().bans).toEqual([{ x: 8, y: 8, stone: 'both' }]);
    expect(game().config.duoBan).toEqual({ scheme: '双方禁整局', who: 'both', rounds: 0 });
    expect(game().duo).toMatchObject({ fooled: { [C]: 1 }, teams: [{ hits: 0, total: 1 }, { total: 0 }] });
    expect(duo(D)).toMatchObject({ team: 1, step: 'pick', ask: 'star' });
    expect(game().turn).toMatchObject({ team: 1, stone: 'black' });
    // 谁都不能再点这里，放干扰点也不行
    expect([point(D, 8, 8), point(A, 8, 8), aim(A, 8, 8)]).toEqual(['duo-ban', 'duo-ban', 'duo-ban']);
    // 服务器重启后禁点还在
    expect(new RoomManager(store).get(room.id)!.view().game).toMatchObject({ bans: game().bans, turn: game().turn });
  });

  it('放干扰点时没确定的位置只有队友看得到；到时间没确定不算', async () => {
    await start();
    enter('looker-ee');
    room.broadcast();
    expect(aim(C, 6, 7)).toBeUndefined();
    expect(aim(C, 6, 8)).toBeUndefined();
    expect(duo(D).marks).toEqual([{ x: 6, y: 8, kind: 'fake', soft: true }]);
    for (const id of [A, B, 'looker-ee']) expect(duo(id).marks).toEqual([]);
    expect(aim(A, 6, 8)).toBe('not-your-turn');
    point(A, 7, 7); point(D, 9, 9);
    await tick(STEP);
    expect(duo(B).marks.map((m) => m.x).sort()).toEqual([7, 9]);
  });

  it('观众和猜的人看到的一样', async () => {
    await start();
    enter('looker-ee');
    point(A, 7, 7); point(C, 8, 8);
    const same = () => { room.broadcast(); expect({ ...duo('looker-ee'), ask: null }).toEqual({ ...duo(B), ask: null }); };
    same();
    point(D, 9, 9);
    same();
  });

  it('重合算一个点，全重合选中不加 ♥；一起骗到的都记', async () => {
    await start();
    await round([7, 7], [[7, 7], [7, 7]], [7, 7]);
    expect(game().duo!.teams[0]).toMatchObject({ hearts: 0, hits: 1, total: 1 });
    expect(game().duo!.fooled).toEqual({});
    await round([10, 10], [[9, 9], [9, 9]], [9, 9]);
    expect(game().duo!.fooled).toEqual({ [A]: 1, [B]: 1 });
  });

  it('队内每手轮换选好点和猜', async () => {
    await start();
    const who: string[][] = [];
    for (let i = 0; i < 6; i++) {
      who.push([duo(A).star, duo(A).guesser]);
      expect(duo(duo(A).guesser).ask).toBeNull();
      await round([i * 2, 7], [[14, 13], [14, 14]], [i * 2, 7]);
    }
    expect(who).toEqual([[A, B], [D, C], [B, A], [C, D], [A, B], [D, C]]);
  });

  it('点错之后队内照样轮换，同一方会连下两手', async () => {
    await start();
    await round([7, 7], [[7, 7], [7, 7]], [7, 7]);
    await round([10, 10], [[9, 9], [9, 9]], [9, 9]);
    expect(duo(A)).toMatchObject({ team: 0, star: B, guesser: A });
    await round([7, 9], [[14, 13], [14, 14]], [7, 9]);
    expect(game().moves.slice(4).map((m) => m.stone)).toEqual(['black', 'white', 'white']);
  });

  it('棋盘遮着时：点了放置才开始算步时，不放置就是放弃，到时间没点也算放弃', async () => {
    await start();
    expect([A, B, C, D].map((id) => !!duo(id).cover)).toEqual([true, false, true, true]);
    expect(duo(A).until - Date.now()).toBe(29_000);
    expect(ready(B)).toBe('not-your-turn');
    await tick(20_000);
    expect(ready(A)).toBeUndefined();
    expect(duo(A)).toMatchObject({ until: Date.now() + 60_000 });
    expect(duo(A).cover).toBeUndefined();
    expect(ready(A)).toBe('not-your-turn');
    expect(ready(C, false)).toBeUndefined();
    expect(duo(C).passed).toBe(true);
    expect(duo(D).waiting).not.toContain(C);
    expect(duo(B).waiting).toContain(C);
    expect(point(C, 1, 1)).toBe('not-your-turn');
    // 丁一直没点：30 秒到了自动放弃，甲接着想
    await tick(10_000);
    expect(duo(D).passed).toBe(true);
    expect(duo(A)).toMatchObject({ step: 'pick', ask: 'star' });
    await tick(45_000);
    point(A, 7, 7);
    expect(duo(B)).toMatchObject({ step: 'guess', marks: [{ x: 7, y: 7, kind: 'q' }] });
  });

  it('遮罩设成 0：不遮，直接按步时算', async () => {
    setDuo({ readySeconds: 0 });
    await start();
    expect(duo(A).cover).toBeUndefined();
    expect(duo(A).until - Date.now()).toBe(59_000);
  });

  it('没选好点：默认这回合不下棋，不用等别人，直接换对方走', async () => {
    await start();
    ready(C); ready(D);
    await tick(COVER);
    expect(duo(B)).toMatchObject({ step: 'reveal', marks: [] });
    await tick(1_300);
    expect(game().moves).toHaveLength(5);
    expect(game().bans).toEqual([]);
    expect(game().result).toBeNull();
    expect(duo(A)).toMatchObject({ team: 1, step: 'pick' });
    expect(game().duo!.teams[0]).toMatchObject({ hearts: 0, total: 0 });
    expect(new RoomManager(store).get(room.id)!.view().game).toMatchObject({ moves: game().moves, turn: game().turn });
  });

  it('没选好点：后台选随机变禁点时，等对面放完，从里面挑一个；都没放就只是不下', async () => {
    setDuo({ noStar: 'ban' });
    await start();
    ready(C); ready(D);
    await tick(COVER);
    expect(duo(A).step).toBe('pick');
    point(C, 8, 8); point(D, 8, 8);
    expect(duo(B)).toMatchObject({ step: 'reveal', marks: [{ x: 8, y: 8, kind: 'fake' }] });
    await tick(1_300);
    expect(game().bans).toEqual([{ x: 8, y: 8, stone: 'both' }]);
    expect(game().duo!.fooled).toEqual({});
    await tick(COVER);
    await tick(1_300);
    expect(game().bans).toHaveLength(1);
    expect(duo(A).team).toBe(0);
  });

  it('猜中也不加 ♥：对面点了同一个点、只有一个 ?、挡冲四、挡活三；后台关掉就照加', async () => {
    /** 甲队每次下 star，乙队每次下 foe；返回甲队最后一手揭晓时的样子 */
    const play = async (mine: [number, number][], foes: [number, number][], last: [number, number], fakes: [number, number][] | null) => {
      await start();
      for (const [i, p] of mine.entries()) {
        await round(p, [[14, 13], [14, 14]], p);
        await round(foes[i]!, [[14, 13], [14, 14]], foes[i]!);
      }
      const before = game().duo!.teams[0].hearts;
      point(duo(A).star, ...last);
      if (fakes) { point(C, ...fakes[0]!); point(D, ...fakes[1]!); } else { ready(C, false); ready(D, false); }
      expect(duo(duo(A).guesser).plain).toBeUndefined();
      point(duo(A).guesser, ...last);
      const plain = !!duo(A).plain;
      await tick(1_300);
      return [plain, game().duo!.teams[0].hearts - before];
    };
    const far: [number, number][] = [[1, 13], [2, 11]];
    const mine: [number, number][] = [[14, 2], [12, 4], [10, 6]];
    const foe: [number, number][] = [[5, 8], [6, 8], [7, 8]];
    expect(await play([], [], [7, 7], [[7, 7], [9, 9]])).toEqual([true, 0]);
    expect(await play([], [], [7, 7], null)).toEqual([true, 0]);
    expect(await play([], [], [7, 7], far)).toEqual([false, 1]);
    setDuo({ hearts: 5 });
    expect(await play(mine, foe, [8, 8], far)).toEqual([true, 0]);
    expect(await play(mine, foe, [12, 12], far)).toEqual([false, 1]);
    setDuo({ hearts: 5, noHeart: ['same', 'alone', 'four'] });
    expect(await play(mine, foe, [8, 8], far)).toEqual([false, 1]);
    const four: [[number, number][], [number, number][]] = [[...mine, [4, 8]], [...foe, [8, 8]]];
    expect(await play(...four, [9, 8], far)).toEqual([true, 0]);
    setDuo({ hearts: 5, noHeart: [] });
    // 第 5 颗，换成了 🛡️
    expect(await play(...four, [9, 8], far)).toEqual([false, -4]);
  });

  it('后台换方案：只影响新开的对局；只禁自己、禁 1 回合', async () => {
    scheme({ who: 'own', rounds: 1 });
    await start();
    scheme({ who: 'both', rounds: 0 });
    await round([7, 7], [[8, 8], [8, 8]], [8, 8]);
    expect(game().bans).toEqual([{ x: 8, y: 8, stone: 'white', left: 1 }]);
    // 对面能选，自己队到时候不能
    expect(aim(A, 8, 8)).toBeUndefined();
    await round([10, 10], [[9, 9], [9, 9]], [10, 10]);
    expect(point(duo(A).star, 8, 8)).toBe('duo-ban');
    await round([10, 12], [[9, 9], [9, 9]], [10, 12]);
    expect(game().bans).toEqual([]);
  });

  it('猜的人超时判负，掉线也给足时间；重放记录结果一样', async () => {
    await start();
    point(A, 7, 7); point(C, 8, 8); point(D, 9, 9);
    room.disconnect(B, conns.get(B)!);
    await tick(STEP - 1_000);
    expect(room.status).toBe('playing');
    await tick(1_000);
    expect(game().result).toMatchObject({ kind: 'win', winner: 1, reason: 'timeout' });
    expect(new RoomManager(store).get(room.id)!.view().game!.result).toEqual(game().result);
  });

  it('连对三次得 🛡️：自己队选点时两个人都能用，消除一个禁点，不占这一手', async () => {
    await start();
    for (let i = 0; i < 5; i++) {
      const y = i % 2 ? 10 : 7;
      await (i === 1 ? round([1, 13], [[3, 13], [3, 13]], [3, 13]) : round([i * 2, y], [[14, 13], [14, 14]], [i * 2, y]));
    }
    expect(game().duo!.teams.map((t) => t.power)).toEqual([true, false]);
    // 现在是对面选点，不能用
    expect(duo(A)).toMatchObject({ team: 1, power: null });
    expect(power(A, 3, 13)).toBe('bad-request');
    await round([10, 10], [[14, 13], [14, 14]], [10, 10]);
    const { star, guesser, key } = duo(A);
    expect([star, guesser].map((id) => duo(id).power)).toEqual(['ban', 'ban']);
    expect(duo(C).power).toBeNull();
    expect(power(guesser, 4, 4)).toBe('bad-request');
    expect(power(guesser, 3, 13)).toBeUndefined();
    expect(game().bans).toEqual([{ x: 3, y: 13, stone: 'both', left: 1, opening: true }]);
    expect(duo(A)).toMatchObject({ key, step: 'pick', star, power: null });
    expect(game().duo!.teams[0].power).toBe(false);
    // 这一手还不能下；下回合能下，对面也来得及在这里放干扰点
    expect(point(star, 3, 13)).toBe('duo-ban');
    await round([12, 7], [[14, 13], [14, 14]], [12, 7]);
    await round([12, 10], [[14, 13], [14, 14]], [12, 10]);
    expect(game().bans).toEqual([]);
    expect(point(C, 3, 13)).toBeUndefined();
    expect(point(duo(A).star, 3, 13)).toBeUndefined();
    expect(room.sendChat(A, 'public', '下中间')).toBe('players-silenced');
  });
});

describe('搅局 · 🛡️ 去掉一个错的 ?', () => {
  const site = (power: 'ban' | 'fake' | 'both') => setDuo({ hearts: 2, power });
  const team = (t: 0 | 1) => (t ? [C, D] : [A, B]);
  /** 甲队连中两次，对面每次都点错；停在甲队 b 猜之前，亮着三个 ? */
  async function ready() {
    await open({ duo: 'stir' }, four);
    for (let i = 0; i < 4; i++) {
      const v = duo(A);
      const [x, y] = [i * 2, i % 2 ? 10 : 7];
      const [f, g] = team((1 - v.team) as 0 | 1);
      point(v.star, x, y); point(f!, 14, i); point(g!, 14, 13 - i);
      if (v.team) point(v.guesser, 14, i); else point(v.guesser, x, y);
      await tick(1_300);
    }
  }

  it('只有猜的人能用，去掉的一定是错的，用一次就没了，只剩一个时不能用', async () => {
    site('both');
    await ready();
    const { star, guesser } = duo(A);
    expect(duo(star).power).toBe('ban');
    point(star, 12, 12); point(C, 1, 1); point(D, 2, 2);
    expect([star, guesser, C, D].map((id) => duo(id).power)).toEqual([null, 'fake', null, null]);
    expect(hint(star)).toBe('bad-request');
    const { until } = duo(guesser);
    expect(hint(guesser)).toBeUndefined();
    expect(duo(guesser)).toMatchObject({ step: 'guess', ask: 'guess', until, power: null });
    expect(duo(guesser).marks).toHaveLength(2);
    expect(duo(guesser).marks).toContainEqual({ x: 12, y: 12, kind: 'q' });
    expect(hint(guesser)).toBe('bad-request');
    point(guesser, 12, 12);
    await tick(1_300);
    expect(lastMove()).toEqual([12, 12]);
    expect(new RoomManager(store).get(room.id)!.view().game).toMatchObject({ moves: game().moves, duo: game().duo });
  });

  it('后台选只能干一种，另一步就不能用', async () => {
    site('ban');
    await ready();
    const { star, guesser } = duo(A);
    expect(duo(star).power).toBe('ban');
    site('fake');
    room.broadcast();
    expect(duo(star).power).toBeNull();
    site('ban');
    point(star, 12, 12); point(C, 12, 12); point(D, 2, 2);
    expect(duo(guesser).power).toBeNull();
    site('fake');
    room.broadcast();
    expect(hint(guesser)).toBeUndefined();
    expect(duo(guesser).marks).toEqual([{ x: 12, y: 12, kind: 'q' }]);
  });
});

describe('搅局 · 打机器人', () => {
  const start = () => open({ duo: 'pick3' }, four.slice(0, 2));
  /** 等机器人下完，轮到自己这队选好点 */
  const ours = async () => { while (duo(A)?.step !== 'pick') await tick(1_000); };
  const free = () => { const taken = new Set(game().moves.map((m) => m.y * 15 + m.x)); for (let i = 14; ; i += 16) if (!taken.has(i % 225)) return [i % 15, Math.floor((i % 225) / 15)] as const; };
  /** 猜中一手 */
  async function hit() {
    await ours();
    const { star, guesser } = duo(A);
    const [x, y] = free();
    point(star, x, y); point(guesser, x, y);
    await tick(1_300);
  }

  it('从平衡开局开始，没有直接下的几手；两人每手轮换', async () => {
    await start();
    expect(game().moves).toHaveLength(5);
    expect(game().config.balancedOpening!.blackWinrate).toBeCloseTo(0.5, 0);
    const stars: string[] = [];
    for (let i = 0; i < 3; i++) {
      await ours();
      stars.push(duo(A).star);
      await hit();
    }
    expect(stars[0]).not.toBe(stars[1]);
    expect(stars[2]).toBe(stars[0]);
    const again = new RoomManager(store).get(room.id)!;
    expect(again.view().game!.moves).toEqual(game().moves);
  });

  it('机器人放干扰点，玩家不用放；只有选好点的人知道哪个是真的', async () => {
    await start();
    await ours();
    const { star, guesser } = duo(A);
    expect(duo(guesser).ask).toBeNull();
    const [x, y] = free();
    point(star, x, y);
    expect(duo(guesser).marks).toHaveLength(3);
    expect(new Set(duo(guesser).marks.map((m) => m.kind))).toEqual(new Set(['q']));
    expect(duo(star).marks.filter((m) => m.kind === 'star')).toEqual([{ x, y, kind: 'star', own: true }]);
  });

  it('没选好点就换机器人下；机器人知道禁点；猜超时判负', async () => {
    await start();
    await ours();
    await tick(COVER);
    expect(duo(A)).toMatchObject({ step: 'reveal', marks: [] });
    await tick(1_300);
    expect(game().bans).toEqual([]);
    setDuo({ noStar: 'ban' });
    await ours();
    await tick(COVER);
    const p = duo(A).marks[0]!;
    await tick(1_300);
    expect(game().duo!.teams[0]).toMatchObject({ hearts: 0, total: 0 });
    expect(game().bans).toEqual([{ x: p.x, y: p.y, stone: 'both' }]);
    await ours();
    const { pos, banned } = jobs.at(-1)!;
    expect(banned).toEqual([{ x: p.x, y: p.y }]);
    expect(pos).toMatchObject({ toMove: game().colors[1], walls: [{ x: p.x, y: p.y }] });
    const [x, y] = free();
    point(duo(A).star, x, y);
    await tick(STEP);
    expect(game().result).toMatchObject({ kind: 'win', winner: 1, reason: 'timeout' });
  });

});
