import type { Server } from 'node:http';
import { createAdaptorServer } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_STAR_CONFIG, defaultConfig, newStar } from '@renju/core';
import { EmailCodes, normalizeEmail } from '../src/account/codes.ts';
import { AccountService } from '../src/account/routes.ts';
import { Store } from '../src/db.ts';
import { onError, router } from '../src/http.ts';

/** 绑邮箱走真的 HTTP；邮件不真发，验证码从「信」里取 */
let base = '';
let server: Server;
let store: Store;
const inbox = new Map<string, string>();
const mail = async (to: string, subject: string) => void inbox.set(to, subject.slice(0, 6));
let ip = 0;

function accountApp(account: AccountService) {
  const app = router();
  app.onError(onError);
  app.route('/', account.routes());
  return app;
}

beforeAll(async () => {
  store = await Store.open(':memory:');
  const account = new AccountService(store, { ready: () => true, send: mail });
  server = createAdaptorServer({ fetch: accountApp(account).fetch }) as Server;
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
    // 每 4 次换一个网络，验证码不碰每个网络的次数限制
    headers: { 'user-agent': 'iPhone MicroMessenger', 'x-forwarded-for': String(ip++ >> 2), ...(who ? { 'x-user-id': who.userId, 'x-device-key': who.key } : {}), ...(cookie ? { cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, cookie: r.headers.get('set-cookie') ?? '', d: (await r.json()) as any };
}
const guest = async (): Promise<Who> => (await call('/api/account/register', {})).d;
async function code(email: string): Promise<string> {
  expect((await call('/api/account/code', { email })).status).toBe(200);
  return inbox.get(email)!;
}
/** 用这台设备绑邮箱，返回绑好后的身份（钥匙不变） */
async function bind(email: string, who: Who): Promise<Who & { merged: boolean }> {
  const r = await call('/api/account/bind', { email, code: await code(email) }, who);
  expect(r.status).toBe(200);
  return { ...r.d, key: who.key };
}
/** 过了一分钟，同一个邮箱能再发验证码 */
async function later<T>(run: () => Promise<T>): Promise<T> {
  const now = Date.now;
  Date.now = () => now() + 61_000;
  try {
    return await run();
  } finally {
    Date.now = now;
  }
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

describe('绑邮箱', () => {
  it('没配发信邮箱时不能绑', async () => {
    const s = new AccountService(await Store.open(':memory:'));
    expect(await (await accountApp(s).request('/api/account/config')).json()).toEqual({ email: false });
  });

  it('新邮箱绑在自己账号上，编号、名字、钥匙不变；验证码错了绑不上；绑过的不能再绑', async () => {
    const email = fresh();
    const a = await guest();
    await call('/api/account/profile', { nickname: '小明' }, a);
    const c = await code(email);
    expect((await call('/api/account/bind', { email, code: 'x' }, a)).status).toBe(401);
    expect((await call('/api/account/bind', { email, code: c })).status).toBe(401);
    const r = await call('/api/account/bind', { email, code: c }, a);
    expect(r.d).toEqual({ userId: a.userId, nickname: '小明', avatar: '', email, merged: false });
    const me = await call('/api/account/me', undefined, a);
    expect(me.d).toEqual({ userId: a.userId, nickname: '小明', avatar: '', email });
    expect(me.cookie).toContain('HttpOnly');
    expect(store.login.devices(a.userId).map((d) => d.name)).toEqual(['iPhone · 微信']);
    const other = fresh();
    expect((await call('/api/account/bind', { email: other, code: await code(other) }, a)).status).toBe(400);
    expect(store.findAccountByIdentity('email', other)).toBeNull();
  });

  it('名字可以重名', async () => {
    const [a, b] = [await guest(), await guest()];
    for (const x of [a, b]) expect((await call('/api/account/profile', { nickname: '同名' }, x)).d.nickname).toBe('同名');
  });

  it('退出一台设备，另一台不受影响；都退出后不带钥匙也冒充不了', async () => {
    const email = fresh();
    const a = await bind(email, await guest());
    const b = await later(async () => bind(email, await guest()));
    expect(b).toMatchObject({ userId: a.userId, merged: true });
    const { devices } = (await call('/api/account/devices', undefined, b)).d;
    expect(devices).toHaveLength(2);
    await call('/api/account/devices/out', { id: devices.find((x: { here: boolean }) => !x.here).id }, b);
    expect((await call('/api/account/me', undefined, a)).d).toEqual({ error: 'signed-out' });
    expect((await call('/api/account/me', undefined, b)).status).toBe(200);
    await call('/api/account/logout', {}, b);
    expect(new AccountService(store).verifyWsHello(b.userId)).toBe(false);
  });

  const game = (id: string, roster: [string[], string[]], nicknames: Record<string, string>, winner: 0 | 1 | null = 0) => ({ id, roomId: '100001', number: 1, config: defaultConfig(), roster, nicknames, actions: [], result: winner === null ? null : ({ kind: 'win', winner, reason: 'five' } as const), startedAt: 1, endedAt: winner === null ? null : 2 });

  it('邮箱已经在别的账号上：这台设备的账号并过去，名字头像以旧账号为准，两台设备都能用', async () => {
    const email = fresh();
    const old = await guest();
    await call('/api/account/profile', { nickname: '老号' }, old);
    await bind(email, old);
    const [g, other] = [await guest(), await guest()];
    await call('/api/account/profile', { nickname: '临时', avatar: '🐼' }, g);
    store.saveGame(game('g-old', [[old.userId], [other.userId]], { [old.userId]: '老号', [other.userId]: '他' }));
    store.saveGame(game('g-new', [[g.userId], [other.userId]], { [g.userId]: '临时', [other.userId]: '他' }));
    const star = (seg: number) => ({ ...newStar(DEFAULT_STAR_CONFIG, seg), games: 1 });
    store.stars.save(old.userId, 2, star(9), DEFAULT_STAR_CONFIG);
    store.stars.save(g.userId, 2, star(1), DEFAULT_STAR_CONFIG);
    store.stars.save(g.userId, 1, star(4), DEFAULT_STAR_CONFIG);
    store.addFeedback({ userId: g.userId, nickname: '临时', text: '意见', at: 1 });

    const r = await later(() => bind(email, g));
    expect(r).toMatchObject({ userId: old.userId, nickname: '老号', merged: true });
    expect((await call('/api/me/stats', undefined, r)).d).toMatchObject({ total: 2, wins: 2 });
    expect((await call('/api/me/games', undefined, r)).d.games.map((x: { opponents: string[]; teammates: string[] }) => [x.opponents, x.teammates])).toEqual([[['他'], []], [['他'], []]]);
    // 段位：两边都有的赛季以旧账号为准，旧账号没有的赛季带过去
    expect(store.stars.get(old.userId, 2, DEFAULT_STAR_CONFIG).seg).toBe(9);
    expect(store.stars.history(old.userId, 2)).toEqual([{ n: 1, title: '峡月风回' }]);
    expect(store.listFeedback().find((f) => f.text === '意见')!.userId).toBe(old.userId);
    // 旧编号不能再用，原来那台设备照常
    expect((await call('/api/account/me', undefined, g)).status).toBe(401);
    expect((await call('/api/account/me', undefined, old)).status).toBe(200);
  });

  it('旧账号没起过名字、没选过头像，才用这台设备的', async () => {
    const email = fresh();
    await bind(email, await guest());
    const g = await guest();
    await call('/api/account/profile', { nickname: '新名字' }, g);
    expect(await later(() => bind(email, g))).toMatchObject({ nickname: '新名字', merged: true });
  });

  it('绑的时候没下完的棋，下完也算在旧账号上', async () => {
    const email = fresh();
    const old = await bind(email, await guest());
    const [g, other] = [await guest(), await guest()];
    const names = { [g.userId]: '我', [other.userId]: '他' };
    store.saveGame(game('g-live', [[g.userId], [other.userId]], names, null));
    await later(() => bind(email, g));
    // 房间里还拿着原来的编号，一直存到下完
    for (const w of [null, null, 0] as const) store.saveGame(game('g-live', [[g.userId], [other.userId]], names, w));
    expect(store.getGame('g-live')).toMatchObject({ roster: [[old.userId], [other.userId]], nicknames: { [old.userId]: '我' } });
    expect((await call('/api/me/stats', undefined, old)).d).toMatchObject({ total: 1, wins: 1 });
    expect(store.getPlayerStats(g.userId).total).toBe(0);
  });

  it('两台设备互相下过的，并号后那盘留着，算旧账号的', async () => {
    const email = fresh();
    const old = await bind(email, await guest());
    const g = await guest();
    store.saveGame(game('g-self', [[g.userId], [old.userId]], { [g.userId]: '新', [old.userId]: '旧' }));
    await later(() => bind(email, g));
    expect(store.getGame('g-self')!.roster).toEqual([[g.userId], [old.userId]]);
    expect((await call('/api/me/games', undefined, old)).d.games).toMatchObject([{ myTeam: 1, opponents: ['新'] }]);
  });

  it('换绑：旧的新的都要验证；新邮箱是别人的不行，验证码对之前不说有没有人用', async () => {
    const [email, next, taken] = [fresh(), fresh(), fresh()];
    const a = await bind(email, await guest());
    const other = await bind(taken, await guest());
    const change = (body: unknown) => call('/api/account/email', body, a);
    await later(async () => {
      expect((await change({ email, code: 'x', newCode: 'x' })).d.error).toBe('就是现在这个邮箱');
      const [c1, c2] = [await code(email), await code(taken)];
      expect((await change({ email: taken, code: c1, newCode: 'x' })).d.error).toContain('验证码');
      expect((await change({ email: taken, code: c1, newCode: c2 })).d.error).toBe('这个邮箱已经绑了别的账号');
    });
    expect(store.findAccountByIdentity('email', taken)).toBe(other.userId);
    expect(store.login.emailOf(a.userId)).toBe(email);
    await later(() => later(async () => {
      const [c1, c2] = [await code(email), await code(next)];
      expect((await change({ email: next, code: c1, newCode: c2 })).d).toEqual({ email: next });
    }));
    expect(store.findAccountByIdentity('email', email)).toBeNull();
    // 没绑过邮箱的不能换绑
    expect((await call('/api/account/email', { email: fresh(), code: 'x', newCode: 'x' }, await guest())).status).toBe(400);
  });

  it('验证码过期、错 3 次都绑不上，账号不动；发得太快会拦', async () => {
    const [email, email2] = [fresh(), fresh()];
    const g = await guest();
    const c = await code(email);
    expect((await call('/api/account/code', { email })).d.error).toContain('刚发过');
    const now = Date.now;
    Date.now = () => now() + 5 * 60_000 + 1;
    try {
      expect((await call('/api/account/bind', { email, code: c }, g)).status).toBe(401);
    } finally {
      Date.now = now;
    }
    const right = await code(email2);
    const wrong = right === '000000' ? '000001' : '000000';
    for (let i = 0; i < 3; i++) expect((await call('/api/account/bind', { email: email2, code: wrong }, g)).status).toBe(401);
    expect((await call('/api/account/bind', { email: email2, code: right }, g)).status).toBe(401);
    expect(store.login.emailOf(g.userId)).toBeNull();
  });

  it('验证码只能用一次：重复提交不会再并一次，绑过的设备不会并给别人', async () => {
    const [email, email2] = [fresh(), fresh()];
    const old = await bind(email, await guest());
    const [g, g2] = [await guest(), await guest()];
    const c = await later(() => code(email));
    const both = await later(() => Promise.all([g, g2].map((x) => call('/api/account/bind', { email, code: c }, x))));
    expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(store.login.devices(old.userId)).toHaveLength(2);
    await bind(email2, await guest());
    const stolen = await later(() => code(email2));
    expect((await later(() => call('/api/account/bind', { email: email2, code: stolen }, old))).d.error).toBe('已经绑过邮箱了');
    expect(store.findAccountByIdentity('email', email)).toBe(old.userId);
  });

  it('并号后，出的题、收到的答案、交的答案、解锁都归旧账号', async () => {
    const email = fresh();
    const old = await bind(email, await guest());
    const [g, other] = [await guest(), await guest()];
    const puzzle = (id: string, authorId: string) => store.puzzles.insert({ id, authorId, rule: 'freestyle', side: 'black', kind: 'vct', board: '', black: 'h8', white: 'i8', posKey: id, title: id, note: '', at: 1 });
    puzzle('10000001', g.userId);
    puzzle('10000002', other.userId);
    store.puzzles.addAnswer('10000001', other.userId, '[]', 2);
    store.puzzles.addAnswer('10000002', g.userId, '[]', 2);
    store.perms.give(g.userId, 'learn:x', 'feedback', 'r1');
    await later(() => bind(email, g));
    const p = store.puzzles;
    expect(p.listByAuthor(old.userId).map((x) => x.id)).toEqual(['10000001']);
    expect(p.badges(old.userId).toReview).toBe(1);
    expect(p.listByAccount(old.userId).map((x) => x.puzzle_id)).toEqual(['10000002']);
    expect(p.listByAuthor(g.userId)).toEqual([]);
    expect(store.perms.held(old.userId)).toContain('learn:x');
  });

  it('网页存的东西被清掉后，凭 Cookie 认回原来的账号', async () => {
    const a = await call('/api/account/register', {});
    await call('/api/account/profile', { nickname: '老王' }, a.d);
    const back = await call('/api/account/register', { userId: 'brand-new-id-1' }, undefined, a.cookie.split(';')[0]);
    expect(back.d).toMatchObject({ userId: a.d.userId, nickname: '老王' });
  });
});

describe('同步', () => {
  const item = (id: string, updatedAt: number, x: unknown = 1) => ({ kind: 'myGames', id, updatedAt, data: x === null ? null : { id, updatedAt, x } });
  it('留改得晚的，删除也同步，只给变过的；没绑邮箱不能存', async () => {
    const g = await guest();
    expect((await call('/api/me/sync', { since: 0, items: [] }, g)).status).toBe(403);
    const email = fresh();
    const a = await bind(email, g);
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
    const a = await bind(email, await guest());
    const p = (updatedAt: number, x: string) => ({ kind: 'puzzleProgress', id: 'me', updatedAt, data: { id: 'me', updatedAt, x } });
    const s1 = (await call('/api/me/sync', { since: 0, items: [p(10, 'one')] }, a)).d;
    const s2 = (await call('/api/me/sync', { since: 0, items: [p(20, 'two')] }, a)).d;
    expect(s2.items[0].data.x).toBe('one');
    expect((await call('/api/me/sync', { since: s1.rev, items: [p(20, 'both')] }, a)).d.items[0].same).toBe(true);
  });
  it('并号后，收藏也合在一起；同一条收藏留改得晚的', async () => {
    const email = fresh();
    const old = await bind(email, await guest());
    const fav = (id: string, updatedAt: number, x: string) => ({ ...item(id, updatedAt, x), kind: 'favorites' });
    await call('/api/me/sync', { since: 0, items: [fav('game:1', 5, '旧'), fav('game:2', 1, '旧')] }, old);
    const g = await later(async () => bind(email, await guest()));
    await call('/api/me/sync', { since: 0, items: [fav('game:1', 3, '新'), fav('game:3', 3, '新')] }, g);
    const all = (await call('/api/me/sync', { since: 0, items: [] }, old)).d.items;
    expect(all.map((x: { id: string; data: { x: string } }) => [x.id, x.data.x]).sort()).toEqual([['game:1', '旧'], ['game:2', '旧'], ['game:3', '新']]);
  });
  it('并号后，这台设备的棋谱传上去，和旧账号的合在一起', async () => {
    const email = fresh();
    const old = await bind(email, await guest());
    await call('/api/me/sync', { since: 0, items: [item('old', 1)] }, old);
    const g = await later(async () => bind(email, await guest()));
    const r = (await call('/api/me/sync', { since: 0, items: [item('new', 2)] }, g)).d;
    expect(r.items.map((x: { id: string }) => x.id).sort()).toEqual(['new', 'old']);
  });
  it('存满了不再收新的', async () => {
    const email = fresh();
    const a = await bind(email, await guest());
    const r = (await call('/api/me/sync', { since: 0, items: Array.from({ length: 205 }, (_, i) => item(`g${i}`, i + 1)) }, a)).d;
    expect(r.items).toHaveLength(200);
  });
});
