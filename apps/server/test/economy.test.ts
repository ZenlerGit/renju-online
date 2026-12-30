import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAdaptorServer } from '@hono/node-server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ECONOMY_CONFIG, DEFAULT_SITE_CONFIG, type EconomyConfig, type EconomyView } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { channelOf, EconomyService } from '../src/economy/service.ts';
import { onError, router } from '../src/http.ts';
import { setCurrentSite } from '../src/site.ts';

const NOW = Date.parse('2026-12-31T12:00:00+08:00');
const DAY = 86_400_000;
const MIN = 60_000;
let store: Store;
let eco: EconomyService;
let c: EconomyConfig;
const use = () => setCurrentSite({ ...structuredClone(DEFAULT_SITE_CONFIG), economy: c }, 1);
const account = (id: string, createdAt = 0) => store.createAccount({ id, nickname: id, avatar: '', createdAt, lastSeen: createdAt });
const view = (id: string, now = NOW) => eco.view(id, 'web', now);
const coins = (id: string, n: number, ref: string) => store.economy.add(id, 'coin', { delta: n, reason: 'admin', ref }, c.energy, NOW);
/** 钱包等于流水加起来 */
const balanced = (id: string) => {
  const rows = store.economy.ledger(id, 1000);
  const w = store.economy.wallet(id, c.energy, rows[0]?.at ?? NOW);
  for (const [kind, have] of [['coin', w.coins], ['energy', w.energy.value]] as const) expect(rows.filter((r) => r.kind === kind).reduce((s, r) => s + r.delta, 0)).toBe(have);
};

beforeEach(async () => {
  store = await Store.open(':memory:');
  eco = new EconomyService(store, new AccountService(store));
  c = { ...structuredClone(DEFAULT_ECONOMY_CONFIG), enabled: true };
  use();
  account('a');
});
afterEach(() => setCurrentSite(structuredClone(DEFAULT_SITE_CONFIG), 0));

describe('体力', () => {
  it('新题扣一次，再进不扣；用完进不了，过 10 分钟又能进；做对给金币', () => {
    for (let i = 0; i < 20; i++) expect(eco.start('a', 'puzzle', `p${i}`, false, NOW)).toBe(true);
    expect(eco.start('a', 'puzzle', 'p0', false, NOW)).toBe(true);
    expect(view('a').energy).toMatchObject({ value: 0, nextMs: 10 * MIN });
    expect(eco.start('a', 'puzzle', 'new', false, NOW)).toBe(false);
    expect(eco.canPlay('a', 'casual', NOW)).toBe(true);
    expect(eco.start('a', 'puzzle', 'new', false, NOW + 10 * MIN)).toBe(true);
    eco.win('a', 'puzzle', 'p0', NOW);
    eco.win('a', 'puzzle', 'p0', NOW);
    eco.win('a', 'puzzle', '没开始过', NOW);
    expect(view('a').coins).toBe(2);
    balanced('a');
  });

  it('新人前几天不扣，照样算任务', () => {
    account('new', NOW - DAY);
    expect(view('new').energy.freeUntil).toBe(NOW + 2 * DAY);
    for (let i = 0; i < 30; i++) expect(eco.start('new', 'puzzle', `p${i}`, false, NOW)).toBe(true);
    eco.win('new', 'puzzle', 'p1', NOW);
    expect(view('new')).toMatchObject({ coins: 2, energy: { value: 20 } });
    expect(view('new').tasks[0]).toMatchObject({ kind: 'puzzle', done: 1 });
    expect(view('new', NOW + 2 * DAY).energy.freeUntil).toBeNull();
  });

  it('金币换体力：重发不买两次，一天有次数，能超过上限', () => {
    expect(() => eco.buyEnergy('a', 'r1', NOW)).toThrow('金币不够');
    expect(view('a').energy.value).toBe(20);
    coins('a', 1000, 'g');
    eco.buyEnergy('a', 'r1', NOW);
    eco.buyEnergy('a', 'r1', NOW);
    expect(view('a')).toMatchObject({ coins: 950, packsLeft: 4, energy: { value: 30 } });
    for (const r of ['r2', 'r3', 'r4', 'r5']) eco.buyEnergy('a', r, NOW);
    expect(() => eco.buyEnergy('a', 'r6', NOW)).toThrow('今天换满了');
    expect(view('a', NOW + DAY).packsLeft).toBe(5);
    balanced('a');
  });

  it('广告没看够不给，一个只领一次', () => {
    expect(() => eco.adStart('a', 'web', NOW)).toThrow();
    c.ads.on.web = true;
    const { ad } = eco.adStart('a', 'web', NOW);
    expect(() => eco.adDone('a', ad, 'web', NOW + 5_000)).toThrow('看完才有体力');
    eco.adDone('a', ad, 'web', NOW + 15_000);
    expect(() => eco.adDone('a', ad, 'web', NOW + 16_000)).toThrow();
    expect(view('a')).toMatchObject({ adsLeft: 2, energy: { value: 25 } });
    expect(eco.view('a', 'minigame', NOW).adsLeft).toBe(0);
  });
});

describe('金币', () => {
  it('签到一天一次，断了接着数', () => {
    eco.sign('a', NOW);
    eco.sign('a', NOW);
    expect(view('a')).toMatchObject({ coins: 20, sign: { count: 1, today: true } });
    eco.sign('a', NOW + 3 * DAY);
    eco.sign('a', NOW + 4 * DAY);
    expect(view('a').coins).toBe(70);
  });

  it('任务做完才能领，一天领一次；赢来的金币一天有上限', () => {
    expect(() => eco.task('a', 'puzzle', NOW)).toThrow('还没做完');
    c.playCoinsPerDay = 7;
    for (let i = 0; i < 5; i++) {
      eco.start('a', 'puzzle', `p${i}`, false, NOW);
      eco.win('a', 'puzzle', `p${i}`, NOW);
    }
    expect(view('a').coins).toBe(7);
    eco.task('a', 'puzzle', NOW);
    eco.task('a', 'puzzle', NOW);
    expect(view('a')).toMatchObject({ coins: 27 });
    expect(view('a').tasks[0]).toMatchObject({ done: 5, got: true });
    expect(view('a', NOW + DAY).tasks[0]).toMatchObject({ done: 0, got: false });
  });

  it('外观买了就戴上，能换下；下架的不能买，买过的照样戴', () => {
    expect(() => eco.buyItem('a', 'frame-gold', NOW)).toThrow('金币不够');
    coins('a', 5000, 'g');
    eco.buyItem('a', 'frame-gold', NOW);
    eco.buyItem('a', 'frame-gold', NOW);
    eco.buyItem('a', 'frame-jade', NOW);
    expect(view('a')).toMatchObject({ coins: 2200, worn: { frame: 'frame-jade' }, owned: ['frame-gold', 'frame-jade'] });
    c.shop.find((x) => x.id === 'frame-gold')!.on = false;
    eco.wear('a', 'frame', 'frame-gold');
    expect(view('a').worn).toEqual({ frame: 'frame-gold' });
    eco.wear('a', 'frame', null);
    expect(view('a').worn).toEqual({});
    expect(() => eco.wear('a', 'board', 'board-ink')).toThrow('还没有这件');
    expect(() => eco.buyItem('a', 'nothing', NOW)).toThrow('下架');
  });
});

describe('充值', () => {
  beforeEach(() => {
    c.pay.fake = true;
    c.pay.on.web = true;
  });

  it('按端开关；到账通知重复来只发一次，金额不对不发，退款收回', async () => {
    await expect(eco.order('a', 'p6', 'minigame', NOW)).rejects.toThrow('现在不能充值');
    const o = await eco.order('a', 'p6', 'web', NOW);
    expect(o).toMatchObject({ yuan: 6, coins: 660, pay: { fake: true } });
    expect(eco.paid(o.order, 'fake', 't1', 1, NOW)).toBe(false);
    expect(eco.paid(o.order, 'wechat', 't1', 6, NOW)).toBe(false);
    expect(eco.paid(o.order, 'fake', 't1', 6, NOW)).toBe(true);
    expect(eco.paid(o.order, 'fake', 't1', 6, NOW)).toBe(true);
    expect(view('a').coins).toBe(660);
    coins('a', -600, 'x');
    expect(eco.refund(o.order, NOW)).toBe(true);
    expect(eco.refund(o.order, NOW)).toBe(false);
    expect(view('a').coins).toBe(-600);
    balanced('a');
  });

  it('未成年人限额打开后：没标年龄不能充，标了按月累计', async () => {
    c.minors.on = true;
    await expect(eco.order('a', 'p6', 'web', NOW)).rejects.toThrow('实名');
    store.economy.setAge('a', 'young', c.energy, NOW);
    await expect(eco.order('a', 'p68', 'web', NOW)).rejects.toThrow('一次最多充 50 元');
    c.minors.young.month = 30;
    const o = await eco.order('a', 'p30', 'web', NOW);
    eco.paid(o.order, 'fake', 't', 30, NOW);
    await expect(eco.order('a', 'p1', 'web', NOW)).rejects.toThrow('一个月');
    expect((await eco.order('a', 'p1', 'web', NOW + DAY)).yuan).toBe(1);
  });
});

it('流水不能改、不能删', () => {
  coins('a', 1, 'g');
  const db = (store as unknown as { db: { exec(sql: string): void } }).db;
  expect(() => db.exec('UPDATE economy_ledger SET delta = 9')).toThrow('流水不能改');
  expect(() => db.exec('DELETE FROM economy_ledger')).toThrow('流水不能删');
});

it('并号：金币和外观归过去，两边流水都对得上', () => {
  account('b');
  coins('a', 3000, 'g');
  coins('b', 100, 'g');
  eco.buyItem('a', 'frame-gold', NOW);
  eco.start('a', 'puzzle', 'p1', false, NOW);
  store.login.merge('a', 'b');
  expect(view('b')).toMatchObject({ coins: 1100, owned: ['frame-gold'], energy: { value: 20 } });
  expect(eco.start('b', 'puzzle', 'p1', false, NOW)).toBe(true);
  expect(view('b').energy.value).toBe(20);
  balanced('b');
  account('fresh');
  store.login.merge('b', 'fresh');
  expect(view('fresh').coins).toBe(1100);
});

it('认得出从哪打开的', () => {
  expect(channelOf('Mozilla RenjuApp/1')).toBe('app');
  expect(channelOf('iPhone MicroMessenger')).toBe('wechat');
  expect(channelOf('iPhone MicroMessenger miniProgram')).toBe('minigame');
  expect(channelOf('x', 'minigame')).toBe('minigame');
  expect(channelOf('Chrome')).toBe('web');
});

describe('接口', () => {
  let server: Server;
  let base = '';
  let acc: AccountService;
  beforeEach(async () => {
    acc = new AccountService(store);
    eco = new EconomyService(store, acc);
    const app = router();
    app.onError(onError);
    app.route('/', acc.routes());
    app.route('/', eco.routes());
    server = createAdaptorServer({ fetch: app.fetch }) as Server;
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => void server.close());

  it('要登录、要开着；网页不能自己报排位，不能用没开的假支付', async () => {
    expect((await fetch(`${base}/api/rooms/economy`)).status).toBe(401);
    const { userId, key } = (await (await fetch(`${base}/api/account/register`, { method: 'POST', body: '{}' })).json()) as { userId: string; key: string };
    const headers = { 'x-user-id': userId, 'x-device-key': key };
    const post = async (what: string, body: object) => {
      const r = await fetch(`${base}/api/rooms/economy/${what}`, { method: 'POST', headers, body: JSON.stringify(body) });
      return { status: r.status, d: (await r.json()) as EconomyView & { error?: string } };
    };
    expect((await post('sign', {})).d).toMatchObject({ coins: 20, sign: { today: true } });
    expect((await post('play', { play: 'rank', ref: 'x' })).status).toBe(400);
    expect((await post('play', { play: 'puzzle', ref: '有空 格' })).status).toBe(400);
    expect((await post('play', { play: 'puzzle', ref: 'q-1' })).status).toBe(200);
    expect((await post('solved', { ref: 'q-1' })).d.coins).toBe(22);
    expect((await post('order', { pack: 'p1' })).status).toBe(403);
    expect((await post('fake-pay', { order: 'x' })).status).toBe(403);
    expect((await post('nope', {})).status).toBe(404);
    c.enabled = false;
    expect((await post('sign', {})).status).toBe(403);
  });
});
