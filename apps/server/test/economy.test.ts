import { describe, expect, it } from 'vitest';
import { defaultConfig, defaultEconomy, normalizeEconomy, passLevel, platformOf, type GameRecord } from '@renju/core';
import { Store } from '../src/db.ts';
import { NotEnough, sysAccount, userAccount } from '../src/economy/ledger.ts';
import { EconomyService } from '../src/economy/service.ts';
import { Refuse } from '../src/http.ts';

const T0 = Date.parse('2027-01-10T12:00:00+08:00');

async function fresh(over: Record<string, unknown> = {}) {
  const store = await Store.open(':memory:');
  const svc = new EconomyService(store, () => null);
  svc.setConfig({ ...defaultEconomy(), on: true, ...over });
  for (const id of ['alice', 'bob']) store.createAccount({ id, nickname: id, avatar: '', createdAt: 0, lastSeen: 0 });
  return { store, svc, l: store.econ.ledger };
}

let n = 0;
function game(roster: [string[], string[]], result: GameRecord['result'], moves = 20): GameRecord {
  return { id: `g${++n}`, roomId: '100000', number: 1, config: defaultConfig(), roster, nicknames: {}, actions: Array.from({ length: moves }, () => ({ type: 'place', x: 0, y: 0 })) as never, result, startedAt: T0, endedAt: T0 };
}

const refused = (fn: () => unknown, msg: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(Refuse);
    expect((e as Refuse).message).toBe(msg);
    return;
  }
  throw new Error('没拒绝');
};

describe('账本', () => {
  it('每笔借贷相抵、同一个键只记一次、玩家余额不能为负', async () => {
    const { l } = await fresh();
    const give = (idem: string, amount: number) =>
      l.post({ kind: 'grant', idem, userId: 'alice' }, [
        { account: userAccount('alice', 'points'), currency: 'points', amount },
        { account: sysAccount('grant', 'points'), currency: 'points', amount: -amount },
      ]);
    expect(give('a', 100).dup).toBe(false);
    expect(give('a', 100).dup).toBe(true);
    expect(l.balance(userAccount('alice', 'points'))).toBe(100);
    expect(() => give('b', -101)).toThrow(NotEnough);
    expect(l.balance(userAccount('alice', 'points'))).toBe(100);
    expect(() => l.post({ kind: 'grant', idem: 'c', userId: 'alice' }, [{ account: userAccount('alice', 'points'), currency: 'points', amount: 5 }])).toThrow('unbalanced-points');
    const v = l.verify();
    expect(v.bad).toEqual([]);
    expect(v.totals.points).toBe(0);
    expect(l.history('alice')).toHaveLength(1);
    l.post({ kind: 'earn', idem: 'd', userId: 'alice' }, []);
    expect(l.history('alice')).toHaveLength(1);
  });
});

describe('经济系统', () => {
  it('假支付充值：到账、首充加送只有一次、小游戏端不能充', async () => {
    const { svc, store } = await fresh();
    await svc.order('alice', 'p6', 'web', T0);
    expect(svc.wallet('alice').diamond).toBe(120);
    await svc.order('alice', 'p6', 'web', T0 + 1);
    expect(svc.wallet('alice').diamond).toBe(180);
    await expect(svc.order('alice', 'p6', 'minigame', T0)).rejects.toThrow('这里不能充值');
    const o = store.econ.orders({ userId: 'alice' });
    expect(o.map((x) => x.status)).toEqual(['paid', 'paid']);
    expect(svc.completeOrder(o[0]!.id, 'again')).toBe(false);
    expect(svc.wallet('alice').diamond).toBe(180);
  });

  it('退款扣回钻石；花掉了就退不了', async () => {
    const { svc, store } = await fresh();
    const { order } = await svc.order('alice', 'p6', 'web', T0);
    svc.buy('alice', 'board-night', 'req-0001', T0);
    refused(() => svc.refund(order.id, 'admin'), '钻石已经花掉了，扣不回来');
    const { order: o2 } = await svc.order('bob', 'p6', 'web', T0);
    svc.refund(o2.id, 'admin');
    expect(svc.wallet('bob').diamond).toBe(0);
    expect(store.econ.order(o2.id)!.status).toBe('refunded');
  });

  it('买东西：同一个请求只扣一次、有上限、钱不够不扣', async () => {
    const { svc } = await fresh();
    svc.grant('alice', { diamond: 0, points: 400 }, '测试', 'grant-0001', 'admin');
    svc.buy('alice', 'frame-wood', 'req-0001', T0);
    svc.buy('alice', 'frame-wood', 'req-0001', T0);
    expect(svc.wallet('alice').points).toBe(100);
    refused(() => svc.buy('alice', 'frame-wood', 'req-0002', T0), '已经有了');
    expect(() => svc.buy('alice', 'emote-thumb', 'req-0003', T0)).toThrow(NotEnough);
    expect(svc.wallet('alice').points).toBe(100);
    refused(() => svc.buy('alice', 'title-s1', 'req-0004', T0), '这件东西下架了');
  });

  it('钻石换积分按比例，反过来没有', async () => {
    const { svc } = await fresh();
    svc.grant('alice', { diamond: 10, points: 0 }, '', 'grant-0002', 'admin');
    svc.exchange('alice', 3, 'ex-00001', T0);
    expect(svc.wallet('alice')).toEqual({ diamond: 7, points: 30 });
    expect(() => svc.exchange('alice', 8, 'ex-00002', T0)).toThrow(NotEnough);
  });

  it('对局给积分：机器人局打折、每天有上限、同一盘重放只算一次', async () => {
    const { svc, store } = await fresh();
    const g = game([['alice'], ['bob']], { kind: 'win', winner: 0, reason: 'five' });
    svc.onGameEnd(g, T0);
    svc.onGameEnd(g, T0);
    expect(svc.wallet('alice').points).toBe(20);
    expect(svc.wallet('bob').points).toBe(8);
    svc.onGameEnd(game([['alice'], ['bot:3']], { kind: 'win', winner: 0, reason: 'five' }), T0);
    expect(svc.wallet('alice').points).toBe(30);
    svc.onGameEnd(game([['alice'], ['bob']], { kind: 'win', winner: 0, reason: 'five' }, 4), T0);
    expect(svc.wallet('alice').points).toBe(30);
    for (let i = 0; i < 20; i++) svc.onGameEnd(game([['alice'], ['bob']], { kind: 'win', winner: 0, reason: 'five' }), T0);
    expect(svc.wallet('alice').points).toBe(200);
    // 第二天重新算
    svc.onGameEnd(game([['alice'], ['bob']], { kind: 'win', winner: 0, reason: 'five' }), T0 + 86_400_000);
    expect(svc.wallet('alice').points).toBe(220);
    expect(store.econ.ledger.verify().bad).toEqual([]);
  });

  it('存一盘下完的棋就结算（Store.saveGame 调 onGameEnd）', async () => {
    const { svc, store } = await fresh();
    store.saveGame({ ...game([['alice'], ['bob']], null), endedAt: null });
    expect(svc.wallet('alice').points).toBe(0);
    store.saveGame(game([['alice'], ['bob']], { kind: 'draw', reason: 'agreed' }));
    expect(svc.wallet('alice').points).toBe(12);
  });

  it('通行证：经验每天有上限、首胜多给、到级才能领、付费线要先买', async () => {
    const { svc } = await fresh();
    svc.onGameEnd(game([['alice'], ['bob']], { kind: 'win', winner: 0, reason: 'five' }), T0);
    let p = svc.passView('alice', T0)!;
    expect(p.xp).toBe(60);
    svc.onGameEnd(game([['alice'], ['bob']], { kind: 'win', winner: 0, reason: 'five' }), T0);
    expect(svc.passView('alice', T0)!.xp).toBe(90);
    for (let i = 0; i < 10; i++) svc.onGameEnd(game([['alice'], ['bob']], { kind: 'win', winner: 1, reason: 'five' }), T0);
    p = svc.passView('alice', T0)!;
    expect(p.xp).toBe(150);
    expect(p.level).toBe(1);
    refused(() => svc.claim('alice', 'f2', T0), '等级还不够');
    refused(() => svc.claim('alice', 'p1', T0), '要先买进阶');
    svc.grant('alice', { diamond: 200, points: 0 }, '', 'grant-0003', 'admin');
    svc.buyPass('alice', 'web', T0);
    svc.buyPass('alice', 'web', T0 + 1);
    expect(svc.wallet('alice').diamond).toBe(20);
    svc.claim('alice', 'p1', T0);
    refused(() => svc.claim('alice', 'p1', T0), '领过了');
    expect(svc.view('alice', 'web', T0).items.find((x) => x.id === 'frame-gold')!.owned).toBe(1);
  });

  it('付费通行证按端关', async () => {
    const { svc } = await fresh();
    svc.grant('alice', { diamond: 200, points: 0 }, '', 'grant-0004', 'admin');
    refused(() => svc.buyPass('alice', 'minigame', T0), '这里不能买');
  });

  it('防沉迷开着：没实名不能充，未成年按单次和每月限额', async () => {
    const { svc } = await fresh({ minor: { on: true, under16: { once: 5000, month: 20000 }, under18: { once: 10000, month: 40000 } } });
    await expect(svc.order('alice', 'p6', 'web', T0)).rejects.toThrow('先实名认证再充值');
    svc.ageOf = () => 12;
    await expect(svc.order('alice', 'p68', 'web', T0)).rejects.toThrow('超过未成年人单次充值上限');
    for (let i = 0; i < 6; i++) await svc.order('alice', 'p30', 'web', T0 + i);
    await expect(svc.order('alice', 'p30', 'web', T0)).rejects.toThrow('超过未成年人本月充值上限');
    svc.ageOf = () => 7;
    await expect(svc.order('bob', 'p6', 'web', T0)).rejects.toThrow('未满 8 岁不能充值');
  });

  it('总开关关着不结算', async () => {
    const { svc } = await fresh({ on: false });
    svc.onGameEnd(game([['alice'], ['bob']], { kind: 'win', winner: 0, reason: 'five' }), T0);
    expect(svc.wallet('alice').points).toBe(0);
  });
});

describe('配置和工具', () => {
  it('配置纠错：越界拉回、重复 id 去掉、奖励里对不上的商品去掉', () => {
    const c = normalizeEconomy({ pointsPerDiamond: -5, packs: [{ id: 'a', priceFen: 600, diamonds: 60 }, { id: 'a' }], season: { levels: [{ free: { item: 'nope', points: 5 } }] } });
    expect(c.pointsPerDiamond).toBe(0);
    expect(c.packs).toHaveLength(1);
    expect(c.season.levels[0]!.free).toEqual({ points: 5 });
    expect(normalizeEconomy(JSON.parse(JSON.stringify(defaultEconomy())))).toEqual(defaultEconomy());
  });
  it('等级封顶、认端', () => {
    expect(passLevel({ xpPerLevel: 100, levels: new Array(30) }, 99_999)).toBe(30);
    expect(platformOf('Mozilla MicroMessenger/8.0 miniProgram')).toBe('minigame');
    expect(platformOf('Mozilla RenjuApp/12')).toBe('app');
    expect(platformOf('Mozilla MicroMessenger/8.0')).toBe('wechat');
    expect(platformOf('Mozilla', 'minigame')).toBe('minigame');
  });
});
