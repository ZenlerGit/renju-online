import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_CONFIG } from '@renju/core';
import { AccountService } from '../src/account/routes.ts';
import { CustomPuzzleService } from '../src/customPuzzles.ts';
import { Store } from '../src/db.ts';
import { PuzzleStore } from '../src/puzzleStore.ts';
import * as site from '../src/site.ts';

/** 自己出题：起一个只有这组接口的小服务，用真的账号和内存数据库 */

let http: Server;
let base = '';
let store: Store;
let service: CustomPuzzleService;
let limits = { ...DEFAULT_SITE_CONFIG.customPuzzle };

const body = async (req: IncomingMessage) => {
  let s = '';
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
};

type User = Record<string, string>;
let account: AccountService;
const user = (nickname: string): User => {
  const r = account.provider.register();
  account.provider.updateProfile(r.userId, nickname);
  return { 'x-user-id': r.userId, 'x-device-key': r.key };
};

async function call(who: User | null, path: string, data?: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(base + path, { method: data === undefined ? 'GET' : 'POST', headers: { ...who }, body: data === undefined ? undefined : JSON.stringify(data) });
  return { status: r.status, body: await r.json() };
}

const QUIZ = { rule: 'renju', side: 'black', code: 'b:h8i9;w:j8', title: '', note: '考点\n四三' };
const publish = async (who: User, extra: object = {}) => (await call(who, '/api/puzzles', { ...QUIZ, ...extra })).body.id as string;

beforeEach(async () => {
  limits = { ...DEFAULT_SITE_CONFIG.customPuzzle };
  vi.spyOn(site, 'currentSite').mockImplementation(() => ({ ...DEFAULT_SITE_CONFIG, customPuzzle: limits }));
  store = new Store(':memory:');
  account = new AccountService(store);
  service = new CustomPuzzleService(store, account);
  http = createServer((req, res) => {
    const json = (r: typeof res, status: number, b: unknown) => void r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    void service.handle(req, res, new URL(req.url!, 'http://x'), '1.1.1.1', json, () => body(req)).then((ok) => ok || json(res, 404, {}));
  });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((ok) => http.close(ok));
  store.close();
  vi.restoreAllMocks();
});

describe('自己出题', () => {
  it('发布后在广场能看到；标题不填用名字；没账号只能看不能写', async () => {
    const a = user('雨月');
    expect((await call(null, '/api/puzzles', QUIZ)).status).toBe(401);
    const id = await publish(a);
    expect(id).toMatch(/^\d{8}$/);
    const list = (await call(null, '/api/puzzles')).body.puzzles;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, title: '雨月出的题', note: '考点 四三', mine: false, black: 'h8i9', white: 'j8' });
    expect(JSON.stringify(list)).not.toContain(a['x-user-id']);
  });

  it('筛选和排序', async () => {
    const a = user('甲');
    const one = await publish(a);
    const two = await publish(a, { side: 'white', rule: 'freestyle' });
    await call(user('乙'), `/api/puzzles/${one}/like`, {});
    const ids = async (q: string) => (await call(null, `/api/puzzles?${q}`)).body.puzzles.map((x: { id: string }) => x.id);
    expect(await ids('sort=hot')).toEqual([one, two]);
    expect(await ids('side=white')).toEqual([two]);
    expect(await ids('rule=renju')).toEqual([one]);
    expect(await ids('side=white&rule=renju')).toEqual([]);
  });

  it('旋转、镜像后一样的局面不能重复发布，下架后可以，重新发布时再查一次', async () => {
    const a = user('甲');
    const b = user('乙');
    const id = await publish(a);
    const dup = await call(b, '/api/puzzles', { ...QUIZ, code: 'b:h8i7;w:h6' });
    expect(dup.status).toBe(409);
    expect(dup.body.sameId).toBe(id);
    expect((await call(b, '/api/puzzles', { ...QUIZ, rule: 'freestyle' })).status).toBe(200);
    expect((await call(b, `/api/puzzles/${id}/status`, { open: false })).status).toBe(403);
    expect((await call(a, `/api/puzzles/${id}/status`, { open: false })).status).toBe(200);
    expect((await call(b, '/api/puzzles', { ...QUIZ, code: 'b:h8i7;w:h6' })).status).toBe(200);
    expect((await call(a, `/api/puzzles/${id}/status`, { open: true })).status).toBe(409);
  });

  it('局面不对、已有连五、标题太长、当天出满都拒绝', async () => {
    const a = user('甲');
    expect((await call(a, '/api/puzzles', { ...QUIZ, code: 'b:h8h8;w:' })).status).toBe(400);
    expect((await call(a, '/api/puzzles', { ...QUIZ, code: 'b:a1b1c1d1e1;w:h8' })).body.error).toContain('连五');
    expect((await call(a, '/api/puzzles', { ...QUIZ, title: '字'.repeat(21) })).status).toBe(400);
    limits.perDay = 1;
    await publish(a);
    expect((await call(a, '/api/puzzles', { ...QUIZ, side: 'white' })).status).toBe(429);
  });

  it('作答、批改、看结果：红点跟着变，权限只给该看的人', async () => {
    const a = user('出题人');
    const b = user('做题人');
    const c = user('路人');
    const id = await publish(a);
    expect((await call(a, `/api/puzzles/${id}/answers`, { moves: 'g7' })).status).toBe(400);
    expect((await call(b, `/api/puzzles/${id}/answers`, { moves: 'h8' })).status).toBe(400);
    expect((await call(b, `/api/puzzles/${id}/answers`, { moves: '' })).status).toBe(400);
    const sent = await call(b, `/api/puzzles/${id}/answers`, { moves: 'g7f6' });
    expect(sent.status).toBe(200);
    expect((await call(b, `/api/puzzles/${id}/answers`, { moves: 'g7' })).status).toBe(409);
    expect((await call(a, '/api/me/puzzle-badges')).body).toEqual({ toReview: 1, newResults: 0 });

    expect((await call(b, `/api/puzzles/${id}/answers`)).status).toBe(403);
    expect((await call(c, `/api/puzzles/${id}`)).body.answers).toEqual([]);
    const got = (await call(a, `/api/puzzles/${id}/answers`)).body;
    expect(got.counts).toEqual({ pending: 1, ok: 0, wrong: 0 });
    expect(got.answers[0]).toMatchObject({ nickname: '做题人', moves: 'g7f6', mine: false });

    const one = `/api/puzzles/answers/${sent.body.id}`;
    expect((await call(a, one)).body).toMatchObject({ puzzle: { id, mine: true }, answer: { moves: 'g7f6', mine: false } });
    expect((await call(b, one)).body.answer.mine).toBe(true);
    expect((await call(c, one)).status).toBe(404);

    const review = `/api/puzzles/answers/${sent.body.id}/review`;
    expect((await call(b, review, { verdict: 'ok', line: '' })).status).toBe(403);
    expect((await call(a, review, { verdict: '?', line: '' })).status).toBe(400);
    expect((await call(a, review, { verdict: 'wrong', line: 'h8' })).status).toBe(400);
    expect((await call(a, review, { verdict: 'wrong', line: 'g7f6e5' })).status).toBe(200);
    expect((await call(a, review, { verdict: 'ok', line: '' })).status).toBe(409);

    expect((await call(a, '/api/me/puzzle-badges')).body).toEqual({ toReview: 0, newResults: 0 });
    expect((await call(b, '/api/me/puzzle-badges')).body).toEqual({ toReview: 0, newResults: 1 });
    const mine = (await call(b, '/api/me/puzzle-answers')).body.answers;
    expect(mine[0]).toMatchObject({ verdict: 'wrong', line: 'g7f6e5', seen: false, puzzle: { id, title: '出题人出的题' } });
    expect((await call(c, `/api/puzzles/answers/${sent.body.id}/seen`, {})).status).toBe(404);
    expect((await call(b, `/api/puzzles/answers/${sent.body.id}/seen`, {})).body).toEqual({ toReview: 0, newResults: 0 });
  });

  it('判错可以再交，到次数上限为止；答对就不用再交', async () => {
    const a = user('甲');
    const b = user('乙');
    const id = await publish(a);
    for (let i = 0; i < 3; i++) {
      const s = await call(b, `/api/puzzles/${id}/answers`, { moves: 'g7' });
      expect(s.status).toBe(200);
      await call(a, `/api/puzzles/answers/${s.body.id}/review`, { verdict: 'wrong', line: '' });
    }
    expect((await call(b, `/api/puzzles/${id}/answers`, { moves: 'g7' })).body.error).toContain('最多交 3 次');
    const c = user('丙');
    const s = await call(c, `/api/puzzles/${id}/answers`, { moves: 'g7' });
    await call(a, `/api/puzzles/answers/${s.body.id}/review`, { verdict: 'ok', line: '' });
    expect((await call(c, `/api/puzzles/${id}/answers`, { moves: 'g7' })).status).toBe(409);
  });

  it('下架后不能作答和点赞，已有答案还能看、还能批改', async () => {
    const a = user('甲');
    const b = user('乙');
    const id = await publish(a);
    const s = await call(b, `/api/puzzles/${id}/answers`, { moves: 'g7' });
    await call(a, `/api/puzzles/${id}/status`, { open: false });
    expect((await call(null, '/api/puzzles')).body.puzzles).toEqual([]);
    expect((await call(user('丙'), `/api/puzzles/${id}/answers`, { moves: 'g7' })).status).toBe(410);
    expect((await call(user('丁'), `/api/puzzles/${id}/like`, {})).status).toBe(410);
    expect((await call(a, `/api/puzzles/answers/${s.body.id}/review`, { verdict: 'ok', line: '' })).status).toBe(200);
    expect((await call(b, `/api/puzzles/${id}`)).body.answers[0].verdict).toBe('ok');
  });

  it('趣味题：带棋盘大小发布，广场能单独筛，同样的不能重复发，不收答案', async () => {
    const a = user('甲');
    const b = user('乙');
    await publish(a);
    const code = '24x13;b:a1x13;w:b1';
    const id = await publish(a, { code });
    const fun = (await call(null, '/api/puzzles?fun=1')).body.puzzles;
    expect(fun).toHaveLength(1);
    expect(fun[0]).toMatchObject({ id, board: '24x13', black: 'x13a1', white: 'b1' });
    expect((await call(null, '/api/puzzles')).body.puzzles.map((p: { board: string }) => p.board).sort()).toEqual(['', '24x13']);
    expect((await call(b, '/api/puzzles', { ...QUIZ, code: '24x13;b:x13a1;w:b1' })).body.sameId).toBe(id);
    expect((await call(b, '/api/puzzles', { ...QUIZ, code: '25x13;b:x13a1;w:b1' })).status).toBe(200);
    expect((await call(b, `/api/puzzles/${id}/answers`, { moves: 'c1' })).status).toBe(400);
  });

  it('老数据库没有棋盘大小这一列：补上，原来的题还是 15 路', () => {
    const db = new DatabaseSync(':memory:');
    new PuzzleStore(db);
    db.exec('ALTER TABLE custom_puzzles DROP COLUMN board; CREATE TABLE accounts (id TEXT, nickname TEXT, avatar TEXT)');
    db.exec(`INSERT INTO custom_puzzles (id, author_id, rule, side, black, white, pos_key, status, created_at, published_at) VALUES ('10000000', 'a', 'renju', 'black', 'h8', 'i9', 'k', 'open', 1, 1)`);
    expect(new PuzzleStore(db).get('10000000')).toMatchObject({ board: '', black: 'h8' });
    db.close();
  });

  it('点赞同一人只算一次，不能给自己点', async () => {
    const a = user('甲');
    const b = user('乙');
    const id = await publish(a);
    expect((await call(a, `/api/puzzles/${id}/like`, {})).status).toBe(400);
    expect((await call(b, `/api/puzzles/${id}/like`, {})).body.likes).toBe(1);
    expect((await call(b, `/api/puzzles/${id}/like`, {})).body.likes).toBe(1);
  });

  it('写操作太频繁会被拦', async () => {
    const a = user('甲');
    const got = [];
    for (let i = 0; i < 61; i++) got.push((await call(a, '/api/puzzles', { rule: '?' })).status);
    expect(got[59]).toBe(400);
    expect(got[60]).toBe(429);
  });

  it('后台屏蔽：路人看不到，出题人不能重新发布；取消屏蔽回到下架', async () => {
    const a = user('甲');
    const id = await publish(a);
    expect(service.adminHide(id, true)).toBe(true);
    expect((await call(null, `/api/puzzles/${id}`)).status).toBe(404);
    expect((await call(a, `/api/puzzles/${id}/status`, { open: true })).status).toBe(403);
    service.adminHide(id, false);
    expect((await call(a, `/api/puzzles/${id}`)).body.puzzle.status).toBe('off');
    expect((await call(a, `/api/puzzles/${id}/status`, { open: true })).status).toBe(200);
    expect(service.adminHide('nope', true)).toBe(false);
  });

  it('定期清理默认不做；设了以后按间隔只下架旧题，不删', async () => {
    const DAY = 86_400_000;
    const a = user('甲');
    const id = await publish(a);
    const now = Date.now();
    expect(service.cleanup(now + 100 * DAY)).toBe(0);
    limits.cleanupEveryDays = 7;
    limits.cleanupOlderThanDays = 30;
    expect(service.cleanup(now + 10 * DAY)).toBe(0);
    expect(service.cleanup(now + 16 * DAY)).toBe(0); // 离上次不到 7 天
    expect(service.cleanup(now + 40 * DAY)).toBe(1);
    expect((await call(a, `/api/puzzles/${id}`)).body.puzzle.status).toBe('off');
    expect((await call(a, `/api/puzzles/${id}/status`, { open: true })).status).toBe(200);
  });
});
