import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { createAdaptorServer } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cutBook, KIFU_ROOT, KifuTree, movesFromString, movesToString, packBook, saysOf, unpackBook, voiceKey, type LearnAdmin, type LearnIndex, type LessonFile, type OpeningFile, type ShelfOpening, type ShelfStates } from '@renju/core';
import { Store } from '../src/db.ts';
import { learnPerm } from '../src/perms.ts';
import type { Analyze } from '../src/learn/selfCheck.ts';
import { onError, router } from '../src/http.ts';
import { LearnService } from '../src/learn/service.ts';
import { setOpeningBookFile } from '../src/openingBook.ts';

// 开局库不在仓库里：读仓库外的内容目录（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content），没有就跳过要用它的测试
const BOOK = join(process.env.RENJU_CONTENT ?? resolve(import.meta.dirname, '../../../../renju-content'), 'opening-book/sxg-v1.json');
const HAS_BOOK = existsSync(BOOK);

/** 学习模块：传 → 选目录 → 发布 → 玩家读到 → 退回 */

const pack = JSON.parse(readFileSync(new URL('../../../docs/学习包样例/花月第一课.json', import.meta.url), 'utf8')) as { items: { id: string; title?: string }[] };
const WEBM = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(40)]);

/** 假引擎：测试里换 */
let engine: Analyze | null = null;
let http: Server;
let store: Store;
let base = '';
let dir = '';

beforeEach(async () => {
  engine = null;
  dir = mkdtempSync(join(tmpdir(), 'renju-learn-'));
  store = await Store.open(':memory:');
  if (HAS_BOOK) copyFileSync(BOOK, join(dir, 'opening-book.json'));
  setOpeningBookFile(join(dir, 'opening-book.json'));
  const learn = new LearnService(store, dir, (req) => (req.headers['x-user-id'] as string | undefined) ?? null, () => engine);
  const app = router();
  app.onError(onError);
  app.route('/', learn.routes());
  app.route('/', learn.manageRoutes());
  http = createAdaptorServer({ fetch: app.fetch }) as Server;
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((ok) => http.close(ok));
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const post = async (path: string, data: unknown = {}) => {
  const r = await fetch(`${base}/api/manage/learn${path}`, { method: 'POST', body: Buffer.isBuffer(data) ? new Uint8Array(data) : JSON.stringify(data) });
  return { status: r.status, body: (await r.json()) as any };
};
const get = async <T>(path: string) => (await fetch(base + path)).json() as Promise<T>;
const index = () => get<LearnIndex>('/learndata/index.json');

const FILE = '00000000000000aa';
const SEG = '00000000000000bb';
/** 目录里的花月：没传谱时按开局名称的朝向（h8 h9 i9） */
const huayue = async () => (await get<LearnAdmin>('/api/manage/learn')).shelf.find((o) => o.title === '花月')!;
/** 花月前两个四；第一个四挑两个打点，第二个四挑一个，每个打点下面再走一手 */
async function picks() {
  const o = await huayue();
  const [f1, f2] = o.fours as [ShelfOpening['fours'][number], ShelfOpening['fours'][number]];
  const head = [...o.stones];
  const line = (f: typeof f1, p: (typeof f1.points)[number], end: string) => movesToString([...head, f.at, p.at]) + end;
  return { o, f1, f2, p1: f1.points[0]!, p2: f1.points[1]!, p3: f2.points[0]!, lines: [line(f1, f1.points[0]!, 'a1'), line(f1, f1.points[1]!, 'a2'), line(f2, f2.points[0]!, 'a3')], four: (f: typeof f1) => movesToString([...head, f.at]) };
}
async function upload() {
  const { lines, f1, four } = await picks();
  const tree = new KifuTree();
  for (const l of lines) {
    let c = KIFU_ROOT;
    for (const p of movesFromString(l)) c = tree.moveAt(c, p) >= 0 ? tree.moveAt(c, p) : tree.addMove(c, p);
  }
  const cut = tree.find(movesFromString(four(f1)));
  expect(cutBook(tree).size).toBe(0);
  await post(`/file?name=book/${FILE}.bin`, gzipSync(packBook(tree, KIFU_ROOT, { cuts: new Set([cut]) }).bytes));
  await post(`/file?name=book/${SEG}.bin`, gzipSync(packBook(tree, cut).bytes));
  return post('/items', {
    items: [{ kind: 'opening', id: 'o-huayue', title: '花月', cover: 'h8h9i9', side: 'black', segs: [{ at: '', file: FILE, nodes: 10 }, { at: four(f1), file: SEG, nodes: 4 }], source: [{ from: 'own', name: '测试', use: 'ok' }] }],
  });
}
/** 选好目录状态，发布 */
async function shelve(states: ShelfStates) {
  expect((await post('/shelf', { states })).status).toBe(200);
  await post('/publish');
}
/** 玩家能看到的每条线；打点上带的结论写在后面 */
async function visible(): Promise<string[]> {
  const card = (await index()).openings[0];
  if (!card) return [];
  const o = await get<OpeningFile>(`/learndata/${card.file}`);
  const tree = new KifuTree();
  for (const at of Object.keys(o.segs).sort((a, b) => a.length - b.length)) {
    const node = tree.find(movesFromString(at));
    expect(node).toBeGreaterThanOrEqual(0);
    unpackBook(tree, node, new Uint8Array(await (await fetch(`${base}/learndata/${o.segs[at]}`)).arrayBuffer()));
  }
  const out: string[] = [];
  for (let i = 1; i < tree.size; i++) if (!tree.moveChildren(i).length) out.push(tree.moveKey(i) + (tree.isLocked(i) ? '锁' : ''));
  return out.sort();
}

// 要读写很多小文件，全量并行跑时比单独跑慢很多
describe('学习模块', { timeout: 20_000 }, () => {
  it('课和语音：传上去是草稿，发布后玩家才看到，能退回', async () => {
    expect(await index()).toEqual({ sections: [], openings: [], shelf: { file: '', count: 0 }, theory: '' });
    const say = [...saysOf(pack)][0]!;
    expect((await post(`/file?name=voice/${voiceKey(say)}.webm`, WEBM)).status).toBe(200);
    expect((await post('/items', pack)).body).toMatchObject({ saved: 3, errors: [] });
    const before = await get<LearnAdmin>('/api/manage/learn');
    expect(before.dirty).toBe(true);
    expect(before.items.find((i) => i.kind === 'lesson')).toMatchObject({ id: 'l-huayue-1', voiced: 1, changed: true });
    expect((await index()).sections).toEqual([]);

    expect((await post('/publish')).body.dirty).toBe(false);
    const card = (await index()).sections[0]!.lessons[0]!;
    const lesson = await get<LessonFile>(`/learndata/${card.file}`);
    expect(lesson.terms.map((t) => t.name)).toContain('活三');
    const v = lesson.voice[voiceKey(say)];
    expect((await fetch(`${base}/learndata/v/${voiceKey(say)}.webm?h=${v}`)).headers.get('content-type')).toBe('audio/webm');

    const { outline } = await get<LearnAdmin>('/api/manage/learn');
    await post('/outline', { ...outline, off: ['l-huayue-1'] });
    expect((await index()).sections).toHaveLength(1);
    const { releases } = (await post('/publish')).body as LearnAdmin;
    expect((await index()).sections).toEqual([]);
    await post('/rollback', { id: releases[1]!.id });
    expect((await index()).sections[0]!.lessons[0]!.file).toBe(card.file);
  });

  it('不合格的不收，出处不能公开的能存、不发布', async () => {
    expect((await post('/items', { items: [{ kind: 'lesson', id: 'l-x' }] })).body.errors[0]).toContain('第 1 条');
    expect((await post('/file?name=voice/../../x.webm', WEBM)).status).toBe(400);
    expect((await post(`/file?name=voice/${FILE}.webm`, Buffer.from('not a webm file'))).status).toBe(400);
    expect((await post(`/file?name=book/${FILE}.bin`, Buffer.from('not a book file'))).status).toBe(400);
    const items = structuredClone(pack.items) as any[];
    items[0].source = [{ from: 'book', name: '某本书', use: 'ask' }];
    expect((await post('/items', { items })).body.saved).toBe(3);
    const r = (await post('/publish')).body as LearnAdmin;
    expect(r.items.find((i) => i.kind === 'lesson')!.holds).toEqual(['「某本书」还不能公开']);
    expect((await index()).sections).toEqual([]);
  });

  it.skipIf(!HAS_BOOK)('棋谱学习目录：漱星阁的开局、四、打点都在，谱按前三手对上；默认不给看，选哪级给哪级，隐藏的不发', async () => {
    const before = await get<LearnAdmin>('/api/manage/learn');
    expect(before.shelf).toHaveLength(26);
    expect(before.shelf.every((o) => !o.id && o.state === 'hide')).toBe(true);
    expect((await upload()).body.saved).toBe(1);
    const { o, f1, f2, p1, p2, lines, four } = await picks();
    expect(o.id).toBe('o-huayue');
    expect(f1.move).toBe(four(f1));
    expect(p1).toMatchObject({ move: lines[0]!.slice(0, -2), more: true });
    expect(f1.points.filter((p) => p.move)).toHaveLength(2);
    await post('/publish');
    expect(await visible()).toEqual([]);
    expect((await index()).shelf.count).toBe(0);

    await shelve({ [o.key]: 'open' });
    expect(await visible()).toEqual([...lines].sort());
    const shown = await get<ShelfOpening[]>(`/learndata/${(await index()).shelf.file}`);
    expect(shown.map((x) => x.title)).toEqual(['花月']);
    await shelve({ [o.key]: 'open', [f1.key]: 'lock' });
    expect(await visible()).toEqual([`${four(f1)}锁`, lines[2]!].sort());
    await shelve({ [o.key]: 'soon' });
    expect(await visible()).toEqual(lines.map((l) => l.slice(0, -2)).sort());
    await shelve({ [f1.key]: 'open', [p2.key]: 'hide' });
    expect(await visible()).toEqual([lines[0]]);
    const one = await get<ShelfOpening[]>(`/learndata/${(await index()).shelf.file}`);
    expect(one[0]!.fours.map((f) => f.name)).toEqual([f1.name]);
    expect(one[0]!.fours[0]!.points.some((p) => p.key === p2.key)).toBe(false);
    expect(f2.points.length).toBeGreaterThan(0);
  });

  it.skipIf(!HAS_BOOK)('骨架文件：加四、换打点，坏的写出来；换回漱星阁的', async () => {
    const data = { format: 'renju-skeleton', openings: [{ name: '花月', fours: [{ name: '花缅', moves: 'H8H9G9G8', points: [{ at: 'F7', rank: 1, verdict: 'win' }] }, { moves: 'H8H9G9G7', points: [] }, { moves: 'H8' }] }] };
    const r = await post('/skeleton', { data });
    expect(r.body).toMatchObject({ saved: 2, warns: ['花月：2 个四'] });
    expect(r.body.errors).toHaveLength(1);
    let a = await get<LearnAdmin>('/api/manage/learn');
    const hy = a.shelf.find((o) => o.title === '花月')!;
    expect(a.skeleton).toEqual([hy.key]);
    expect(hy.fours).toHaveLength(3);
    expect(hy.fours.find((f) => f.name === '花缅')!.points).toHaveLength(1);
    await post('/skeleton-reset', { code: hy.key });
    a = await get<LearnAdmin>('/api/manage/learn');
    expect(a.skeleton).toEqual([]);
    expect(a.shelf.find((o) => o.title === '花月')!.fours).toHaveLength(2);
  });

  it.skipIf(!HAS_BOOK)('锁哪个解哪个：解了四只开这个四，解了打点只开这个打点，别人看不到，收回就看不到', async () => {
    await upload();
    const { o, f1, p3, lines } = await picks();
    await shelve({ [o.key]: 'open', [f1.key]: 'lock', [p3.key]: 'lock' });
    const card = (await index()).openings[0]!;
    expect(Object.keys(card.locks!).sort()).toEqual([f1.key, p3.key].sort());
    expect((await index()).plan).toBeUndefined();
    const ask = (user?: string, file = `${card.id}.json`) => fetch(`${base}/learndata/lock/${file}`, { headers: user ? { 'x-user-id': user } : {} });
    const mine = async (user: string) => ((await (await fetch(`${base}/learndata/mine.json`, { headers: { 'x-user-id': user } })).json()) as { keys: string[] }).keys;
    /** 这个人能看到的每条线，锁着的后面写「锁」 */
    const seen = async (user: string) => {
      const all = (await (await ask(user)).json()) as OpeningFile;
      const tree = new KifuTree();
      for (const at of Object.keys(all.segs).sort((x, y) => x.length - y.length)) {
        expect((await ask('user-zzz', all.segs[at])).status).toBe(403);
        unpackBook(tree, tree.find(movesFromString(at)), new Uint8Array(await (await ask(user, all.segs[at])).arrayBuffer()));
      }
      return lines.map((l) => {
        const n = tree.find(movesFromString(l));
        return n > 0 && !tree.isLocked(n) ? '开' : '锁';
      });
    };
    expect((await ask()).status).toBe(403);
    store.perms.give('user-aaa', learnPerm(f1.key), 'feedback', '1');
    store.perms.give('user-bbb', learnPerm(p3.key), 'feedback', '2');
    expect((await ask('user-zzz')).status).toBe(403);
    expect(await mine('user-aaa')).toEqual([f1.key]);
    expect(await seen('user-aaa')).toEqual(['开', '开', '锁']);
    expect(await seen('user-bbb')).toEqual(['锁', '锁', '开']);
    store.perms.give('user-bbb', learnPerm(f1.key), 'feedback', '3');
    expect(await seen('user-bbb')).toEqual(['开', '开', '开']);
    store.perms.revoke('feedback', '1');
    expect((await ask('user-aaa')).status).toBe(403);
    expect(await mine('user-aaa')).toEqual([]);
  });

  it('点锁提的意见记着要解哪一把锁，后台列表里看得到', () => {
    store.addFeedback({ userId: 'user-aaa', nickname: '甲', text: '好', at: 1, unlock: 'd4/花欲' });
    store.addFeedback({ userId: 'user-bbb', nickname: '乙', text: '一般', at: 2 });
    expect(store.feedbackUser(1)).toEqual({ user: 'user-aaa', unlock: 'd4/花欲' });
    expect(store.feedbackUser(2)).toEqual({ user: 'user-bbb', unlock: null });
    expect(store.listFeedback().map((f) => f.unlock)).toEqual([undefined, 'd4/花欲']);
  });

  it.skipIf(!HAS_BOOK)('整个开局锁定：前三手照样看得到，锁在每个四上', async () => {
    await upload();
    const { o, f1, f2, four } = await picks();
    await shelve({ [o.key]: 'lock' });
    expect(await visible()).toEqual([`${four(f1)}锁`, `${four(f2)}锁`].sort());
    expect(Object.keys((await index()).openings[0]!.locks!)).toEqual([o.key]);
  });

  it('自检：引擎说答案会输、或者漏了别的赢法，后台能看到；改了课再查一次', async () => {
    const lesson = {
      kind: 'lesson', id: 'l-t', title: '测试', cover: 'h8', source: [{ from: 'own', name: '测试', use: 'ok' }],
      steps: [{ beats: [{ say: '黑棋下一步赢。', pos: 'b:h8h9h10;w:a1a2' }], ask: { kind: 'point', side: 'black', good: 'h11', right: [{ say: '对。' }], rest: [{ say: '不对。' }] } }],
    };
    const win = (move: { x: number; y: number }, mate: number) => ({ move, winrate: 1, eval: 0, mate, pv: [], depth: 1 });
    // 轮到黑棋：上下两头都赢；黑棋下了 h11 之后：白棋必败
    engine = async (pos) => ({ engine: 'rapfi', timeMs: 1, candidates: pos.toMove === 'black' ? [win({ x: 7, y: 4 }, 3), win({ x: 7, y: 8 }, 3)] : [win({ x: 7, y: 8 }, -2)] });
    const saved = await post('/items', { items: [lesson] });
    expect(saved.body.errors).toEqual([]);
    const wait = async () => {
      for (;;) {
        const d = await get<LearnAdmin>('/api/manage/learn');
        if (!d.checking) return d;
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    expect((await wait()).items[0]!.check).toEqual([{ step: 1, level: 'warn', text: 'H7 也能赢，答案里没写' }]);
    engine = async (pos) => ({ engine: 'rapfi', timeMs: 1, candidates: [win({ x: 7, y: 8 }, pos.toMove === 'black' ? 3 : pos.stones.some((s) => s.x === 7 && s.y === 4) ? 2 : -2)] });
    await post('/items', { items: [{ ...lesson, title: '测试二' }] });
    expect((await wait()).items[0]!.check![0]).toEqual({ step: 1, level: 'bad', text: 'H11 写成对的，但是下了会输' });
  });

  it.skipIf(!HAS_BOOK)('新手谱：单独一栏，不占开局目录，后台关掉就不给', async () => {
    await upload();
    const items = [{ kind: 'opening', id: 'o-new', title: '花月', starter: true, cover: 'h8h9i9', side: 'black', segs: [{ at: '', file: SEG, nodes: 4 }], source: [{ from: 'own', name: '测试', use: 'ok' }] }];
    expect((await post('/items', { items })).status).toBe(200);
    expect((await huayue()).id).toBe('o-huayue');
    await post('/publish');
    expect((await index()).openings.map((o) => o.id)).not.toContain('o-new');
    expect((await index()).starters!.map((o) => o.id)).toEqual(['o-new']);
    const { outline } = await get<LearnAdmin>('/api/manage/learn');
    await post('/outline', { ...outline, off: ['o-new'] });
    await post('/publish');
    expect((await index()).starters).toBeUndefined();
  });
});
