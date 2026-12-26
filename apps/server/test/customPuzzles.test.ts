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

const QUIZ = { rule: 'renju', side: 'black', kind: 'vct', code: 'b:h8i9;w:j8', title: '', note: '考点\n四三' };
/** 黑 K8 成活四就赢 */
const VCF = { kind: 'vcf', code: 'b:h8i8j8;w:a1', proof: [{ x: 10, y: 7 }] };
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
    const two = await publish(a, { side: 'white', rule: 'freestyle', kind: 'vct' });
    await call(user('乙'), `/api/puzzles/${one}/like`, {});
    const ids = async (q: string) => (await call(null, `/api/puzzles?${q}`)).body.puzzles.map((x: { id: string }) => x.id);
    expect(await ids('sort=hot')).toEqual([one, two]);
    expect(await ids('side=white')).toEqual([two]);
    expect(await ids('rule=renju')).toEqual([one]);
    expect(await ids('side=white&rule=renju')).toEqual([]);
  });

  it('旋转、镜像后一样的局面不能重复发布，出题人删了以后可以；别人删不了', async () => {
    const a = user('甲');
    const b = user('乙');
    const id = await publish(a);
    const dup = await call(b, '/api/puzzles', { ...QUIZ, code: 'b:h8i7;w:h6' });
    expect(dup.status).toBe(409);
    expect(dup.body.sameId).toBe(id);
    expect((await call(b, '/api/puzzles', { ...QUIZ, rule: 'freestyle', kind: 'vct' })).status).toBe(200);
    expect((await call(b, '/api/puzzles', { ...QUIZ, ...VCF, rule: 'freestyle' })).status).toBe(400);
    expect((await call(b, `/api/puzzles/${id}/delete`, {})).status).toBe(403);
    expect((await call(a, `/api/puzzles/${id}/delete`, {})).status).toBe(200);
    expect((await call(a, `/api/puzzles/${id}`)).status).toBe(404);
    expect((await call(b, '/api/puzzles', { ...QUIZ, code: 'b:h8i7;w:h6' })).status).toBe(200);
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

  it('VCT 作答、批改、看结果：红点跟着变，权限只给该看的人', async () => {
    const a = user('出题人');
    const b = user('做题人');
    const c = user('路人');
    const id = await publish(a, { kind: 'vct' });
    const tree = [{ at: 'g7', kids: [{ at: 'f6', kids: [{ at: 'e5' }] }, { at: 'j10' }] }];
    expect((await call(a, `/api/puzzles/${id}/answers`, { tree })).status).toBe(400);
    expect((await call(b, `/api/puzzles/${id}/answers`, { tree: [{ at: 'h8' }] })).status).toBe(400);
    expect((await call(b, `/api/puzzles/${id}/answers`, { tree: [] })).status).toBe(400);
    // 同一个局面下不能有两个一样的点
    expect((await call(b, `/api/puzzles/${id}/answers`, { tree: [{ at: 'g7' }, { at: 'g7' }] })).status).toBe(400);
    const sent = await call(b, `/api/puzzles/${id}/answers`, { tree });
    expect(sent.status).toBe(200);
    expect((await call(b, `/api/puzzles/${id}/answers`, { tree })).status).toBe(409);
    expect((await call(a, '/api/me/puzzle-badges')).body).toEqual({ toReview: 1, newResults: 0 });

    expect((await call(b, `/api/puzzles/${id}/answers`)).status).toBe(403);
    expect((await call(c, `/api/puzzles/${id}`)).body.answers).toEqual([]);
    const got = (await call(a, `/api/puzzles/${id}/answers`)).body;
    expect(got.counts).toEqual({ pending: 1, ok: 0, partial: 0, mixed: 0, wrong: 0 });
    expect(got.answers[0]).toMatchObject({ nickname: '做题人', mine: false, opened: false });
    expect(JSON.parse(got.answers[0].moves)).toEqual(tree);

    // 出题人点开之前做题人能改；点开之后不能
    const one = `/api/puzzles/answers/${sent.body.id}`;
    const tree2 = [{ at: 'g7', kids: [{ at: 'f6', kids: [{ at: 'e5' }] }] }];
    expect((await call(c, `${one}/edit`, { tree: tree2 })).status).toBe(404);
    expect((await call(b, `${one}/edit`, { tree: tree2 })).status).toBe(200);
    expect((await call(b, one)).body.answer).toMatchObject({ mine: true, opened: false });
    expect((await call(a, one)).body).toMatchObject({ puzzle: { id, mine: true }, answer: { mine: false, opened: true } });
    expect((await call(b, `${one}/edit`, { tree })).body.error).toContain('已经看过');
    expect((await call(c, one)).status).toBe(404);

    const review = `${one}/review`;
    expect((await call(b, review, { tree: tree2 })).status).toBe(403);
    // 不能删掉答案里的手
    expect((await call(a, review, { tree: [{ at: 'g7' }] })).status).toBe(400);
    // 补的分支下面只能是补的
    expect((await call(a, review, { tree: [{ at: 'g7', kids: [{ at: 'f6', kids: [{ at: 'e5' }] }, { at: 'j10', mark: 'add', kids: [{ at: 'k11' }] }] }] })).status).toBe(400);
    const marked = [{ at: 'g7', mark: 'ok', kids: [{ at: 'f6', kids: [{ at: 'e5' }] }, { at: 'j10', mark: 'add', kids: [{ at: 'k11', mark: 'add' }] }] }];
    expect((await call(a, review, { tree: marked })).status).toBe(200);
    expect((await call(a, review, { tree: marked })).status).toBe(409);

    expect((await call(a, '/api/me/puzzle-badges')).body).toEqual({ toReview: 0, newResults: 0 });
    expect((await call(b, '/api/me/puzzle-badges')).body).toEqual({ toReview: 0, newResults: 1 });
    const mine = (await call(b, '/api/me/puzzle-answers')).body.answers;
    expect(mine[0]).toMatchObject({ verdict: 'partial', seen: false, puzzle: { id, title: '出题人出的题', kind: 'vct' } });
    expect(JSON.parse(mine[0].line)).toEqual(marked);
    expect((await call(c, `${one}/seen`, {})).status).toBe(404);
    expect((await call(b, `${one}/seen`, {})).body).toEqual({ toReview: 0, newResults: 0 });
  });

  it('VCT 批改结果按标记定：根上那手错是错，别处错是有分支错', async () => {
    const a = user('甲');
    const id = await publish(a, { kind: 'vct' });
    const tree = [{ at: 'g7', kids: [{ at: 'f6', kids: [{ at: 'e5' }] }] }];
    const verdictOf = async (marked: unknown) => {
      const s = await call(user('乙'), `/api/puzzles/${id}/answers`, { tree });
      await call(a, `/api/puzzles/answers/${s.body.id}/review`, { tree: marked });
      return (await call(a, `/api/puzzles/answers/${s.body.id}`)).body.answer.verdict;
    };
    expect(await verdictOf(tree)).toBe('ok');
    expect(await verdictOf([{ at: 'g7', kids: [{ at: 'f6', kids: [{ at: 'e5', mark: 'bad' }] }] }])).toBe('mixed');
    expect(await verdictOf([{ at: 'g7', mark: 'bad', kids: [{ at: 'f6', kids: [{ at: 'e5' }] }] }])).toBe('wrong');
  });

  it('VCF 题交上来当场判：每手要冲四、对方自动挡，赢了算对；不算待批改', async () => {
    const a = user('甲');
    const b = user('乙');
    const id = await publish(a, VCF);
    const bad = await call(b, `/api/puzzles/${id}/answers`, { moves: 'a15' });
    expect((await call(b, `/api/puzzles/answers/${bad.body.id}`)).body.answer).toMatchObject({ verdict: 'wrong', seen: true, note: '第 1 手 A15：不是冲四' });
    const good = await call(b, `/api/puzzles/${id}/answers`, { moves: 'k8' });
    expect((await call(b, `/api/puzzles/answers/${good.body.id}`)).body.answer).toMatchObject({ verdict: 'ok' });
    expect((await call(a, '/api/me/puzzle-badges')).body).toEqual({ toReview: 0, newResults: 0 });
    expect((await call(b, '/api/me/puzzle-badges')).body).toEqual({ toReview: 0, newResults: 0 });
    expect((await call(b, `/api/puzzles/${id}/answers`, { moves: 'k8' })).status).toBe(409);
  });

  it('VCF 题要带一条走得通的杀法才能发布；VCT 不用', async () => {
    const a = user('甲');
    const send = async (extra: object) => (await call(a, '/api/puzzles', { ...QUIZ, ...VCF, ...extra })).body;
    for (const proof of [undefined, [], 'k8', [null], [{ x: 10.5, y: 7 }], [{ x: 99, y: 7 }], [{ x: 0, y: 0 }]]) expect((await send({ proof })).error).toContain('没有 VCF');
    expect((await send({ code: 'b:h8i8;w:a1' })).error).toContain('没有 VCF');
    expect((await send({ side: 'white' })).error).toContain('没有 VCF');
    expect((await send({ kind: 'vct', proof: undefined })).id).toBeTruthy();
    expect((await send({})).error).toContain('已经有这个局面');
  });

  it('判错可以再交，到次数上限为止；答对就不用再交', async () => {
    const a = user('甲');
    const b = user('乙');
    const id = await publish(a, VCF);
    for (let i = 0; i < 3; i++) expect((await call(b, `/api/puzzles/${id}/answers`, { moves: 'g7' })).status).toBe(200);
    expect((await call(b, `/api/puzzles/${id}/answers`, { moves: 'g7' })).body.error).toContain('最多交 3 次');
  });

  it('定期清理下架后不能作答和点赞，已有答案还能看、还能批改', async () => {
    const a = user('甲');
    const b = user('乙');
    const id = await publish(a, { kind: 'vct' });
    const tree = [{ at: 'g7' }];
    const s = await call(b, `/api/puzzles/${id}/answers`, { tree });
    limits.cleanupEveryDays = 1;
    limits.cleanupOlderThanDays = 1;
    expect(service.cleanup(Date.now() + 2 * 86_400_000)).toBe(1);
    expect((await call(null, '/api/puzzles')).body.puzzles).toEqual([]);
    expect((await call(user('丙'), `/api/puzzles/${id}/answers`, { tree })).status).toBe(410);
    expect((await call(user('丁'), `/api/puzzles/${id}/like`, {})).status).toBe(410);
    expect((await call(a, `/api/puzzles/answers/${s.body.id}/review`, { tree })).status).toBe(200);
    expect((await call(b, `/api/puzzles/${id}`)).body.answers[0].verdict).toBe('ok');
  });

  it('趣味题：带棋盘大小发布，广场能单独筛，同样的不能重复发，不收答案', async () => {
    const a = user('甲');
    const b = user('乙');
    const plain = await publish(a, VCF);
    const vct = await publish(a, { kind: 'vct', code: 'b:h8i9;w:j9' });
    const proof = [{ x: 10, y: 5 }];
    const id = await publish(a, { kind: 'vcf', code: '24x13;b:h8i8j8x13;w:a1', proof });
    const fun = (await call(null, '/api/puzzles?kind=vcf&style=fun')).body.puzzles;
    expect(fun).toHaveLength(1);
    expect(fun[0]).toMatchObject({ id, board: '24x13', black: 'x13h8i8j8', white: 'a1' });
    const ids = async (query: string) => ((await call(null, `/api/puzzles${query}`)).body.puzzles as { id: string }[]).map((p) => p.id).sort();
    expect(await ids('')).toEqual([plain, vct, id].sort());
    expect(await ids('?kind=vcf')).toEqual([plain, id].sort());
    expect(await ids('?kind=vcf&style=plain')).toEqual([plain]);
    expect(await ids('?kind=vct')).toEqual([vct]);
    expect((await call(b, '/api/puzzles', { ...QUIZ, kind: 'vcf', code: '24x13;b:x13h8i8j8;w:a1', proof })).body.sameId).toBe(id);
    expect((await call(b, '/api/puzzles', { ...QUIZ, kind: 'vcf', code: '25x13;b:x13h8i8j8;w:a1', proof })).status).toBe(200);
    expect((await call(b, '/api/puzzles', { ...QUIZ, kind: 'vcf', code: '26x13;b:x13h8;w:a1', proof })).body.error).toContain('没有 VCF');
    expect((await call(b, `/api/puzzles/${id}/answers`, { moves: 'c1' })).status).toBe(400);
  });

  it('老数据库没有棋盘大小、题型这几列：补上，原来的题还是 15 路、算 VCF', () => {
    const db = new DatabaseSync(':memory:');
    new PuzzleStore(db);
    db.exec('ALTER TABLE custom_puzzles DROP COLUMN board; ALTER TABLE custom_puzzles DROP COLUMN kind; ALTER TABLE puzzle_answers DROP COLUMN opened_at; CREATE TABLE accounts (id TEXT, nickname TEXT, avatar TEXT)');
    db.exec(`INSERT INTO custom_puzzles (id, author_id, rule, side, black, white, pos_key, status, created_at, published_at) VALUES ('10000000', 'a', 'renju', 'black', 'h8', 'i9', 'k', 'open', 1, 1)`);
    expect(new PuzzleStore(db).get('10000000')).toMatchObject({ board: '', kind: 'vcf', black: 'h8' });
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

  it('后台屏蔽：路人看不到；取消屏蔽回到广场上；出题人照样能删', async () => {
    const a = user('甲');
    const id = await publish(a);
    expect(service.adminHide(id, true)).toBe(true);
    expect((await call(null, `/api/puzzles/${id}`)).status).toBe(404);
    service.adminHide(id, false);
    expect((await call(null, `/api/puzzles/${id}`)).body.puzzle.status).toBe('open');
    service.adminHide(id, true);
    expect((await call(a, `/api/puzzles/${id}/delete`, {})).status).toBe(200);
    expect(service.adminHide(id, false)).toBe(false);
    expect(service.adminHide('nope', true)).toBe(false);
  });

  it('后台删一道题、全部删：题和答案一起没了', async () => {
    const a = user('甲');
    const b = user('乙');
    const one = await publish(a, { kind: 'vct' });
    const two = await publish(a, { code: 'b:h8i9;w:j9' });
    await call(b, `/api/puzzles/${one}/answers`, { tree: [{ at: 'g7' }] });
    expect(service.adminRemove(two)).toBe(true);
    expect(service.adminRemove(two)).toBe(false);
    expect((await call(null, `/api/puzzles/${two}`)).status).toBe(404);
    expect(service.adminRemoveAll()).toBe(1);
    expect((await call(null, '/api/puzzles')).body.puzzles).toEqual([]);
    expect((await call(b, `/api/puzzles/${one}`)).status).toBe(404);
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
  });
});
