import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAdaptorServer } from '@hono/node-server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decodeAnswer, encodeAnswer, hexToCells, cellsToHex, StepMark, stepKey, stepTurns, type ShelfOpening, type ShelfState, type StepMove } from '@renju/core';
import { Store } from '../src/db.ts';
import { onError, router } from '../src/http.ts';
import { LearnService } from '../src/learn/service.ts';
import { StepBooks } from '../src/learn/stepBooks.ts';
import { createPos, posReader, readKeys, readPos, writePos, type PosRow } from '../src/learn/stepFile.ts';

/** 一步一问：两个白 4，一个开放一个锁着，看各种问法 */
const at = (s: string) => (15 - Number(s.slice(1))) * 15 + s.charCodeAt(0) - 65;
const cells = (s: string) => s.split(' ').map(at);
const pt = (s: string) => ({ x: at(s) % 15, y: Math.floor(at(s) / 15) });
const STONES = 'H8 H9 I9';
const { Win, Lose, Strong, Trap, None, Locked, Soon, Open, Rank } = StepMark;
const move = (c: string, mark: number = Win): StepMove => ({ at: at(c), mark });
const turned = (c: number[]) => c.map((v) => (v % 15) * 15 + Math.floor(v / 15));

let dir = '';
let books: StepBooks;

const shelf = (a: ShelfState, b: ShelfState): ShelfOpening => ({
  key: 'd4',
  title: '花月',
  stones: STONES.split(' ').map(pt),
  state: 'open',
  fours: [['甲', 'G7', 'F8', a], ['乙', 'J8', 'G8', b]].map(([name, w, p, s]) => ({
    key: `d4/${name}`, name: name!, at: pt(w!), state: s as ShelfState,
    points: [{ key: `d4/${name}/1,1`, at: pt(p!), rank: 1, prime: false, verdict: 'win', state: s as ShelfState }],
  })),
});

function make(file: string, note = '黑占住要点') {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT); CREATE TABLE note(k INTEGER PRIMARY KEY, t TEXT)');
  const entries = [`${STONES} G7 F8`, `${STONES} J8 G8`].map((s, i) => ({ w4: '甲乙'[i], rank: 1, cells: cells(s), state: 'ok' }));
  db.prepare("INSERT INTO meta VALUES('book',?)").run(JSON.stringify({ title: '花月', stones: cells(STONES), made: 1, entries, count: { fives: 2, positions: 12 } }));
  createPos(db);
  const rows = new Map<bigint, PosRow>();
  /** s 结论，mv 该走的一手 */
  const put = (c: string, s: number, moves: StepMove[], mv = '') => {
    const { key, turns } = stepKey(cells(c));
    const to = (v: number) => stepTurns([v])[turns[0]!]![0]!;
    rows.set(key, Uint8Array.from([s, mv ? to(at(mv)) : 225, ...moves.flatMap((m) => [to(m.at), m.mark])]));
  };
  put(`${STONES} G7 F8`, 1, [move('E5', Strong), move('E6', Trap), move('E7', Lose), move('E9', None)]);
  put(`${STONES} G7 F8 E9`, 1, []);
  put(`${STONES} G7 F8 E5`, 1, [move('D4'), move('D5', Lose), move('D7', Open)], 'D6');
  put(`${STONES} G7 F8 E5 D7`, 1, []);
  put(`${STONES} G7 F8 E6`, 1, [move('D8')]);
  put(`${STONES} G7 F8 E6 D8`, 2, [move('D9')]);
  put(`${STONES} G7`, 0, [move('F8'), move('F3', Lose)]);
  put(`${STONES} G7 F3`, 2, [move('E4')]);
  put(`${STONES} C3`, 0, [move('D3')]);
  put(`${STONES} C3 D3`, 1, [move('E3', Lose)]);
  put(`${STONES} J8 G8`, 1, [move('K5', Lose)]);
  put(`${STONES} G7 F8 J8 G8`, 0, [move('A1', None)]);
  writePos(db, [...rows].sort(([a], [b]) => (a < b ? -1 : 1)));
  db.prepare('INSERT INTO note VALUES(?,?)').run(stepKey(cells(`${STONES} G7 F8`)).key, note);
  db.close();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'renju-step-'));
  mkdirSync(join(dir, 'step'));
  make(join(dir, 'step', '花月.db'));
  books = new StepBooks(join(dir, 'step'));
});
afterEach(() => {
  books.close();
  rmSync(dir, { recursive: true, force: true });
});

const ask = (o: ShelfOpening, s: string, keys: string[] = []) => books.ask(o, cells(s), () => keys);

describe('一步一问', () => {
  it('白 4 和打点按目录列：白 4 不标锁，锁着的、敬请期待的到打点才标，隐藏的不回', () => {
    expect(ask(shelf('open', 'lock'), STONES)).toEqual({ moves: [move('G7', None), move('J8', None)], note: '' });
    const all = { ...shelf('lock', 'lock'), state: 'lock' as const };
    expect(ask(all, STONES)).toEqual({ moves: [move('G7', None), move('J8', None)], note: '' });
    expect(ask(all, `${STONES} G7`)).toEqual({ moves: [move('F8', Locked)], note: '' });
    expect(ask(all, `${STONES} G7 F8`)).toBe('lock');
    expect(ask(shelf('open', 'hide'), STONES)).toMatchObject({ moves: [{ at: at('G7') }] });
    expect(ask(shelf('open', 'lock'), `${STONES} G7`)).toEqual({ moves: [move('F8', Rank + 1), move('F3', Lose)], note: '' });
    expect(ask(shelf('open', 'lock'), `${STONES} J8`)).toEqual({ moves: [move('G8', Locked)], note: '' });
    expect(ask(shelf('soon', 'hide'), `${STONES} G7`)).toEqual({ moves: [move('F8', Soon)], note: '' });
    expect(ask(shelf('open', 'open'), `${STONES} A1`)).toBeNull();
  });

  it('黑白两边的点和标记都给；没写标记的看走完那个局面有没有结论，作者写了别的记号的不替他标胜败', () => {
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F8`)).toEqual({ moves: [move('E5', Strong), move('E6', Trap), move('E7', Lose), move('E9', Lose)], note: '黑占住要点' });
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F8 E5`)).toEqual({ moves: [move('D4'), move('D5', Lose), move('D7', None), move('D6')], note: '' });
    // 标了胜，走完却是对方赢：标败
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F8 E6`)).toMatchObject({ moves: [move('D8', Lose)] });
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F8 A5`)).toBeNull();
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F9`)).toBeNull();
  });

  it('目录里没列的打点跟白 4 走，没列的白 4 跟开局走；新手必学不给', () => {
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F3`)).toMatchObject({ moves: [move('E4')] });
    expect(ask(shelf('lock', 'open'), `${STONES} G7 F3`)).toBe('lock');
    expect(ask(shelf('lock', 'open'), `${STONES} G7 F3`, ['d4/甲'])).toMatchObject({ moves: [move('E4')] });
    expect(ask(shelf('open', 'lock'), `${STONES} C3`)).toMatchObject({ moves: [move('D3')] });
    expect(ask(shelf('open', 'lock'), `${STONES} C3 D3`)).toMatchObject({ moves: [move('E3', Lose)] });
    expect(ask({ ...shelf('open', 'lock'), state: 'soon' }, `${STONES} C3 D3`)).toBeNull();
    const picks = new Set(['花月/甲/F8']);
    for (const p of ['C3', 'C3 D3', 'G7 F3']) expect(books.askStarter('花月', undefined, cells(`${STONES} ${p}`), picks, () => [])).toBeNull();
    expect(books.extras()[0]!.fours.map((x) => x.at)).toEqual([pt('G7'), pt('J8')]);
    // 结论照谱里写的，谱里没写胜败的就是未定，不替作者说胜
    expect(books.extras()[0]!.fours.map((x) => x.points[0]!.verdict)).toEqual(['win', 'unknown']);
    expect(books.count('花月')).toEqual({ fives: 2, positions: 12 });
  });

  it('锁着的、隐藏的、敬请期待的问不出来，换次序也不行；解锁了才给', () => {
    for (const s of ['lock', 'hide', 'soon'] as const) {
      expect(ask(shelf('open', s), `${STONES} J8 G8`)).toBe('lock');
      expect(ask(shelf('open', s), 'G8 J8 I9 H9 H8')).toBe('lock');
    }
    expect(ask(shelf('open', 'lock'), `${STONES} J8 G8`, ['d4/乙'])).toMatchObject({ moves: [{ at: at('K5') }] });
    expect(ask(shelf('open', 'hide'), `${STONES} J8 G8`, ['d4/乙'])).toBe('lock');
  });

  it('两边都走得到的局面，有一边开放就给', () => {
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F8 J8 G8`)).toMatchObject({ moves: [{ at: at('A1') }] });
    expect(ask(shelf('lock', 'lock'), `${STONES} G7 F8 J8 G8`)).toBe('lock');
  });

  it('转过的棋盘，防点跟着转', () => {
    const got = books.ask(shelf('open', 'lock'), turned(cells(`${STONES} G7 F8`)), () => []);
    expect(got).toMatchObject({ moves: ['E5', 'E6', 'E7', 'E9'].map((c) => ({ at: turned([at(c)])[0] })) });
  });

  it('网上的格式：写进去读出来一样，断在半截会报错', () => {
    const moves = [move('E5', Strong), move('E6', Lose)];
    const bytes = encodeAnswer(moves, '注释');
    expect(decodeAnswer(bytes)).toEqual({ moves, note: '注释' });
    expect(() => decodeAnswer(bytes.subarray(0, 4))).toThrow();
    expect(hexToCells(cellsToHex(cells(STONES)))).toEqual(cells(STONES));
    expect([hexToCells('7070'), hexToCells('707070'), hexToCells('ff0102'), hexToCells('xx')]).toEqual([null, null, null, null]);
  });

  it('新手必学只给放进去的打点，没放进去的问不出来', () => {
    const picks = new Set(['花月/甲/F8']);
    expect(books.rows()[0]!.entries.map((e) => e.id)).toEqual(['花月/甲/F8', '花月/乙/G8']);
    expect(books.askStarter('花月', undefined, cells(STONES), picks, () => [])).toMatchObject({ moves: [{ at: at('G7') }] });
    expect(books.askStarter('花月', undefined, cells(`${STONES} G7 F8`), picks, () => [])).toMatchObject({ moves: [{ at: at('E5') }, { at: at('E6') }, { at: at('E7') }, { at: at('E9') }] });
    expect(books.askStarter('花月', undefined, cells(`${STONES} J8 G8`), picks, () => [])).toBeNull();
    expect(books.askStarter('花月', undefined, cells(`${STONES} G7 F8`), new Set(), () => [])).toBeNull();
  });

  it('新手必学的打点跟目录一起锁：锁着的要解锁，敬请期待的走不进去，目录里隐藏的照样能走', () => {
    const picks = new Set(['花月/甲/F8']);
    const go = (s: ShelfState, p: string, keys: string[] = []) => books.askStarter('花月', shelf(s, 'open'), cells(`${STONES}${p}`), picks, () => keys);
    expect(go('lock', '')).toEqual({ moves: [move('G7', None)], note: '' });
    expect(go('lock', ' G7')).toEqual({ moves: [move('F8', Locked)], note: '' });
    expect(go('lock', ' G7 F8')).toBe('lock');
    expect(go('lock', ' G7 F8', ['d4/甲'])).toMatchObject({ moves: [{ at: at('E5') }, {}, {}, {}] });
    expect(go('soon', ' G7')).toEqual({ moves: [move('F8', Soon)], note: '' });
    expect(go('soon', ' G7 F8')).toBe('lock');
    expect(go('hide', ' G7 F8')).toMatchObject({ moves: [{ at: at('E5') }, {}, {}, {}] });
    // 目录里开放、没放进新手必学的，这里没有
    expect(go('lock', ' J8 G8')).toBeNull();
  });

  it('左右对称的白 4，两边的打点都标第几打', () => {
    mkdirSync(join(dir, 'two'));
    make(join(dir, 'two', '花月.db'));
    const db = new DatabaseSync(join(dir, 'two', '花月.db'));
    db.prepare('UPDATE meta SET v=?').run(JSON.stringify({ title: '花月', stones: cells(STONES), made: 1, entries: [{ w4: '丙', rank: 1, cells: cells(`${STONES} I8 J7`), state: 'author' }] }));
    db.close();
    const two = new StepBooks(join(dir, 'two'));
    const got = two.askStarter('花月', undefined, cells(`${STONES} I8`), new Set(['花月/丙/J7']), () => []);
    two.close();
    expect(got).toMatchObject({ moves: expect.arrayContaining([move('J7', Rank + 1), move('G10', Rank + 1)]) });
  });

  it('目录里哪些打点能点进去：隐藏的、敬请期待的不算', () => {
    expect(books.points(shelf('open', 'lock'))).toEqual(['d4/甲/1,1', 'd4/乙/1,1']);
    expect(books.points(shelf('soon', 'hide'))).toEqual([]);
  });

  it('目录里有、谱库没编号的打点：开放的能点进去照谱给，锁着的、敬请期待的、隐藏的问不出来', () => {
    const more = (state: ShelfState) => {
      const o = shelf('open', 'open');
      o.fours[0]!.points.push({ key: 'd4/甲/2,2', at: pt('F3'), rank: 2, prime: false, verdict: 'lose', state });
      return o;
    };
    const four = `${STONES} G7`;
    expect(books.points(more('open'))).toEqual(['d4/甲/1,1', 'd4/甲/2,2', 'd4/乙/1,1']);
    expect(ask(more('open'), `${four} F3`)).toMatchObject({ moves: [move('E4')] });
    expect(ask(more('open'), four)).toMatchObject({ moves: [move('F8', Rank + 1), move('F3', Lose)] });
    expect(ask(more('lock'), four)).toMatchObject({ moves: [move('F8', Rank + 1), move('F3', Locked)] });
    expect(ask(more('soon'), four)).toMatchObject({ moves: [move('F8', Rank + 1), move('F3', Soon)] });
    expect(ask(more('hide'), four)).toEqual({ moves: [move('F8', Rank + 1)], note: '' });
    for (const s of ['lock', 'soon', 'hide'] as const) expect(ask(more(s), `${four} F3`)).toBe('lock');
  });

  it('谱库分块传，断了接着传，传全了换上，旧的删掉', async () => {
    make(join(dir, 'new.db'), '新的注释');
    const bytes = readFileSync(join(dir, 'new.db'));
    const id = '00000000000000aa';
    expect(await books.receive(id, 0, bytes.subarray(0, 5000))).toBe(5000);
    expect(await books.receive(id, 0, bytes.subarray(0, 5000))).toBe(5000);
    await expect(books.finish(id, bytes.length)).rejects.toThrow('没有传全');
    expect(await books.received(id)).toBe(5000);
    await books.receive(id, 5000, bytes.subarray(5000));
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F8`)).toMatchObject({ note: '黑占住要点' });
    expect(await books.finish(id, bytes.length)).toBe('花月');
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F8`)).toMatchObject({ note: '新的注释' });
    expect(readdirSync(join(dir, 'step')).filter((f) => f.endsWith('.db'))).toHaveLength(1);
  });

  it('坏文件不收，线上那份照用', async () => {
    const bad = readFileSync(join(dir, 'step', '花月.db')).fill(7, 4096, 9000);
    await books.receive('00000000000000bb', 0, bad);
    await expect(books.finish('00000000000000bb', bad.length)).rejects.toThrow('谱库文件读不出来');
    expect(await books.received('00000000000000bb')).toBe(0);
    expect(ask(shelf('open', 'lock'), `${STONES} G7 F8`)).toMatchObject({ note: '黑占住要点' });
  });
});

describe('一步一问的接口', () => {
  it('后台分块传谱库、选新手必学，玩家一步一步问', async () => {
    make(join(dir, 'new.db'));
    const bytes = readFileSync(join(dir, 'new.db'));
    const store = await Store.open(':memory:');
    const learn = new LearnService(store, join(dir, 'learn'), () => null, () => null);
    const app = router();
    app.onError(onError);
    app.route('/', learn.routes());
    app.route('/', learn.manageRoutes());
    const http = createAdaptorServer({ fetch: app.fetch }) as Server;
    await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    const post = async (path: string, body: BodyInit) => (await fetch(`${base}/api/manage/learn${path}`, { method: 'POST', body })).json();
    const step = (c: string, q = 'starter=1&') => fetch(`${base}/learndata/step/${encodeURIComponent('花月')}?${q}p=${cellsToHex(cells(c))}`);
    const id = '00000000000000cc';
    expect(await post(`/step-part?id=${id}&at=0`, new Uint8Array(bytes.subarray(0, 5000)))).toEqual({ at: 5000 });
    expect(await (await fetch(`${base}/api/manage/learn/step-part?id=${id}`)).json()).toEqual({ at: 5000 });
    expect(await post(`/step-part?id=${id}&at=5000`, new Uint8Array(bytes.subarray(5000)))).toEqual({ at: bytes.length });
    expect(await post('/step-done', JSON.stringify({ id, size: bytes.length }))).toEqual({ title: '花月' });
    expect((await step(STONES)).status).toBe(404);
    expect(await post('/shelf', JSON.stringify({ states: {}, picks: ['花月/甲/F8'] }))).toMatchObject({ starterPicks: ['花月/甲/F8'] });
    expect(await (await fetch(`${base}/learndata/index.json`)).json()).toMatchObject({ starterSteps: [{ title: '花月' }] });
    const r = await step(`${STONES} G7 F8`);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(decodeAnswer(new Uint8Array(await r.arrayBuffer()))).toMatchObject({ note: '黑占住要点', moves: [move('E5', Strong), move('E6', Trap), move('E7', Lose), move('E9', Lose)] });
    expect((await step(`${STONES} J8 G8`)).status).toBe(404);
    expect((await step(STONES, '')).status).toBe(404);
    // 发布以后照发布的，再改要再发布
    expect(await post('/starter-text', JSON.stringify({ name: ' 必胜定式 ', sub: '' }))).toMatchObject({ starterText: { name: '必胜定式', sub: '' }, dirty: true });
    expect(await post('/starter-text', JSON.stringify({ name: '长'.repeat(13), sub: '' }))).toHaveProperty('error');
    const index = async () => (await fetch(`${base}/learndata/index.json`)).json();
    expect(await post('/shelf-text', JSON.stringify({ name: '', sub: '每一步都有' }))).toMatchObject({ shelfText: { name: '', sub: '每一步都有' }, dirty: true });
    // 新手必学没排过跟完整棋谱的顺序，排过用自己的
    expect(await post('/shelf-order', JSON.stringify({ order: ['d4'] }))).toMatchObject({ starterOrder: ['d4'] });
    expect(await post('/starter-order', JSON.stringify({ order: ['d2', 'd4'] }))).toMatchObject({ shelfOrder: ['d4'], starterOrder: ['d2', 'd4'] });
    expect(await index()).not.toHaveProperty('starterText');
    expect(await post('/publish', '{}')).toMatchObject({ dirty: false });
    expect(await index()).toMatchObject({ starterText: { name: '必胜定式', sub: '' }, shelfText: { name: '', sub: '每一步都有' } });
    expect(await index()).not.toHaveProperty('starterOrder');
    expect(await post('/shelf', JSON.stringify({ states: {}, picks: [] }))).toMatchObject({ starterPicks: [], dirty: true });
    expect((await step(`${STONES} G7 F8`)).status).toBe(200);
    expect(await (await fetch(`${base}/learndata/index.json`)).json()).not.toHaveProperty('picks');
    await post('/publish', '{}');
    expect((await step(`${STONES} G7 F8`)).status).toBe(404);
    await new Promise((ok) => http.close(ok));
    learn.close();
    store.close();
  });
});

describe('谱库文件的存法', () => {
  it('写进去的一条不差地读出来，没有的键查不到', () => {
    const db = new DatabaseSync(':memory:');
    createPos(db);
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const rows: [bigint, PosRow][] = [];
    // 挨着的、隔得远的、跨度超过一块能装的都有
    for (let k = 3n; rows.length < 3000; k += rnd(4) ? BigInt(1 + rnd(9)) : BigInt(rnd(2147483647)) << BigInt(rnd(23))) rows.push([k, Uint8Array.from({ length: 2 + 2 * (rnd(9) ? rnd(4) : rnd(226)) }, () => rnd(256))]);
    expect(writePos(db, rows)).toBe(3000);
    expect([...readPos(db)]).toEqual(rows);
    const get = posReader(db), has = new Set(rows.map(([k]) => k));
    for (const [k, v] of rows) {
      expect(get(k)).toEqual(v);
      if (!has.has(k + 1n)) expect(get(k + 1n)).toBeUndefined();
    }
    expect(get(1n)).toBeUndefined();
    const mid = rows.slice(700, 1900).map(([k]) => k);
    expect([...readKeys(db, mid[0]!, mid.at(-1)! + 1n)]).toEqual(mid);
    expect(() => writePos(db, [[5n, rows[0]![1]], [4n, rows[0]![1]]])).toThrow();
    db.close();
  });
});
