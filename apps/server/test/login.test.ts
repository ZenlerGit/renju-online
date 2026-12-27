import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultConfig, normalizeSiteConfig, type AccountPlan } from '@renju/core';
import { EmailCodes, normalizeEmail } from '../src/account/codes.ts';
import { AccountService, type JsonFn } from '../src/account/routes.ts';
import { LoginTickets, TICKET_MS } from '../src/account/tickets.ts';
import { Store } from '../src/db.ts';

/** 邮箱登录走真的 HTTP；邮件不真发，验证码从「信」里取 */
let base = '';
let server: Server;
let store: Store;
let plan: AccountPlan = 'email';
const inbox = new Map<string, string>();
const mail = async (to: string, subject: string) => void inbox.set(to, subject.slice(0, 6));
let ip = 0;

beforeAll(async () => {
  store = new Store(':memory:');
  const account = new AccountService(store, mail, () => plan);
  const json: JsonFn = (res, status, body, headers) => void res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    if (!(await account.handle(req, res, new URL(req.url!, 'http://x'), String(ip++ >> 2), json, async () => (raw ? JSON.parse(raw) : {})))) res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

interface Who {
  userId: string;
  key: string;
}
async function call(path: string, body?: unknown, who?: Who, cookie?: string) {
  const r = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'user-agent': 'iPhone MicroMessenger', ...(who ? { 'x-user-id': who.userId, 'x-device-key': who.key } : {}), ...(cookie ? { cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, cookie: r.headers.get('set-cookie') ?? '', d: (await r.json()) as any };
}
const guest = async (): Promise<Who> => (await call('/api/account/register', {})).d;
async function code(email: string): Promise<string> {
  expect((await call('/api/account/code', { email })).status).toBe(200);
  return inbox.get(email)!;
}
/** 每次一个新邮箱，不碰 60 秒间隔 */
let n = 0;
const fresh = () => `u${n++}@example.com`;

describe('验证码', () => {
  it('邮箱统一小写，不像邮箱的不收', () => {
    expect(normalizeEmail(' A.b@Example.COM ')).toBe('a.b@example.com');
    for (const x of ['a', 'a@b', 'a b@c.com', 'a@b.com\nBcc: x@y.com', 1]) expect(normalizeEmail(x)).toBeNull();
  });
  it('一分钟内不重发，5 分钟过期，错 3 次作废，用过作废', async () => {
    const c = new EmailCodes(mail);
    expect(await c.send('a@x.com', '1', 0)).toBeNull();
    expect(await c.send('a@x.com', '1', 59_000)).toContain('刚发过');
    const right = inbox.get('a@x.com')!;
    const wrong = right === '000000' ? '000001' : '000000';
    expect(c.check('a@x.com', right, true, 300_001)).toBe(false);
    expect(c.check('a@x.com', right, true, 1000)).toBe(true);
    for (let i = 0; i < 3; i++) expect(c.check('a@x.com', wrong, false, 1000)).toBe(false);
    expect(c.check('a@x.com', right, false, 1000)).toBe(false);
    await c.send('a@x.com', '1', 61_000);
    expect(c.check('a@x.com', inbox.get('a@x.com'), false, 61_000)).toBe(true);
    expect(c.check('a@x.com', inbox.get('a@x.com'), false, 61_000)).toBe(false);
  });
  it('同一网络每小时最多 10 次；没发出去能马上再试', async () => {
    const c = new EmailCodes(mail);
    for (let i = 0; i < 10; i++) expect(await c.send(`m${i}@x.com`, '1')).toBeNull();
    expect(await c.send('m10@x.com', '1')).toContain('太多');
    let fail = true;
    const d = new EmailCodes(async () => (fail ? Promise.reject(new Error('x')) : undefined));
    expect(await d.send('b@x.com', '1')).toContain('没发出去');
    fail = false;
    expect(await d.send('b@x.com', '1')).toBeNull();
  });
});

describe('登录', () => {
  it('没配发信邮箱时不能登录', async () => {
    const s = new AccountService(new Store(':memory:'));
    let got: unknown;
    await s.handle({ method: 'GET', headers: {} } as never, {} as never, new URL('http://x/api/account/config'), '1', (_r, _s, b) => (got = b), async () => ({}));
    expect(got).toEqual({ methods: [] });
  });

  it('新邮箱：游客账号直接变成它的；第二台设备进同一个账号，两台都能用', async () => {
    const email = fresh();
    const a = await guest();
    await call('/api/account/profile', { nickname: '小明' }, a);
    const r1 = (await call('/api/account/login', { email, code: await code(email) }, a)).d;
    expect(r1).toMatchObject({ userId: a.userId, created: true, nickname: '小明', login: email });
    const old = store.login.devices(a.userId);
    expect(old).toHaveLength(1);
    expect(old[0]!.name).toBe('iPhone · 微信');
    const me = await call('/api/account/me', undefined, r1);
    expect(me.d).toMatchObject({ email, hasPassword: false });
    expect(me.cookie).toContain('HttpOnly');
  });

  it('密码：设新密码要验证码，设好后别的设备被退出', async () => {
    const email = fresh();
    const a = await guest();
    const c = await code(email);
    expect((await call('/api/account/login', { email, code: c, password: '123' }, a)).status).toBe(400);
    const r = (await call('/api/account/login', { email, code: c, password: 'test-pass-1' }, a)).d as Who;
    expect((await call('/api/account/me', undefined, a)).d).toEqual({ error: 'signed-out' });
    expect((await call('/api/account/login', { email, password: 'wrong-pass' })).status).toBe(401);
    expect((await call('/api/account/login', { email: fresh(), password: 'test-pass-1' })).status).toBe(401);
    const b = (await call('/api/account/login', { email, password: 'test-pass-1' }, await guest())).d as Who;
    expect(b.userId).toBe(r.userId);
    const { devices } = (await call('/api/account/devices', undefined, b)).d;
    expect(devices).toHaveLength(2);
    // 单独退出另一台，自己不受影响
    await call('/api/account/devices/out', { id: devices.find((x: { here: boolean }) => !x.here).id }, b);
    expect((await call('/api/account/me', undefined, r)).d).toEqual({ error: 'signed-out' });
    expect((await call('/api/account/me', undefined, b)).status).toBe(200);
    // 都退出后，不带钥匙也冒充不了
    await call('/api/account/logout', {}, b);
    expect(new AccountService(store).verifyWsHello(b.userId)).toBe(false);
  });

  it('密码试错太多次先锁住', async () => {
    const email = fresh();
    for (let i = 0; i < 10; i++) expect((await call('/api/account/login', { email, password: 'x' })).status).toBe(401);
    expect((await call('/api/account/login', { email, password: 'x' })).status).toBe(429);
  });

  it('把游客并进账号：对局、出的题归过来；登录过的账号不能并', async () => {
    const email = fresh();
    const a = (await call('/api/account/login', { email, code: await code(email) }, await guest())).d as Who;
    const g = await guest();
    const other = await guest();
    store.saveGame({ id: 'gm', roomId: '100001', number: 1, config: defaultConfig(), roster: [[g.userId], [other.userId]], nicknames: { [g.userId]: '我', [other.userId]: '他' }, actions: [], result: { kind: 'win', winner: 0, reason: 'five' }, startedAt: 1, endedAt: 2 });
    expect((await call('/api/account/merge', { userId: g.userId, key: 'not-the-key' }, a)).status).toBe(400);
    expect((await call('/api/account/merge', { userId: g.userId, key: g.key }, a)).status).toBe(200);
    expect((await call('/api/me/stats', undefined, a)).d).toMatchObject({ total: 1, wins: 1 });
    const game = (await call('/api/me/games', undefined, a)).d.games[0];
    expect(game).toMatchObject({ teammates: [], opponents: ['他'], myTeam: 0 });
    const email2 = fresh();
    const b = (await call('/api/account/login', { email: email2, code: await code(email2) }, other)).d as Who;
    expect((await call('/api/account/merge', { userId: b.userId, key: b.key }, a)).status).toBe(400);
  });

  it('换邮箱：旧的新的都要验证', async () => {
    const [email, next] = [fresh(), fresh()];
    const a = (await call('/api/account/login', { email, code: await code(email) }, await guest())).d as Who;
    const later = Date.now;
    Date.now = () => later() + 61_000;
    try {
      const [c1, c2] = [await code(email), await code(next)];
      expect((await call('/api/account/email', { email: next, code: c1, newCode: 'x' }, a)).status).toBe(401);
      expect((await call('/api/account/email', { email: next, code: c1, newCode: c2 }, a)).d).toEqual({ email: next });
    } finally {
      Date.now = later;
    }
    expect(store.findAccountByIdentity('email', email)).toBeNull();
  });

  it('网页存的东西被清掉后，凭 Cookie 认回原来的账号', async () => {
    const a = await call('/api/account/register', {});
    await call('/api/account/profile', { nickname: '老王' }, a.d);
    const back = await call('/api/account/register', { userId: 'brand-new-id-1' }, undefined, a.cookie.split(';')[0]);
    expect(back.d).toMatchObject({ userId: a.d.userId, nickname: '老王' });
  });
});

describe('账号方案', () => {
  afterEach(() => void (plan = 'email'));
  const methods = async () => (await call('/api/account/config')).d.methods;

  it('后台选哪套就只开哪套的登录方式；旧配置和乱填的当邮箱', async () => {
    expect(await methods()).toEqual(['email']);
    const g = await guest();
    expect((await call('/api/account/name', { name: '甲', password: 'test-pass-1' }, g)).status).toBe(404);
    expect((await call('/api/account/ticket', {}, g)).status).toBe(404);
    plan = 'all';
    expect(await methods()).toEqual(['name', 'scan', 'email']);
    expect(normalizeSiteConfig({}).account.plan).toBe('email');
    expect(normalizeSiteConfig({ account: { plan: 'toString' } }).account.plan).toBe('email');
    expect(normalizeSiteConfig({ account: { plan: 'scan' } }).account.plan).toBe('scan');
  });

  it('名字 + 密码：设好后换设备能登录；名字别人占不了，也冒充不了', async () => {
    plan = 'name';
    const a = await guest();
    expect((await call('/api/account/name', { name: 'Tom 猫', password: '123' }, a)).status).toBe(400);
    expect((await call('/api/account/name', { name: 'Tom 猫', password: 'test-pass-1' }, a)).d).toEqual({ nickname: 'Tom 猫', login: 'Tom 猫' });
    const b = await guest();
    for (const path of ['name', 'profile'])
      for (const same of ['tom猫', 'ＴＯＭ猫']) {
        const r = await call(`/api/account/${path}`, { name: same, nickname: same, password: 'test-pass-2' }, b);
        expect(r.status).toBe(409);
        expect(r.d.suggest).toHaveLength(3);
      }
    const service = new AccountService(store, null, () => 'name');
    expect(service.shownName(b.userId, 'tom猫')).toBe('tom猫2');
    expect(service.shownName(a.userId, 'Tom 猫')).toBe('Tom 猫');
    expect((await call('/api/account/login', { name: 'Tom 猫', password: 'wrong-pass' })).status).toBe(401);
    expect((await call('/api/account/login', { name: '没这个人', password: 'test-pass-1' })).status).toBe(401);
    const c = (await call('/api/account/login', { name: 'tom猫', password: 'test-pass-1' }, b)).d;
    expect(c).toMatchObject({ userId: a.userId, nickname: 'Tom 猫', login: 'Tom 猫' });
    // 改名：旧名字放出来，新名字归他；改密码后别的设备要重新登录
    expect((await call('/api/account/profile', { nickname: '新名字' }, c)).status).toBe(200);
    expect((await call('/api/account/profile', { nickname: 'Tom 猫' }, b)).status).toBe(200);
    expect((await call('/api/account/login', { name: '新名字', password: 'test-pass-1' })).d.userId).toBe(a.userId);
    expect((await call('/api/account/name', { name: '新名字', password: 'test-pass-3' }, c)).status).toBe(200);
    expect((await call('/api/account/me', undefined, a)).d).toEqual({ error: 'signed-out' });
    expect((await call('/api/me/sync', { since: 0, items: [] }, c)).status).toBe(200);
  });

  it('名字登录试错太多次先锁住；换名字建议不超过 12 个字', async () => {
    plan = 'name';
    const long = '一二三四五六七八九十甲乙';
    await call('/api/account/name', { name: long, password: 'test-pass-1' }, await guest());
    expect(store.login.freeNames(long, 1)).toEqual(['一二三四五六七八九十甲2']);
    for (let i = 0; i < 10; i++) expect((await call('/api/account/login', { name: long, password: 'x' })).status).toBe(401);
    expect((await call('/api/account/login', { name: long, password: 'test-pass-1' })).status).toBe(429);
  });

  it('扫码：老设备同意后新设备登录成同一个账号，码只能用一次', async () => {
    plan = 'scan';
    const old = await guest();
    await call('/api/account/profile', { nickname: '老设备' }, old);
    const fresh = await guest();
    const t = (await call('/api/account/ticket', {}, fresh)).d;
    expect(t.code).toMatch(/^[A-Z2-9]{8}$/);
    expect((await call('/api/account/ticket/take', { ticket: t.ticket }, fresh)).d).toEqual({ state: 'wait' });
    // 只看见码的人取不走
    expect((await call('/api/account/ticket/take', { ticket: t.code })).d).toEqual({ state: 'gone' });
    expect((await call('/api/account/ticket/look', { code: t.code })).status).toBe(401);
    const spoken = `${t.code.slice(0, 4).toLowerCase()} ${t.code.slice(4)}`;
    expect((await call('/api/account/ticket/look', { code: spoken }, old)).d.device).toBe('iPhone · 微信');
    // 只看不算同意
    expect((await call('/api/account/ticket/take', { ticket: t.ticket }, fresh)).d).toEqual({ state: 'wait' });
    expect((await call('/api/account/ticket/ok', { code: spoken }, old)).d.login).toBe('已登录');
    expect((await call('/api/account/ticket/ok', { code: t.code }, fresh)).status).toBe(404);
    const r = (await call('/api/account/ticket/take', { ticket: t.ticket }, fresh)).d;
    expect(r).toMatchObject({ userId: old.userId, nickname: '老设备', login: '已登录' });
    expect((await call('/api/account/ticket/take', { ticket: t.ticket }, fresh)).d).toEqual({ state: 'gone' });
    expect((await call('/api/account/me', undefined, old)).status).toBe(200);
    expect((await call('/api/account/me', undefined, r)).d).toMatchObject({ login: '已登录', methods: ['scan'] });
    // 新设备原来的游客能并进来
    expect((await call('/api/account/merge', { userId: fresh.userId, key: fresh.key }, r)).status).toBe(200);
  });

  it('票 5 分钟过期', () => {
    const t = new LoginTickets();
    const a = t.create('电脑', 0)!;
    expect(t.deviceOf(a.code, TICKET_MS)).toBe('电脑');
    expect(t.approve(a.code, 'x', TICKET_MS + 1)).toBe(false);
    expect(t.take(a.ticket, TICKET_MS + 1)).toBe('gone');
  });

  it('合起来：名字账号再绑邮箱，两种都能登录；换回邮箱方案账号还在', async () => {
    plan = 'all';
    const a = await guest();
    await call('/api/account/name', { name: '合起来', password: 'test-pass-1' }, a);
    const email = fresh();
    expect((await call('/api/account/email', { email, newCode: await code(email) }, a)).d).toEqual({ email });
    expect((await call('/api/account/login', { email, password: 'test-pass-1' })).d.userId).toBe(a.userId);
    expect((await call('/api/account/login', { name: '合起来', password: 'test-pass-1' })).d.userId).toBe(a.userId);
    plan = 'email';
    expect((await call('/api/account/me', undefined, a)).d).toMatchObject({ login: email, ownsName: true });
    expect((await call('/api/account/login', { email, password: 'test-pass-1' })).d.userId).toBe(a.userId);
  });
});

describe('同步', () => {
  const item = (id: string, updatedAt: number, x: unknown = 1) => ({ kind: 'myGames', id, updatedAt, data: x === null ? null : { id, updatedAt, x } });
  it('留改得晚的，删除也同步，只给变过的；没登录不能存', async () => {
    const g = await guest();
    expect((await call('/api/me/sync', { since: 0, items: [] }, g)).status).toBe(403);
    const email = fresh();
    const a = (await call('/api/account/login', { email, code: await code(email) }, g)).d as Who;
    const now = Date.now();
    const s1 = (await call('/api/me/sync', { since: 0, items: [item('a', now), item('b', now)] }, a)).d;
    expect(s1.items).toHaveLength(2);
    expect(s1.items[0].same).toBe(true);
    const s2 = (await call('/api/me/sync', { since: 0, items: [item('a', now - 5, 'old'), item('b', now + 5, null)] }, a)).d;
    expect(s2.items.find((x: { id: string }) => x.id === 'a').data.x).toBe(1);
    const s3 = (await call('/api/me/sync', { since: s1.rev, items: [] }, a)).d;
    expect(s3.items).toEqual([{ kind: 'myGames', id: 'b', updatedAt: now + 5, data: null }]);
    expect((await call('/api/me/sync', { since: 0, items: [{ kind: 'toString', id: 'x', updatedAt: 1, data: {} }] }, a)).status).toBe(400);
  });
  it('残局进度别的设备先改过就不收，等网页合并', async () => {
    const email = fresh();
    const a = (await call('/api/account/login', { email, code: await code(email) }, await guest())).d as Who;
    const p = (updatedAt: number, x: string) => ({ kind: 'puzzleProgress', id: 'me', updatedAt, data: { id: 'me', updatedAt, x } });
    const s1 = (await call('/api/me/sync', { since: 0, items: [p(10, 'one')] }, a)).d;
    const s2 = (await call('/api/me/sync', { since: 0, items: [p(20, 'two')] }, a)).d;
    expect(s2.items[0].data.x).toBe('one');
    expect((await call('/api/me/sync', { since: s1.rev, items: [p(20, 'both')] }, a)).d.items[0].same).toBe(true);
  });
  it('存满了不再收新的', async () => {
    const email = fresh();
    const a = (await call('/api/account/login', { email, code: await code(email) }, await guest())).d as Who;
    const r = (await call('/api/me/sync', { since: 0, items: Array.from({ length: 205 }, (_, i) => item(`g${i}`, i + 1)) }, a)).d;
    expect(r.items).toHaveLength(200);
  });
});
