import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAdaptorServer } from '@hono/node-server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { beijingDay, DEFAULT_ECONOMY, DEFAULT_SITE_CONFIG, defaultConfig, lockedEmotes, normalizeEconomy, rechargeBlock, type EconomyConfig, type GameRecord, type GameResult, type WalletView } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { EconomyService } from '../src/economy/service.ts';
import { onError, router } from '../src/http.ts';
import { setCurrentSite } from '../src/site.ts';

let store: Store;
let eco: EconomyService;
let server: Server;
let base = '';
const cfg = (patch: Partial<EconomyConfig> = {}) => setCurrentSite({ ...structuredClone(DEFAULT_SITE_CONFIG), economy: { ...structuredClone(DEFAULT_ECONOMY), enabled: true, ...patch } }, 1);

// 黑四连，J8 成五
const EASY = { id: 'q1', side: 'black', black: ['F8', 'G8', 'H8', 'I8'], white: ['E8', 'F9', 'G9'] };
beforeEach(async () => {
  process.env.ECONOMY_TEST_PAY = '1';
  store = await Store.open(':memory:');
  const account = new AccountService(store, { ready: () => true, send: async () => {} });
  const find = (id: string) => (id === 'q1' ? (EASY as never) : null);
  eco = new EconomyService(store, account, { vcf: { find }, vct: { find } });
  const app = router();
  app.onError(onError);
  app.route('/', account.routes());
  app.route('/', eco.routes());
  app.route('/', eco.manageRoutes());
  server = createAdaptorServer({ fetch: app.fetch }) as Server;
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cfg();
});
afterEach(() => {
  server.close();
  store.close();
  delete process.env.ECONOMY_TEST_PAY;
});

interface Who { userId: string; key: string }
let ip = 0;
async function call<T = WalletView>(path: string, body?: unknown, who?: Who, ua = 'iPhone'): Promise<{ status: number; d: T }> {
  const r = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'user-agent': ua, 'x-forwarded-for': String(ip++), ...(who ? { 'x-user-id': who.userId, 'x-device-key': who.key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, d: (await r.json()) as T };
}
const guest = async () => (await call<Who>('/api/account/register', {})).d;
const give = (w: Who, n: number) => store.economy.post(w.userId, 'admin', `g${Math.random()}`, n);
let games = 0;
function play(a: string, b: string, result: GameResult | null = { kind: 'win', winner: 0, reason: 'five' }, moves = 20): GameRecord {
  const actions = Array.from({ length: moves }, (_, i) => ({ type: 'move' as const, by: a, x: i % 15, y: 0, at: 1 }));
  const g: GameRecord = { id: `game${++games}`, roomId: 'r', number: 1, config: defaultConfig(), roster: [[a], [b]], nicknames: {}, actions, result, startedAt: 1, endedAt: 2 };
  store.saveGame(g);
  return g;
}

describe('账本', () => {
  it('同一件事只记一次，余额不会是负的，写进去的不能改不能删、余额错的写不进', async () => {
    const { userId: id } = await guest();
    expect(store.economy.post(id, 'sign', 'd1', 10)).toBe(true);
    expect(store.economy.post(id, 'sign', 'd1', 10)).toBe(false);
    expect(() => store.economy.post(id, 'buy', 'x', -11)).toThrow();
    expect(store.economy.balance(id)).toBe(10);
    const db = (store.economy as unknown as { db: { exec(s: string): void } }).db;
    expect(() => db.exec('UPDATE coin_ledger SET delta = 99')).toThrow('账本不能改');
    expect(() => db.exec('DELETE FROM coin_ledger')).toThrow('账本不能删');
    expect(() => db.exec(`INSERT INTO coin_ledger (account_id, at, day, kind, ref, delta, balance) VALUES ('${id}', 1, 'd', 'sign', 'd2', 5, 500)`)).toThrow('余额对不上');
  });

  it('并号：余额转过去，两边各记一笔；东西、签到次数都跟着；做过的题不能再领', async () => {
    const a = await guest();
    const b = await guest();
    await call('/api/economy/sign', {}, a);
    await call('/api/economy/puzzle', { kind: 'vcf', id: 'q1', line: ['J8'] }, a);
    give(a, 500);
    give(b, 7);
    expect((await call('/api/economy/buy', { item: 'stones-agate', price: 300 }, a)).status).toBe(200);
    const had = store.economy.balance(a.userId);
    store.login.merge(a.userId, b.userId);
    expect([store.economy.balance(a.userId), store.economy.balance(b.userId)]).toEqual([0, had + 7]);
    const w = (await call('/api/economy', undefined, b)).d;
    expect(w).toMatchObject({ owned: ['stones-agate'], wear: { stones: 'stones-agate' }, sign: { count: 1, today: true } });
    expect((await call<{ coins: number }>('/api/economy/puzzle', { kind: 'vcf', id: 'q1', line: ['J8'] }, b)).d.coins).toBe(0);
    // 并走的号还坐在一局里：记到新号上
    const c = await guest();
    play(a.userId, c.userId);
    expect(store.economy.balance(a.userId)).toBe(0);
    expect(store.economy.balance(b.userId)).toBeGreaterThan(had + 7);
  });
});

describe('怎么得', () => {
  it('签到：同时点几下只给一次；按一共签过几次给', async () => {
    const a = await guest();
    await Promise.all(Array.from({ length: 6 }, () => call('/api/economy/sign', {}, a)));
    expect((await call('/api/economy', undefined, a)).d).toMatchObject({ coins: 10, sign: { count: 1, today: true } });
    const b = await guest();
    for (let i = 0; i < 6; i++) store.economy.did(b.userId, 'sign', `2026-01-0${i + 1}`, 'x');
    expect((await call('/api/economy/sign', {}, b)).d.coins).toBe(50);
  });

  it('对局：赢的 8+4、输的 8，各加「下完一局」任务；同一局再存不再给；太短、掉线判负、机器人自己都没有', async () => {
    const [a, b, c] = [await guest(), await guest(), await guest()];
    const g = play(a.userId, b.userId);
    store.saveGame(g);
    eco['gameEnd'](g);
    expect(store.economy.balance(a.userId)).toBe(8 + 4 + 10 + 10);
    expect(store.economy.balance(b.userId)).toBe(8 + 10);
    expect((await call<{ coins: number }>(`/api/economy/game/${g.id}`, undefined, a)).d.coins).toBe(12);
    play(c.userId, a.userId, undefined, 9);
    play(a.userId, c.userId, { kind: 'win', winner: 0, reason: 'away' });
    expect(store.economy.balance(c.userId)).toBe(0);
    play(c.userId, 'bot:1');
    expect(store.economy.balance(c.userId)).toBe(2 + 10 + 10);
    expect(store.economy.balance('bot:1')).toBe(0);
  });

  it('对局每天封顶；同一对手超过几局不给', async () => {
    const [a, b] = [await guest(), await guest()];
    for (let i = 0; i < 8; i++) play(a.userId, b.userId);
    expect(store.economy.dayTotal(b.userId, 'game', beijingDay())).toBe(5 * 8);
    for (let i = 0; i < 8; i++) play(a.userId, `other-${i}`);
    expect(store.economy.dayTotal(a.userId, 'game', beijingDay())).toBe(60);
  });

  it('残局：真做对才给，每题一次，每天封顶', async () => {
    const a = await guest();
    const claim = (kind: string, id: string, line: string[]) => call<{ coins: number }>('/api/economy/puzzle', { kind, id, line }, a);
    for (const [k, id, line] of [['vcf', 'q1', ['K8']], ['vct', 'q1', ['K8']], ['vct', 'q1', ['J8', 'A1']], ['vcf', '没有', ['J8']], ['x', 'q1', ['J8']]] as const) expect((await claim(k, id, [...line])).status).toBe(400);
    expect((await claim('vcf', 'q1', ['J8'])).d.coins).toBe(3);
    expect((await claim('vcf', 'q1', ['J8'])).d.coins).toBe(0);
    cfg({ puzzle: { coins: 3, dayMax: 4 } });
    expect((await claim('vct', 'q1', ['J8'])).d.coins).toBe(1);
  });

  it('关着：接口没有，下完也不发', async () => {
    cfg({ enabled: false });
    const [a, b] = [await guest(), await guest()];
    play(a.userId, b.userId);
    expect((await call('/api/economy', undefined, a)).status).toBe(404);
    expect(store.economy.balance(a.userId)).toBe(0);
  });
});

describe('商城', () => {
  it('同时点几下只扣一次；不够、价格变了、下架的买不了；没买的不能用', async () => {
    const a = await guest();
    const buy = (item: string, price: number) => call('/api/economy/buy', { item, price }, a);
    expect((await buy('stones-agate', 300)).status).toBe(402);
    give(a, 1000);
    expect((await buy('stones-agate', 1)).status).toBe(409);
    await Promise.all(Array.from({ length: 5 }, () => buy('stones-agate', 300)));
    expect((await call('/api/economy', undefined, a)).d).toMatchObject({ coins: 700, owned: ['stones-agate'], wear: { stones: 'stones-agate' } });
    expect((await call('/api/economy/wear', { slot: 'board', item: 'board-lake' }, a)).status).toBe(403);
    expect((await call('/api/economy/wear', { slot: 'board', item: 'stones-agate' }, a)).status).toBe(400);
    expect((await call('/api/economy/wear', { slot: 'stones', item: null }, a)).d.wear).toEqual({});
    cfg({ items: DEFAULT_ECONOMY.items.map((x) => ({ ...x, on: false })) });
    expect((await buy('stones-jade', 800)).status).toBe(404);
    expect((await call('/api/economy/wear', { slot: 'stones', item: 'stones-agate' }, a)).status).toBe(200);
  });

  it('卖着的表情，买了才能发', () => {
    const c = normalizeEconomy({ enabled: true, items: [{ id: 'e1', slot: 'emote', name: '笑', price: 5, on: true, look: { emote: 'smile-1' } }] });
    expect([...lockedEmotes(c, [])]).toEqual(['smile-1']);
    expect([...lockedEmotes(c, ['e1'])]).toEqual([]);
    expect([...lockedEmotes({ ...c, enabled: false }, [])]).toEqual([]);
  });
});

describe('充值', () => {
  const order = (w: Who, pack = 'y18', key = 'key-00000001', ua?: string, q = '') => call<{ order: string; coins: number }>(`/api/economy/order${q}`, { pack, key }, w, ua);

  it('同一次点击是同一单；通知来几次都只到账一次；金额不对不到账；别人的单付不了', async () => {
    const [a, b] = [await guest(), await guest()];
    const o = (await order(a)).d;
    expect((await order(a)).d.order).toBe(o.order);
    expect(o.coins).toBe(2000);
    expect(eco.paid(o.order, 't1', 1)).toBe(false);
    expect((await call('/api/economy/order/test-pay', { order: o.order }, b)).status).toBe(403);
    await Promise.all(Array.from({ length: 4 }, () => call('/api/economy/order/test-pay', { order: o.order }, a)));
    expect(eco.paid(o.order, 't2', 18)).toBe(false);
    expect(store.economy.balance(a.userId)).toBe(2000);
  });

  it('按端关：小游戏默认不能充，看不到入口；没接支付的谁都不能充', async () => {
    const a = await guest();
    expect((await order(a, 'y6', 'key-00000002', undefined, '?client=minigame')).status).toBe(403);
    expect((await order(a, 'y6', 'key-00000002', 'Mozilla miniProgram')).status).toBe(403);
    expect((await call('/api/economy?client=minigame', undefined, a)).d.recharge).toBeNull();
    expect((await call('/api/economy', undefined, a)).d.recharge).toEqual({ test: true });
    const o = (await order(a)).d;
    delete process.env.ECONOMY_TEST_PAY;
    expect((await call('/api/economy', undefined, a)).d.recharge).toBeNull();
    expect((await order(a)).status).toBe(403);
    expect((await call('/api/economy/order/test-pay', { order: o.order }, a)).status).toBe(403);
  });

  it('未成年人限额：没实名不能充；各年龄单次和每月', async () => {
    cfg({ minor: { ...DEFAULT_ECONOMY.minor, on: true } });
    expect((await order(await guest())).status).toBe(403);
    const m = { ...DEFAULT_ECONOMY.minor, on: true };
    expect(rechargeBlock(m, 7, 1, 0)).toContain('不能充值');
    expect(rechargeBlock(m, 12, 50, 150)).toBeNull();
    expect(rechargeBlock(m, 12, 51, 0)).toContain('一次最多充 50');
    expect(rechargeBlock(m, 12, 50, 151)).toContain('每月最多充 200');
    expect(rechargeBlock(m, 17, 100, 300)).toBeNull();
    expect(rechargeBlock(m, 18, 5000, 9999)).toBeNull();
  });
});

describe('后台', () => {
  it('手动加减要写原因，同一次只记一次，不能扣成负的；近 30 天进出对得上', async () => {
    const a = await guest();
    const adjust = (coins: number, key: string, note = '补偿') => call<{ coins: number }>('/api/manage/economy/adjust', { user: a.userId, coins, note, key });
    expect((await adjust(100, 'k1')).d.coins).toBe(100);
    expect((await adjust(100, 'k1')).d.coins).toBe(100);
    expect((await adjust(-101, 'k2')).status).toBe(400);
    expect((await adjust(5, 'k3', ' ')).status).toBe(400);
    const r = (await call<{ flows: { kind: string; plus: number }[]; held: { coins: number } }>('/api/manage/economy')).d;
    expect(r.flows).toMatchObject([{ kind: 'admin', plus: 100 }]);
    expect(r.held.coins).toBe(100);
  });

  it('不合法的设置用默认，格式不对和重复的商品丢掉', () => {
    expect(normalizeEconomy(null)).toEqual(DEFAULT_ECONOMY);
    const one = DEFAULT_ECONOMY.items[0]!;
    const c = normalizeEconomy({ sign: [-1], items: [one, one, { ...one, id: 'b', look: { black: 'url(x)' } }, { ...one, id: 'c', price: 0 }] });
    expect(c.items).toEqual([one]);
    expect(c.sign).toEqual(DEFAULT_ECONOMY.sign);
  });
});
