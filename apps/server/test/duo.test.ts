import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { botLevelOf, DEFAULT_DUO_CONFIG, isBotId, positionFromMoves, type ConfigPatch, type DuoView, type GameAction, type RoomView, type ServerMessage } from '@renju/core';
import { localMove } from '@renju/engine';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';
import type { Room } from '../src/room.ts';

const PICK = DEFAULT_DUO_CONFIG.pickSeconds * 1000 + 100;
const GUESS = DEFAULT_DUO_CONFIG.guessSeconds * 1000 + 100;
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
      const p = localMove(positionFromMoves(m.job.rule, m.job.moves), 1);
      if (p) queueMicrotask(() => { room.botResult(id, m.job.id, p.x, p.y); room.broadcast(); });
    },
    close: () => {},
  };
  conns.set(id, conn);
  expect(room.join(id, id, conn)).toBeUndefined();
}
const tick = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); room.broadcast(); };
const duo = (id: string): DuoView => seen.get(id)!.duo!;
const game = () => room.view().game!;
const point = (id: string, x: number, y: number) => { const e = room.duoPoint(id, duo(id).key, x, y); room.broadcast(); return e; };
const aim = (id: string, x: number, y: number) => { const e = room.duoAim(id, duo(id).key, x, y); room.broadcast(); return e; };
const power = (id: string) => { const e = room.duoPower(id, duo(id).key); room.broadcast(); return e; };
const lastMove = () => { const m = game().moves.at(-1)!; return [m.x, m.y]; };
const actions = () => store.latestGame(room.id)!.actions as GameAction[];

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

/** 每方前两手由 ★ 直接下，散开放在上边两行 */
async function direct() {
  for (const [id, x, y] of [[A, 0, 0], [C, 2, 0], [A, 4, 0], [C, 6, 0]] as const) {
    expect(duo(id)).toMatchObject({ ask: 'star', direct: true });
    expect(point(id, x, y)).toBeUndefined();
  }
  expect(game().moves).toHaveLength(4);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  store = new Store(':memory:');
  rooms = new RoomManager(store);
  seen.clear();
});
afterEach(() => { rooms.stop(); vi.useRealTimers(); });

describe('双人成棋 · 建房和座位', () => {
  it('三选一对面直接坐好机器人，设置固定', () => {
    room = rooms.create(A, { duo: 'pick3', rule: 'renju', undoLimit: 3, teamSizes: [3, 3] })!;
    expect(room.config).toMatchObject({ teamSizes: [2, 1], rule: 'freestyle', opening: 'none', undoLimit: 0, silencePlayers: true, clock: { moveSeconds: 0 } });
    expect(botLevelOf(room.view().seats[1][0]!.userId)).toBe(1);
    enter(A);
    expect(room.setConfig(A, { silencePlayers: false })).toBe('bad-request');
    expect(room.addBot(A, 0, 1, 1)).toBe('bad-request');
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
    expect(v.config.teamSizes).toEqual([2, 2]);
  });

  it('同心点默认等两个真人，加机器人变一个座位，移走变回两个', () => {
    room = rooms.create(A, { duo: 'sync', teamSizes: [1, 1] })!;
    enter(A);
    expect(room.view().config.teamSizes).toEqual([2, 2]);
    expect(room.addBot(A, 1, 1, 2)).toBeUndefined();
    expect(room.view().seats[1]).toHaveLength(1);
    expect(room.removeBot(A, 1, 0)).toBeUndefined();
    expect(room.view().seats[1]).toEqual([null, null]);
  });

  it('⇄ 对调 ★ 和 ?，两人重新准备', () => {
    room = rooms.create(A, { duo: 'stir' })!;
    enter(A); enter(B);
    room.sit(A, 0, 0); room.sit(B, 0, 1); room.setReady(A, true);
    expect(room.duoSwap(B)).toBeUndefined();
    expect(room.view().seats[0].map((s) => [s?.userId, s?.ready])).toEqual([[B, false], [A, false]]);
  });
});

describe('双人成棋 · 搅局', () => {
  const start = async () => { await open({ duo: 'stir' }, four); await direct(); };
  /** 走完一手：出题人选 star，对面放 fakes，猜的人点 guess */
  async function round(star: [number, number], fakes: [number, number][], guess: [number, number]) {
    const v = duo(A);
    const foes = v.team === 0 ? [C, D] : [A, B];
    point(v.star, ...star);
    fakes.forEach((f, i) => point(foes[i]!, ...f));
    point(v.guesser, ...guess);
    await tick(1_300);
  }

  it('没揭晓的真点只有出题人知道，假点只有对面知道；猜错落在猜的点', async () => {
    await start();
    expect([A, B, C, D].map((id) => duo(id).ask)).toEqual(['star', null, 'fake', 'fake']);
    point(A, 7, 7);
    point(C, 8, 8);
    expect(duo(A).marks).toEqual([{ x: 7, y: 7, kind: 'star', own: true }]);
    expect(duo(B).marks).toEqual([]);
    expect(duo(D).marks).toEqual([{ x: 8, y: 8, kind: 'q' }]);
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
    expect(duo(B)).toMatchObject({ step: 'reveal', marks: [{ x: 7, y: 7, kind: 'star' }, { x: 8, y: 8, kind: 'q' }] });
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
    expect(duo(D).marks).toEqual([{ x: 6, y: 8, kind: 'q', soft: true }]);
    for (const id of [A, B, 'looker-ee']) expect(duo(id).marks).toEqual([]);
    expect(aim(A, 6, 8)).toBe('not-your-turn');
    point(A, 7, 7); point(D, 9, 9);
    await tick(PICK);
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

  it('队内每手轮换出题和猜', async () => {
    await start();
    const who: string[][] = [];
    for (let i = 0; i < 6; i++) {
      who.push([duo(A).star, duo(A).guesser]);
      expect(duo(duo(A).guesser).ask).toBeNull();
      await round([i * 2, 7], [[14, 13], [14, 14]], [i * 2, 7]);
    }
    expect(who).toEqual([[A, B], [C, D], [B, A], [D, C], [A, B], [C, D]]);
  });

  it('出题超时只能从假点里选，不加 ♥；都超时就随便下，也不加', async () => {
    await start();
    point(C, 8, 8); point(D, 8, 8);
    await tick(PICK);
    expect(duo(B)).toMatchObject({ step: 'guess', ask: 'guess', marks: [{ x: 8, y: 8, kind: 'q' }] });
    expect(point(B, 7, 7)).toBe('bad-request');
    point(B, 8, 8);
    expect(duo(B)).toMatchObject({ step: 'reveal', marks: [{ x: 8, y: 8, kind: 'q' }] });
    await tick(1_300);
    expect(lastMove()).toEqual([8, 8]);
    await tick(PICK);
    expect(duo(D)).toMatchObject({ step: 'guess', ask: 'free', marks: [] });
    point(D, 7, 7);
    expect(lastMove()).toEqual([7, 7]);
    expect(game().duo!.teams.map((t) => [t.hearts, t.total])).toEqual([[0, 0], [0, 0]]);
  });

  it('猜的人超时判负，掉线也给足时间；重放记录结果一样', async () => {
    await start();
    point(A, 7, 7); point(C, 8, 8); point(D, 9, 9);
    room.disconnect(B, conns.get(B)!);
    await tick(GUESS - 1_000);
    expect(room.status).toBe('playing');
    await tick(1_000);
    expect(game().result).toMatchObject({ kind: 'win', winner: 1, reason: 'timeout' });
    expect(new RoomManager(store).get(room.id)!.view().game!.result).toEqual(game().result);
  });

  /** 两队各猜中三次，都拿到 🛡️，轮到乙出题、甲猜 */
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
    await tick(PICK);
    expect(duo(A)).toMatchObject({ canPower: true, ask: 'guess' });
    expect(power(A)).toBeUndefined();
    expect(duo(A)).toMatchObject({ ask: 'free', marks: [], canPower: false });
    point(A, 1, 12);
    expect(lastMove()).toEqual([1, 12]);
    expect(game().duo!.teams[0]).toMatchObject({ power: false, hearts: 0, hits: 3 });
    expect(room.sendChat(A, 'public', '下中间')).toBe('players-silenced');
  });
});

describe('双人成棋 · 三选一', () => {
  const two = four.slice(0, 2);
  /** 猜中一手，等机器人下完 */
  async function hit() {
    const free = () => { const taken = new Set(game().moves.map((m) => m.y * 15 + m.x)); for (let i = 14; ; i += 16) if (!taken.has(i % 225)) return [i % 225 % 15, Math.floor((i % 225) / 15)] as const; };
    const [x, y] = free();
    if (duo(A).direct) { point(A, x, y); await tick(3_000); return; }
    point(A, x, y); point(B, x, y);
    await tick(1_300); await tick(3_000);
  }

  it('三个 ? 里猜；超时随机落一个；连中三次给 💡，用了去掉一个假点', async () => {
    await open({ duo: 'pick3' }, two);
    await hit(); await hit();
    expect(duo(A).direct).toBe(false);
    point(A, 0, 14);
    expect(duo(B).marks).toHaveLength(3);
    expect(duo(B).marks.filter((m) => m.x === 0 && m.y === 14)).toHaveLength(1);
    const options = duo(B).marks.map((m) => [m.x, m.y]);
    await tick(GUESS);
    await tick(1_300);
    const mine = game().moves.filter((m) => m.team === 0).at(-1)!;
    expect(options).toContainEqual([mine.x, mine.y]);
    await tick(3_000);
    for (let i = 0; i < 3 && room.status === 'playing'; i++) await hit();
    expect(game().duo!.teams[0].power).toBe(true);
    if (room.status !== 'playing') return;
    point(A, 0, 13);
    expect(duo(A).canPower).toBe(false);
    expect(duo(B).canPower).toBe(true);
    expect(power(B)).toBeUndefined();
    expect(duo(B).marks).toHaveLength(2);
    expect(duo(B).marks.some((m) => m.x === 0 && m.y === 13)).toBe(true);
    expect(power(B)).toBe('bad-request');
  });

  it('打赢了对面换成高一档，输了不变', async () => {
    await open({ duo: 'pick3' }, two);
    const level = () => botLevelOf(room.view().seats[1][0]!.userId);
    expect(level()).toBe(1);
    room.resign(A); room.answer(B, true);
    expect(room.status).toBe('waiting');
    expect(level()).toBe(1);
    for (const id of [A, B]) room.setReady(id, true);
    room.broadcast();
    await tick(4_000);
    // 让机器人一方超时判负
    (room as unknown as { act(a: GameAction): unknown }).act({ type: 'away', team: 1, at: Date.now() });
    expect(level()).toBe(2);
  });
});

describe('双人成棋 · 同心点', () => {
  /** 甲队连中三次，乙队各点各的 */
  async function threeHits() {
    await direct();
    for (let i = 0; i < 3; i++) {
      point(A, i * 3, 4); point(B, i * 3, 4); await tick(1_300);
      point(C, i * 3, 8); point(D, i * 3, 10); await tick(1_300);
    }
  }

  it('两人同时点，互相看不见；没点到一起按 ★ 的下', async () => {
    await open({ duo: 'sync' }, four);
    await direct();
    expect([A, B, C, D].map((id) => duo(id).ask)).toEqual(['star', 'guess', null, null]);
    point(A, 7, 7);
    for (const id of [B, C, D]) expect(JSON.stringify(seen.get(id))).not.toContain('"x":7,"y":7');
    expect(duo(B).waiting).toEqual([B]);
    point(B, 8, 8);
    expect(duo(C).marks).toEqual([{ x: 7, y: 7, kind: 'star' }, { x: 8, y: 8, kind: 'q' }]);
    await tick(1_300);
    expect(lastMove()).toEqual([7, 7]);
  });

  it('↩ 两边各退一手，不用同意；重下的一手不算；重放记录结果一样', async () => {
    await open({ duo: 'sync' }, four);
    await threeHits();
    expect(game().duo!.teams[0]).toMatchObject({ power: true, hits: 3 });
    expect(duo(C).canPower).toBe(false);
    expect(duo(B).canPower).toBe(true);
    const n = game().moves.length;
    expect(power(B)).toBeUndefined();
    expect(game().moves).toHaveLength(n - 2);
    expect(duo(A)).toMatchObject({ team: 0, step: 'pick', canPower: false });
    point(A, 7, 7); point(B, 8, 8); await tick(1_300);
    expect(game().duo!.teams[0]).toMatchObject({ power: false, total: 3 });
    expect(actions().filter((a) => a.type === 'duoUndo')).toHaveLength(1);
    const again = new RoomManager(store).get(room.id)!;
    expect(again.view().game!.moves).toEqual(game().moves);
    expect(again.view().game!.duo).toEqual(game().duo);
  });

  it('★ 没点用 ? 的位置，不算；队友掉线只等 5 秒', async () => {
    await open({ duo: 'sync' }, four);
    await direct();
    point(B, 7, 7);
    await tick(PICK);
    expect(lastMove()).toEqual([7, 7]);
    expect(game().duo!.teams[0].total).toBe(0);
    room.disconnect(D, conns.get(D)!);
    point(C, 10, 10);
    await tick(5_100);
    await tick(1_300);
    expect(lastMove()).toEqual([10, 10]);
  });

  it('过期的点不算；棋手对局中不能说话', async () => {
    await open({ duo: 'sync' }, four);
    const old = duo(A).key;
    point(A, 7, 7);
    expect(room.duoPoint(A, old, 8, 8)).toBe('stale');
    expect(room.sendChat(A, 'public', '下中间')).toBe('players-silenced');
  });
});
