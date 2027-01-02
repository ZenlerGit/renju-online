import { createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BUILTIN_WEB, DEFAULT_SITE_CONFIG, ENGINE_DIR, SPEECH_DIR, type AppAssets, PROTOCOL_VERSION, type OpeningBookFile, type RoomView, type ServerMessage, type SiteConfig } from '@renju/core';
import { hashPassword } from '../src/admin.ts';

/**
 * 管理后台端到端测试：启动真正的服务进程（临时数据库），密码用测试专用的，现场生成哈希。
 */

const PASSWORD = 'test-only-password-123';
const dirs: string[] = [];
const servers: ChildProcess[] = [];

// 开局库不在仓库里：读仓库外的内容目录（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content），没有就跳过要用它的测试
const BOOK = join(process.env.RENJU_CONTENT ?? resolve(import.meta.dirname, '../../../../renju-content'), 'opening-book/sxg-v1.json');
const HAS_BOOK = existsSync(BOOK);

async function startServer(env: Record<string, string>): Promise<string> {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const dir = mkdtempSync(join(tmpdir(), 'renju-admin-'));
  dirs.push(dir);
  if (HAS_BOOK) copyFileSync(BOOK, join(dir, 'opening-book.json'));
  const base: Record<string, string | undefined> = { ...process.env, ADMIN_PASSWORD_HASH: undefined, ADMIN_SECRET: undefined };
  const server = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/index.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...base, PORT: String(port), HOST: '127.0.0.1', DB_FILE: join(dir, 'test.db'), ...env } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  servers.push(server);
  let log = '';
  await new Promise<void>((ok, fail) => {
    const t = setTimeout(() => fail(new Error('服务没有启动：' + log)), 15000);
    const on = (b: Buffer) => {
      log += b.toString();
      if (log.includes('已启动')) {
        clearTimeout(t);
        ok();
      }
    };
    server.stdout!.on('data', on);
    server.stderr!.on('data', on);
    server.on('exit', (code) => fail(new Error(`服务退出 ${code}：${log}`)));
  });
  return `http://127.0.0.1:${port}`;
}

let BASE = '';
let NOPW = '';
let ipSeq = 1;

beforeAll(async () => {
  [BASE, NOPW] = await Promise.all([startServer({ ADMIN_PASSWORD_HASH: hashPassword(PASSWORD) }), startServer({})]);
}, 30000);

afterAll(() => {
  for (const s of servers) s.kill();
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {
      /* Windows 上数据库文件可能还被占用 */
    }
  }
});

async function api(base: string, method: string, path: string, opts: { body?: unknown; cookie?: string; ip?: string } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': opts.ip ?? '10.1.0.1',
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, setCookie: res.headers.get('set-cookie') };
}

async function login(ip = `10.2.0.${ipSeq++}`): Promise<string> {
  const r = await api(BASE, 'POST', '/api/manage/login', { body: { password: PASSWORD }, ip });
  expect(r.status).toBe(200);
  expect(r.setCookie).toMatch(/HttpOnly/i);
  expect(r.setCookie).toMatch(/SameSite=Lax/i);
  return r.setCookie!.split(';')[0]!;
}

const clone = (c: SiteConfig): SiteConfig => structuredClone(c);

async function getSite(): Promise<SiteConfig> {
  return (await api(BASE, 'GET', '/api/site')).body as SiteConfig;
}

/** 建房并用 WebSocket 进房读出设置 */
async function roomConfig(config?: Record<string, unknown>): Promise<{ status: number; room?: RoomView }> {
  const userId = `test-admin-${Math.random().toString(36).slice(2, 10)}`;
  const res = await fetch(`${BASE}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.3.0.${ipSeq++}` },
    body: JSON.stringify({ userId, config }),
  });
  if (res.status !== 200) return { status: res.status };
  const { roomId } = (await res.json()) as { roomId: string };
  const ws = new WebSocket(`${BASE.replace("http", "ws")}/ws`, { perMessageDeflate: false });
  await new Promise((ok, fail) => (ws.once('open', ok), ws.once('error', fail)));
  const room = await new Promise<RoomView>((ok, fail) => {
    const t = setTimeout(() => fail(new Error('没收到房间')), 3000);
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as ServerMessage;
      if (m.t === 'room') {
        clearTimeout(t);
        ok(m.room);
      }
    });
    ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, userId, nickname: '测试' }));
    ws.send(JSON.stringify({ t: 'join', roomId }));
  });
  ws.close();
  return { status: 200, room };
}

describe('登录', () => {
  it('公开读取站点配置（没保存过就是出厂默认）', async () => {
    const s = await getSite();
    expect(s.rules.map((r) => r.key)).toEqual(DEFAULT_SITE_CONFIG.rules.map((r) => r.key));
    expect(s.defaults.ruleKey).toBe('freestyle');
  });

  it('没登录不能读写后台', async () => {
    expect((await api(BASE, 'GET', '/api/manage/site')).status).toBe(401);
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: DEFAULT_SITE_CONFIG })).status).toBe(401);
    expect((await api(BASE, 'GET', '/api/manage/log')).status).toBe(401);
    const me = await api(BASE, 'GET', '/api/manage/me');
    expect(me.body).toEqual({ authed: false, configured: true });
  });

  it('密码对：发 cookie，me 显示已登录；退出后 cookie 清掉', async () => {
    const cookie = await login();
    expect((await api(BASE, 'GET', '/api/manage/me', { cookie })).body.authed).toBe(true);
    expect((await api(BASE, 'GET', '/api/manage/site', { cookie })).status).toBe(200);
    const out = await api(BASE, 'POST', '/api/manage/logout', { cookie });
    expect(out.setCookie).toMatch(/Max-Age=0/);
  });

  it('伪造或篡改的 cookie 不认', async () => {
    const cookie = await login();
    const forged = cookie.replace(/=(\d+)\./, (_, exp: string) => `=${Number(exp) + 1000}.`);
    expect((await api(BASE, 'GET', '/api/manage/site', { cookie: forged })).status).toBe(401);
    expect((await api(BASE, 'GET', '/api/manage/site', { cookie: 'renju_admin=9999999999999.abc' })).status).toBe(401);
  });

  it('密码错返回 401；同一 IP 连错 5 次锁定，锁定期间密码对也不行；别的 IP 不受影响', async () => {
    const ip = '10.9.9.9';
    for (let i = 0; i < 4; i++) {
      const r = await api(BASE, 'POST', '/api/manage/login', { body: { password: 'wrong' }, ip });
      expect(r.status).toBe(401);
      expect(r.body.error).toContain('密码不对');
    }
    const fifth = await api(BASE, 'POST', '/api/manage/login', { body: { password: 'wrong' }, ip });
    expect(fifth.status).toBe(429);
    const locked = await api(BASE, 'POST', '/api/manage/login', { body: { password: PASSWORD }, ip });
    expect(locked.status).toBe(429);
    expect(locked.body.error).toContain('分钟后再试');
    await login('10.9.9.10');
  });

  it('没有设置 ADMIN_PASSWORD_HASH 时一律拒绝登录', async () => {
    const r = await api(NOPW, 'POST', '/api/manage/login', { body: { password: PASSWORD } });
    expect(r.status).toBe(403);
    expect((await api(NOPW, 'POST', '/api/manage/login', { body: { password: '' } })).status).toBe(403);
    expect((await api(NOPW, 'GET', '/api/manage/me')).body).toEqual({ authed: false, configured: false });
  });
});

describe('保存与校验', () => {
  const bad: [string, (c: SiteConfig) => void, string][] = [
    ['规则 key 重复', (c) => (c.rules[1]!.key = c.rules[0]!.key), '重复'],
    ['一条都没启用', (c) => c.rules.forEach((r) => (r.enabled = false)), '至少要启用一条规则'],
    ['默认规则没启用', (c) => (c.rules.find((r) => r.key === c.defaults.ruleKey)!.enabled = false), '没有启用'],
    ['人数超上限', (c) => (c.defaults.teamSizes = [10, 1]), '人数'],
    ['人数为 0', (c) => (c.defaults.teamSizes = [0, 1]), '人数'],
    ['局时档位超 999', (c) => c.options.minutes.push(1000), '局时档位'],
    ['悔棋 10 次', (c) => (c.defaults.undoLimit = 10), '悔棋'],
    ['倒计时 31 秒', (c) => (c.defaults.startCountdown = 31), '倒计时'],
    ['开局流程不存在', (c) => ((c.rules[0] as { opening: string }).opening = 'pro'), '开局流程'],
    ['开局方式不存在', (c) => (c.rules[0]!.method = 'nope'), '开局方式'],
    ['同一方式下多条规则却设了两层', (c) => (c.rules.find((r) => r.key === 'freeRandom5')!.level = 2), '三层'],
    ['两条规则四个字段全一样', (c) => { c.rules[0]!.level = 3; c.rules.push({ ...structuredClone(c.rules[0]!), key: 'dup-1', name: '重复' }); }, '都一样'],
    ['底层规则不存在', (c) => ((c.rules[0] as { rule: string }).rule = 'caro'), '底层规则'],
    ['一句话说明超 60 字', (c) => (c.rules[0]!.desc = '字'.repeat(61)), '60'],
    ['图解坐标越界', (c) => (c.rules[0]!.steps = [{ title: 'a', text: '', board: { stones: [[5, 0, 'b']] } }]), '坐标'],
    ['默认局时不在档位里', (c) => (c.defaults.minutes = 7), '档位'],
  ];
  for (const [name, mutate, msg] of bad) {
    it(`拒绝：${name}`, async () => {
      const cookie = await login();
      const c = clone(await getSite());
      mutate(c);
      const r = await api(BASE, 'PUT', '/api/manage/site', { body: c, cookie });
      expect(r.status).toBe(400);
      expect(r.body.error).toContain(msg);
    });
  }
});

describe('修改记录、退回、默认值生效', () => {
  it('保存后立即生效：新房间用默认设置；修改记录能退回', async () => {
    const cookie = await login();
    const before = await getSite();
    const c = clone(before);
    c.defaults.teamSizes = [2, 3];
    c.defaults.ruleKey = 'rif';
    c.defaults.minutes = 15;
    c.defaults.moveSeconds = 30;
    c.defaults.incrementSeconds = 3;
    c.defaults.undoLimit = 5;
    c.defaults.hostColor = 'white';
    c.defaults.chatMode = 'split';
    c.texts.slogan = '测试标语';
    const saved = await api(BASE, 'PUT', '/api/manage/site', { body: c, cookie });
    expect(saved.status).toBe(200);
    expect((await getSite()).texts.slogan).toBe('测试标语');

    const { room } = await roomConfig();
    expect(room!.config).toMatchObject({
      teamSizes: [2, 3],
      rule: 'renju',
      opening: 'rif',
      firstTeam: 1,
      clock: { gameSeconds: 900, moveSeconds: 30, incrementSeconds: 3 },
      undoLimit: 5,
      chatMode: 'split',
    });
    // 房主自己选的设置优先
    const own = await roomConfig({ undoLimit: 1, rule: 'freestyle', opening: 'none' });
    expect(own.room!.config).toMatchObject({ undoLimit: 1, rule: 'freestyle', opening: 'none', teamSizes: [2, 3] });

    const log = (await api(BASE, 'GET', '/api/manage/log', { cookie })).body.log as { id: number; summary: string }[];
    expect(log[0]!.summary).toContain('完整模式');
    expect(log[0]!.summary).toContain('文案');
    const one = await api(BASE, 'GET', `/api/manage/log/${log[0]!.id}`, { cookie });
    expect(one.body.config.defaults.undoLimit).toBe(5);

    // 再改一次，然后退回到上一版
    const c2 = clone(c);
    c2.defaults.undoLimit = 0;
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: c2, cookie })).status).toBe(200);
    expect((await roomConfig()).room!.config.undoLimit).toBe(0);
    const rv = await api(BASE, 'POST', `/api/manage/revert/${log[0]!.id}`, { cookie });
    expect(rv.status).toBe(200);
    expect((await getSite()).defaults.undoLimit).toBe(5);
    const log2 = (await api(BASE, 'GET', '/api/manage/log', { cookie })).body.log as { summary: string }[];
    expect(log2[0]!.summary).toContain(`退回到 #${log[0]!.id}`);
    expect((await api(BASE, 'POST', '/api/manage/revert/99999', { cookie })).status).toBe(404);

    // 恢复出厂，免得影响别的测试
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: DEFAULT_SITE_CONFIG, cookie })).status).toBe(200);
  });

  it('停用的规则不能建房', async () => {
    const cookie = await login();
    const c = clone(await getSite());
    c.rules.find((r) => r.key === 'swap2')!.enabled = false;
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: c, cookie })).status).toBe(200);
    expect((await roomConfig({ rule: 'freestyle', opening: 'swap2' })).status).toBe(400);
    expect((await roomConfig({ rule: 'freestyle', opening: 'swap1' })).status).toBe(200);
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: DEFAULT_SITE_CONFIG, cookie })).status).toBe(200);
  });
});

describe('快捷短语语音', () => {
  it('登录后上传 mp3，存成文件能下载；配到句子上保存后公开配置里能看到', async () => {
    const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200, 7)]);
    const data = `data:audio/mpeg;base64,${mp3.toString('base64')}`;
    expect((await api(BASE, 'POST', '/api/manage/voice', { body: { data } })).status).toBe(401);
    const cookie = await login();
    const bad = await api(BASE, 'POST', '/api/manage/voice', { body: { data: `data:audio/mpeg;base64,${Buffer.from('<html>hello world</html>').toString('base64')}` }, cookie });
    expect(bad.status).toBe(400);
    const up = await api(BASE, 'POST', '/api/manage/voice', { body: { data }, cookie });
    expect(up.status).toBe(200);
    const voice = up.body.voice as string;
    expect(voice).toMatch(/^[0-9a-f]{16}\.mp3$/);
    const file = await fetch(`${BASE}/api/rooms/voice/${voice}`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('audio/mpeg');
    expect(Buffer.from(await file.arrayBuffer()).equals(mp3)).toBe(true);
    expect((await fetch(`${BASE}/api/rooms/voice/0000000000000000.mp3`)).status).toBe(404);

    const c = clone(await getSite());
    c.chat.phrases = [{ text: '不必理会', voice }, { text: '好棋！' }];
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: c, cookie })).status).toBe(200);
    expect((await getSite()).chat.phrases).toEqual([{ text: '不必理会', voice }, { text: '好棋！' }]);
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: DEFAULT_SITE_CONFIG, cookie })).status).toBe(200);
  });
});

describe('自己出题', () => {
  it('上限和定期清理能在后台改，超范围拒绝；看题和屏蔽要登录', async () => {
    expect((await api(BASE, 'GET', '/api/manage/puzzles')).status).toBe(401);
    expect((await api(BASE, 'POST', '/api/manage/puzzles/hide', { body: { id: '12345678', hidden: true } })).status).toBe(401);
    const cookie = await login();
    expect((await api(BASE, 'GET', '/api/manage/puzzles', { cookie })).body).toEqual({ puzzles: [], more: false });
    expect((await api(BASE, 'POST', '/api/manage/puzzles/hide', { body: { id: '12345678', hidden: true }, cookie })).status).toBe(404);
    const c = clone(await getSite());
    c.customPuzzle = { ...c.customPuzzle, perDay: 5, cleanupEveryDays: 7, cleanupOlderThanDays: 90 };
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: c, cookie })).status).toBe(200);
    expect((await getSite()).customPuzzle).toMatchObject({ perDay: 5, cleanupEveryDays: 7, cleanupOlderThanDays: 90 });
    c.customPuzzle.triesPerPuzzle = 0;
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: c, cookie })).status).toBe(400);
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: DEFAULT_SITE_CONFIG, cookie })).status).toBe(200);
  });
});

describe('开屏', () => {
  it('传文件 → 保存 → App 拉到列表和文件；没登录、太大、格式不对的不收', async () => {
    const cookie = await login();
    // 没存过：App 和网页都是自带的，文件内容和名字里的哈希对得上（App 按它核对）
    for (const file of [(await api(BASE, 'GET', '/api/home/splash')).body.items[0].file, BUILTIN_WEB.file]) {
      const b = Buffer.from(await (await fetch(`${BASE}/api/home/splash/${file}`)).arrayBuffer());
      expect(createHash('sha256').update(b).digest('hex').slice(0, 16)).toBe(file.slice(0, 16));
    }
    const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(50, 1)]);
    const send = (b: Buffer, c = cookie) => fetch(`${BASE}/api/manage/splash-file`, { method: 'POST', headers: { cookie: c, origin: BASE }, body: new Uint8Array(b) });
    expect((await send(gif, '')).status).toBe(401);
    expect((await send(Buffer.from('hello'))).status).toBe(400);
    expect((await send(Buffer.concat([gif, Buffer.alloc(2 * 1024 * 1024)]))).status).toBe(400);
    // 视频顺便转动图；转不出来（这里传的不是真视频）照样收下，带上原因
    const mp4 = (await (await send(Buffer.concat([Buffer.from('\0\0\0\x20ftypisom'), Buffer.alloc(50, 1)]))).json()) as { file: string; anim: unknown; animError?: string };
    expect(mp4).toMatchObject({ file: expect.stringMatching(/\.mp4$/), anim: null, animError: expect.any(String) });
    const { file } = (await (await send(gif)).json()) as { file: string };
    const site = (await api(BASE, 'GET', '/api/manage/site', { cookie })).body.config as SiteConfig;
    const splash = { items: [{ id: 's-1', name: '元旦', app: true, web: false, file, seconds: 2, skippable: false, fit: 'contain', color: '#5C3A1E', startAt: null, endAt: null }] };
    const saved = await api(BASE, 'PUT', '/api/manage/site', { cookie, body: { config: { ...site, splash } } });
    expect(saved.status).toBe(200);
    expect((await api(BASE, 'GET', '/api/home/splash')).body).toEqual({ items: [{ file, seconds: 2, skippable: false, fit: 'contain', color: '#5C3A1E', startAt: null, endAt: null }], backExit: true });
    // App 的资源清单：开屏列表一样，开屏文件带完整校验值排在最前（引擎和语音模型在网页打包后才有，见 assets.test.ts）
    const manifest = (await api(BASE, 'GET', '/api/assets')).body as AppAssets;
    expect(manifest.splash).toEqual((await api(BASE, 'GET', '/api/home/splash')).body);
    expect(manifest.files[0]).toEqual({ path: `/api/home/splash/${file}`, sha256: createHash('sha256').update(gif).digest('hex'), size: gif.length });
    expect(manifest.files.slice(1).every((x) => x.path.startsWith(ENGINE_DIR) || x.path.startsWith(SPEECH_DIR))).toBe(true);
    const got = await fetch(`${BASE}/api/home/splash/${file}`);
    expect(got.headers.get('content-type')).toBe('image/gif');
    expect(Buffer.from(await got.arrayBuffer()).equals(gif)).toBe(true);
    // 按段取（iPhone 放视频要这样）
    const part = await fetch(`${BASE}/api/home/splash/${file}`, { headers: { range: 'bytes=2-5' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 2-5/${gif.length}`);
    expect(Buffer.from(await part.arrayBuffer()).equals(gif.subarray(2, 6))).toBe(true);
    const tail = await fetch(`${BASE}/api/home/splash/${file}`, { headers: { range: 'bytes=-4' } });
    expect(Buffer.from(await tail.arrayBuffer()).equals(gif.subarray(-4))).toBe(true);
    expect((await fetch(`${BASE}/api/home/splash/${file}`, { headers: { range: `bytes=${gif.length}-` } })).status).toBe(416);
    expect((await fetch(`${BASE}/api/home/splash/0000000000000000.gif`)).status).toBe(404);
  });
});

describe('开局库', () => {
  it('改要登录', async () => {
    expect((await api(BASE, 'PUT', '/api/manage/opening-book', { body: {} })).status).toBe(401);
  });

  it.skipIf(!HAS_BOOK)('不登录能读，带 etag 没变就 304', async () => {
    const res = await fetch(`${BASE}/api/opening-book`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as OpeningBookFile).openings).toHaveLength(26);
    expect((await fetch(`${BASE}/api/opening-book`, { headers: { 'if-none-match': res.headers.get('etag')! } })).status).toBe(304);
  });

  it.skipIf(!HAS_BOOK)('整份换、改一个打点，马上生效；坏文件不收', async () => {
    const cookie = await login();
    const file = (await api(BASE, 'GET', '/api/opening-book')).body as OpeningBookFile;
    expect((await api(BASE, 'PUT', '/api/manage/opening-book', { body: { ...file, openings: file.openings.slice(1) }, cookie })).body.error).toContain('缺开局：d1');
    const up = await api(BASE, 'PUT', '/api/manage/opening-book', { body: { ...file, source: '测试版' }, cookie });
    expect([up.status, up.body.file.source]).toEqual([200, '测试版']);
    const o = file.openings[0]!, v = o.vars[0]!, [x, y] = v.pts[0]!;
    const point = (grade: string | null) => api(BASE, 'POST', '/api/manage/opening-book/point', { body: { code: o.code, name: v.name, x, y, rank: 1, grade }, cookie });
    expect((await point('没有这种')).status).toBe(400);
    expect((await point('黑小优')).status).toBe(200);
    const now = (await api(BASE, 'GET', '/api/opening-book')).body as OpeningBookFile;
    expect(now.grades![now.openings[0]!.vars[0]!.pts.find((p) => p[0] === x && p[1] === y)![5]!]).toBe('黑小优');
  });

  it('结论类型和第 4 手的显示名能存住，重复的原词不收', async () => {
    const cookie = await login();
    const c = clone(await getSite());
    c.openingGrades.push({ key: '黑稍优', name: '黑稍好', color: '#123456', side: 'balance' });
    c.openingLabels[0]!.variantNames = { 寒预: '寒预改名' };
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: c, cookie })).status).toBe(200);
    const s = await getSite();
    expect(s.openingGrades.at(-1)!.name).toBe('黑稍好');
    expect(s.openingLabels[0]!.variantNames).toEqual({ 寒预: '寒预改名' });
    c.openingGrades.push({ ...c.openingGrades[0]! });
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: c, cookie })).status).toBe(400);
    expect((await api(BASE, 'PUT', '/api/manage/site', { body: DEFAULT_SITE_CONFIG, cookie })).status).toBe(200);
  });
});
