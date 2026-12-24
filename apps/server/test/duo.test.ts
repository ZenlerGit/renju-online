import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { botLevelOf, DEFAULT_DUO_CONFIG, isBotId, type ConfigPatch, type DuoView, type GameAction, type RoomView, type ServerMessage } from '@renju/core';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';
import type { Room } from '../src/room.ts';

/** 每一步的时间到了 */
const STEP = DEFAULT_DUO_CONFIG.moveSeconds * 1000 + 100;
const A = 'star-aaaa';
const B = 'guess-bbbb';
const C = 'foe1-cccc';
const D = 'foe2-dddd';

let store: Store;
let rooms: RoomManager;
let room: Room;
const seen = new Map<string, RoomView>();
const conns = new Map<string, { send(m: ServerMessage): void; close(): void }>();

function enter(id: string) {
  const conn = {
    send: (m: ServerMessage) => {
      if (m.t === 'room') seen.set(id, structuredClone(m.room));
      if (m.t !== 'botJob') return;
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
const power = (id: string) => { const e = room.duoPower(id, duo(id).key); room.broadcast(); return e; };
const lastMove = () => { const m = game().moves.at(-1)!; return [m.x, m.y]; };

async function open(patch: ConfigPatch, seats: [string, 0 | 1, number][]) {
  room = rooms.create(A, { firstTeam: 0, ...patch })!;
  for (const [id] of seats) enter(id);
  for (const [id, t, s] of seats) expect(room.sit(id, t, s)).toBeUndefined();
  for (const [id] of seats) expect(room.setReady(id, true)).toBeUndefined();
  room.broadcast();
  await tick(4_000);
  expect(room.status).toBe('playing');
}
const four: [string, 0 | 1, number][] = [[A, 0, 0], [B, 0, 1], [C, 1, 0], [D, 1, 1]];

/** 开头四个人轮流各下一手，散开放在最上边一行 */
async function direct() {
  for (const [id, x, y] of [[A, 0, 0], [C, 2, 0], [B, 4, 0], [D, 6, 0]] as const) {
    expect([A, B, C, D].filter((x) => duo(x).ask)).toEqual([id]);
    expect(duo(id)).toMatchObject({ ask: 'star', direct: true });
    expect(point(id, x, y)).toBeUndefined();
  }
  expect(game().moves.map((m) => m.by)).toEqual([A, C, B, D]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  store = new Store(':memory:');
  rooms = new RoomManager(store);
  seen.clear();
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
    expect(v.config).toMatchObject({ teamSizes: [2, 2], opening: 'none' });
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
    await direct();
    const { until } = duo(A);
    expect(until - Date.now()).toBe(30_000);
    await tick(29_000);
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
    await direct();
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
  const start = async () => { await open({ duo: 'stir' }, four); await direct(); };
  /** 走完一手：放真点的人选 star，对面放 fakes，猜的人点 guess */
  async function round(star: [number, number], fakes: [number, number][], guess: [number, number]) {
    const v = duo(A);
    const foes = v.team === 0 ? [C, D] : [A, B];
    point(v.star, ...star);
    fakes.forEach((f, i) => point(foes[i]!, ...f));
    point(v.guesser, ...guess);
    await tick(1_300);
  }

  it('没揭晓的真点只有放真点的人知道，假点只有对面知道；猜错落在猜的点', async () => {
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
    // 谁还没点，只有一起放假点的两个人互相知道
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
    expect(lastMove()).toEqual([8, 8]);
    expect(game().duo).toMatchObject({ fooled: { [C]: 1 }, teams: [{ hits: 0, total: 1 }, { total: 0 }] });
    expect(duo(C)).toMatchObject({ team: 1, step: 'pick', ask: 'star' });
  });

  it('放假点时没确定的位置只有队友看得到；到时间没确定不算', async () => {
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

  it('重合算一个点，全重合选中也加 ♥；一起骗到的都记', async () => {
    await start();
    await round([7, 7], [[7, 7], [7, 7]], [7, 7]);
    expect(game().duo!.teams[0]).toMatchObject({ hearts: 1, hits: 1 });
    expect(game().duo!.fooled).toEqual({});
    await round([10, 10], [[9, 9], [9, 9]], [9, 9]);
    expect(game().duo!.fooled).toEqual({ [A]: 1, [B]: 1 });
  });

  it('队内每手轮换放真点和猜', async () => {
    await start();
    const who: string[][] = [];
    for (let i = 0; i < 6; i++) {
      who.push([duo(A).star, duo(A).guesser]);
      expect(duo(duo(A).guesser).ask).toBeNull();
      await round([i * 2, 7], [[14, 13], [14, 14]], [i * 2, 7]);
    }
    expect(who).toEqual([[A, B], [C, D], [B, A], [D, C], [A, B], [C, D]]);
  });

  it('放真点超时只能从假点里选，不加 ♥；都超时就随便下，也不加', async () => {
    await start();
    point(C, 8, 8); point(D, 8, 8);
    await tick(STEP);
    expect(duo(B)).toMatchObject({ step: 'guess', ask: 'guess', marks: [{ x: 8, y: 8, kind: 'q' }] });
    expect(point(B, 7, 7)).toBe('bad-request');
    point(B, 8, 8);
    expect(duo(B)).toMatchObject({ step: 'reveal', marks: [{ x: 8, y: 8, kind: 'fake' }] });
    await tick(1_300);
    expect(lastMove()).toEqual([8, 8]);
    await tick(STEP);
    expect(duo(D)).toMatchObject({ step: 'guess', ask: 'free', marks: [] });
    point(D, 7, 7);
    expect(lastMove()).toEqual([7, 7]);
    expect(game().duo!.teams.map((t) => [t.hearts, t.total])).toEqual([[0, 0], [0, 0]]);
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

  /** 两队各猜中三次，都拿到 🛡️，轮到乙放真点、甲猜 */
  async function shields() {
    await start();
    for (let i = 0; i < 6; i++) await round([i * 2, i % 2 ? 10 : 7], [[14, 13], [14, 14]], [i * 2, i % 2 ? 10 : 7]);
    expect(game().duo!.teams.map((t) => t.power)).toEqual([true, true]);
  }

  it('🛡️ 有真点直接落真点，不加 ♥', async () => {
    await shields();
    expect(duo(A)).toMatchObject({ star: B, guesser: A });
    point(B, 1, 12); point(C, 14, 13); point(D, 14, 14);
    expect(duo(A).canPower).toBe(true);
    expect(power(A)).toBeUndefined();
    expect(duo(A).marks).toEqual([{ x: 1, y: 12, kind: 'star' }]);
    await tick(1_300);
    expect(lastMove()).toEqual([1, 12]);
    expect(game().duo!.teams[0]).toMatchObject({ power: false, hearts: 0, hits: 3 });
  });

  it('🛡️ 没真点就随便下，不加 ♥', async () => {
    await shields();
    point(C, 14, 13);
    await tick(STEP);
    expect(duo(A)).toMatchObject({ canPower: true, ask: 'guess' });
    expect(power(A)).toBeUndefined();
    expect(duo(A)).toMatchObject({ ask: 'free', marks: [], canPower: false });
    point(A, 1, 12);
    expect(lastMove()).toEqual([1, 12]);
    expect(game().duo!.teams[0]).toMatchObject({ power: false, hearts: 0, hits: 3 });
    expect(room.sendChat(A, 'public', '下中间')).toBe('players-silenced');
  });
});

describe('搅局 · 打机器人', () => {
  const start = () => open({ duo: 'pick3' }, four.slice(0, 2));
  /** 等机器人下完，轮到自己这队放真点 */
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
      expect(duo(A).direct).toBe(false);
      stars.push(duo(A).star);
      await hit();
    }
    expect(stars[0]).not.toBe(stars[1]);
    expect(stars[2]).toBe(stars[0]);
    const again = new RoomManager(store).get(room.id)!;
    expect(again.view().game!.moves).toEqual(game().moves);
  });

  it('机器人放假点，玩家不用放；只有放真点的人知道哪个是真的', async () => {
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

  it('放真点超时只能从机器人的假点里选，不加 ♥；猜超时判负', async () => {
    await start();
    await ours();
    const { guesser } = duo(A);
    await tick(STEP);
    expect(duo(guesser)).toMatchObject({ step: 'guess', ask: 'guess' });
    expect(duo(guesser).marks).toHaveLength(2);
    const p = duo(guesser).marks[0]!;
    point(guesser, p.x, p.y);
    await tick(1_300);
    expect(game().duo!.teams[0]).toMatchObject({ hearts: 0, total: 0 });
    await ours();
    const [x, y] = free();
    point(duo(A).star, x, y);
    await tick(STEP);
    expect(game().result).toMatchObject({ kind: 'win', winner: 1, reason: 'timeout' });
  });

  it('🛡️ 直接落真点，不加 ♥', async () => {
    await start();
    await hit(); await hit(); await hit();
    expect(game().duo!.teams[0].power).toBe(true);
    await ours();
    const { star, guesser } = duo(A);
    const [x, y] = free();
    point(star, x, y);
    expect(duo(star).canPower).toBe(false);
    expect(power(guesser)).toBeUndefined();
    await tick(1_300);
    const mine = game().moves.filter((m) => m.team === 0).at(-1)!;
    expect([mine.x, mine.y]).toEqual([x, y]);
    expect(game().duo!.teams[0]).toMatchObject({ power: false, hearts: 0, hits: 3 });
  });
});
