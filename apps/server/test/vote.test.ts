import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VOTE_COOLDOWN_MS, type ServerMessage } from '@renju/core';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';
import type { Room } from '../src/room.ts';

function conn() {
  const got: ServerMessage[] = [];
  return { got, send: (m: ServerMessage) => void got.push(m), close: () => {} };
}
const notices = (c: ReturnType<typeof conn>) => c.got.flatMap((m) => (m.t === 'notice' ? [m.text] : []));

const H = 'host-aaaa';
const A = 'user-aaaa';
const B = 'user-bbbb';
const C = 'user-cccc';
const TO_RENJU = { rule: 'renju', opening: 'none' } as const;

let rooms: RoomManager;
let c: Record<string, ReturnType<typeof conn>>;

/** 房主 H 和 A、B、C 进房；seats 里的人按顺序坐下（2v2 时依次甲1、乙1、甲2、乙2） */
async function setup(seats: string[], teamSizes: [number, number] = [1, 1]): Promise<Room> {
  rooms = new RoomManager(await Store.open(':memory:'));
  const room = rooms.create(H, { teamSizes })!;
  c = {};
  for (const [id, name] of [[H, '房主'], [A, '甲'], [B, '乙'], [C, '丙']] as const) {
    c[id] = conn();
    room.join(id, name, c[id]);
  }
  seats.forEach((id, i) => expect(room.sit(id, (i % 2) as 0 | 1, Math.floor(i / 2))).toBeUndefined());
  return room;
}

describe('改规则投票', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] }));
  afterEach(() => {
    rooms?.stop();
    vi.useRealTimers();
  });

  it('房主不在座：座位上的人全同意就通过，大家准备清零', async () => {
    const room = await setup([A, B]);
    room.setReady(B, true);
    expect(room.propose(A, TO_RENJU)).toBeUndefined();
    const v = room.view().vote!;
    expect(v.by).toBe(A);
    expect(v.voters.sort()).toEqual([A, B].sort());
    expect(v.approved).toEqual([A]);
    expect(v.hostSeated).toBe(false);
    expect(room.view().config.rule).toBe('freestyle');
    expect(room.castVote(B, true)).toBeUndefined();
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('renju');
    expect(room.view().seats[1][0]!.ready).toBe(false);
  });

  it('一人拒绝立即作废，告诉发起人，规则不变', async () => {
    const room = await setup([A, B, C], [2, 1]);
    room.propose(A, TO_RENJU);
    expect(room.castVote(C, false)).toBeUndefined();
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('freestyle');
    expect(notices(c[A]!).some((t) => t.includes('没通过') && t.includes('丙'))).toBe(true);
  });

  it('超时算拒绝', async () => {
    const room = await setup([A, B]);
    room.propose(A, TO_RENJU);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(room.view().vote).not.toBeNull();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('freestyle');
    expect(notices(c[A]!).some((t) => t.includes('没通过'))).toBe(true);
  });

  it('机器人默认同意：只有发起人一个真人时直接通过', async () => {
    const room = await setup([A]);
    expect(room.addBot(H, 1, 0, 3)).toBeUndefined();
    room.propose(A, TO_RENJU);
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('renju');
  });

  it('房主在座：他同意直接生效，不等别人', async () => {
    const room = await setup([A, H, B], [2, 1]);
    room.propose(A, TO_RENJU);
    expect(room.view().vote!.hostSeated).toBe(true);
    expect(room.castVote(H, true)).toBeUndefined();
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('renju');
  });

  it('房主在座：他拒绝直接否决', async () => {
    const room = await setup([A, H]);
    room.propose(A, TO_RENJU);
    room.castVote(H, false);
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('freestyle');
    expect(notices(c[A]!).some((t) => t.includes('房主'))).toBe(true);
  });

  it('房主不在座：横幅直接通过', async () => {
    const room = await setup([A, B]);
    room.propose(A, TO_RENJU);
    room.castVote(H, true);
    expect(room.view().config.rule).toBe('renju');
  });

  it('房主不在座：横幅否决', async () => {
    const room = await setup([A, B]);
    room.propose(A, TO_RENJU);
    room.castVote(H, false);
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('freestyle');
  });

  it('房主不在座、不理：不算拒绝，只看座位上的人', async () => {
    const room = await setup([A, B]);
    room.propose(A, TO_RENJU);
    room.castVote(B, true);
    expect(room.view().config.rule).toBe('renju');
  });

  it('非房主不能改人数；房主改人数直接生效', async () => {
    const room = await setup([A, B]);
    expect(room.propose(A, { teamSizes: [2, 2] })).toBe('not-host');
    expect(room.view().vote).toBeNull();
    expect(room.propose(H, { teamSizes: [2, 2] })).toBeUndefined();
    expect(room.view().config.teamSizes).toEqual([2, 2]);
    expect(room.view().vote).toBeNull();
  });

  it('非房主只能提议规则、时间、悔棋，房间开关这类被忽略', async () => {
    const room = await setup([A, B]);
    expect(room.propose(A, { noProps: true, chatMode: 'team' })).toBe('no-change');
    room.propose(A, { clock: { moveSeconds: 30 }, noProps: true });
    room.castVote(B, true);
    expect(room.view().config.clock.moveSeconds).toBe(30);
    expect(room.view().config.noProps).toBeFalsy();
  });

  it('观众不能发起，也不能投票', async () => {
    const room = await setup([A, B]);
    expect(room.propose(C, TO_RENJU)).toBe('not-seated');
    room.propose(A, TO_RENJU);
    expect(room.castVote(C, true)).toBe('no-vote');
  });

  it('被拒后发起人冷却一段时间', async () => {
    const room = await setup([A, B]);
    room.propose(A, TO_RENJU);
    room.castVote(B, false);
    expect(room.propose(A, TO_RENJU)).toBe('vote-cooldown');
    // 别人不受影响
    expect(room.propose(B, TO_RENJU)).toBeUndefined();
    room.castVote(A, false);
    await vi.advanceTimersByTimeAsync(VOTE_COOLDOWN_MS);
    expect(room.propose(A, TO_RENJU)).toBeUndefined();
  });

  it('同时只能有一个提议', async () => {
    const room = await setup([A, B]);
    room.propose(A, TO_RENJU);
    expect(room.propose(B, { clock: { moveSeconds: 30 } })).toBe('request-pending');
    expect(room.view().vote!.by).toBe(A);
  });

  it('开局倒计时开始后不能发起；投票期间不开始倒计时', async () => {
    const room = await setup([A, B]);
    room.setReady(A, true);
    room.setReady(B, true);
    room.broadcast();
    expect(room.view().startAt).not.toBeNull();
    expect(room.propose(A, TO_RENJU)).toBe('counting-down');

    const room2 = await setup([A, B]);
    room2.propose(A, TO_RENJU);
    room2.setReady(A, true);
    room2.setReady(B, true);
    room2.broadcast();
    expect(room2.view().startAt).toBeNull();
  });

  it('投票期间有人离座：不再算他的票；发起人离座就取消', async () => {
    const room = await setup([A, B, C], [2, 1]);
    room.propose(A, TO_RENJU);
    room.castVote(B, true);
    room.stand(C);
    room.broadcast();
    expect(room.view().config.rule).toBe('renju');

    const room2 = await setup([A, B]);
    room2.propose(A, TO_RENJU);
    room2.stand(A);
    room2.broadcast();
    expect(room2.view().vote).toBeNull();
    expect(room2.view().config.rule).toBe('freestyle');
  });

  it('投票期间有人掉线：不再算他的票；发起人掉线就取消', async () => {
    const room = await setup([A, B, C], [2, 1]);
    room.propose(A, TO_RENJU);
    room.castVote(B, true);
    room.disconnect(C, c[C]!);
    room.broadcast();
    expect(room.view().config.rule).toBe('renju');

    const room2 = await setup([A, B]);
    room2.propose(A, TO_RENJU);
    room2.disconnect(A, c[A]!);
    room2.broadcast();
    expect(room2.view().vote).toBeNull();
  });

  it('投票期间房主开局：投票取消，规则不变', async () => {
    const room = await setup([A, B]);
    room.propose(A, TO_RENJU);
    room.setReady(A, true);
    room.setReady(B, true);
    expect(room.start(H)).toBeUndefined();
    expect(room.status).toBe('playing');
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('freestyle');
    expect(room.propose(A, TO_RENJU)).toBe('in-game');
  });

  it('投票期间房主直接改规则：投票取消', async () => {
    const room = await setup([A, B]);
    room.propose(A, TO_RENJU);
    room.setConfig(H, { clock: { moveSeconds: 30 } });
    expect(room.view().vote).toBeNull();
    expect(room.view().config.rule).toBe('freestyle');
    expect(room.view().config.clock.moveSeconds).toBe(30);
  });
});
