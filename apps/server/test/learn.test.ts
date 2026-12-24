import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cutBook, KIFU_ROOT, KifuTree, movesFromString, packBook, saysOf, unpackBook, voiceKey, type LearnAdmin, type LearnIndex, type LessonFile, type OpeningFile } from '@renju/core';
import { Store } from '../src/db.ts';
import { LEARN_PERM } from '../src/perms.ts';
import type { Analyze } from '../src/learn/selfCheck.ts';
import { LearnService } from '../src/learn/service.ts';

/** 学习模块：传 → 挑分支 → 发布 → 玩家读到 → 退回 */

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
  store = new Store(':memory:');
  const learn = new LearnService(store, dir, (req) => (req.headers['x-user-id'] as string | undefined) ?? null, () => engine);
  http = createServer((req, res) => {
    const json = (r: typeof res, status: number, b: unknown) => void r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    const body = async () => {
      let s = '';
      for await (const c of req) s += c;
      return s ? JSON.parse(s) : {};
    };
    const url = new URL(req.url!, 'http://x');
    void (async () => (await learn.handle(req, res, url, json)) || (await learn.manage(req, res, url, json, body)) || json(res, 404, {}))();
  });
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
async function upload() {
  const tree = new KifuTree();
  for (const l of ['h8h9i9i8j7a1', 'h8h9i9i8j7a2', 'h8h9i9h10g9', 'h8h9i9g8f7']) {
    let c = KIFU_ROOT;
    for (const p of movesFromString(l)) c = tree.moveAt(c, p) >= 0 ? tree.moveAt(c, p) : tree.addMove(c, p);
  }
  const cut = tree.find(movesFromString('h8h9i9i8'));
  expect(cutBook(tree).size).toBe(0);
  await post(`/file?name=book/${FILE}.bin`, gzipSync(packBook(tree, KIFU_ROOT, { cuts: new Set([cut]) }).bytes));
  await post(`/file?name=book/${SEG}.bin`, gzipSync(packBook(tree, cut).bytes));
  return post('/items', {
    items: [{ kind: 'opening', id: 'o-huayue', title: '花月', cover: 'h8h9i9', side: 'black', segs: [{ at: '', file: FILE, nodes: 9 }, { at: 'h8h9i9i8', file: SEG, nodes: 3 }], source: [{ from: 'own', name: '测试', use: 'ok' }] }],
  });
}
/** 玩家能看到的每条线 */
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
    expect(await index()).toEqual({ sections: [], openings: [], theory: '' });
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

  it('开局谱：新传的默认不给看，挑哪支给哪支，隐藏和锁定的内容不会发出去', async () => {
    expect((await upload()).body.saved).toBe(1);
    await post('/publish');
    expect(await visible()).toEqual([]);

    const set = async (states: Record<string, string>) => {
      expect((await post('/states', { id: 'o-huayue', states })).status).toBe(200);
      await post('/publish');
      return visible();
    };
    expect(await set({ '': 'open' })).toEqual(['h8h9i9g8f7', 'h8h9i9h10g9', 'h8h9i9i8j7a1', 'h8h9i9i8j7a2']);
    expect(await set({ '': 'open', h8h9i9i8: 'lock' })).toEqual(['h8h9i9g8f7', 'h8h9i9h10g9', 'h8h9i9i8锁']);
    expect(await set({ h8h9i9i8: 'open', h8h9i9i8j7a1: 'hide' })).toEqual(['h8h9i9i8j7a2']);
    expect(await set({ '': 'open', h8h9i9h10: 'hide' })).toEqual(['h8h9i9g8f7', 'h8h9i9i8j7a1', 'h8h9i9i8j7a2']);
  });

  it('锁定的分支：意见被采纳的人看得到，别人看不到，收回就看不到', async () => {
    await upload();
    await post('/states', { id: 'o-huayue', states: { '': 'open', h8h9i9i8: 'lock' } });
    await post('/publish');
    const { lock } = (await index()).openings[0]!;
    const ask = (user?: string, file = lock) => fetch(`${base}/learndata/lock/${file}`, { headers: user ? { 'x-user-id': user } : {} });
    const give = () => store.perms.give('user-aaa', LEARN_PERM, 'feedback', '1');
    expect((await ask()).status).toBe(403);
    give();
    expect((await ask('user-bbb')).status).toBe(403);
    const r = await ask('user-aaa');
    expect(r.headers.get('cache-control')).toBe('no-store');
    const all = (await r.json()) as OpeningFile;
    const tree = new KifuTree();
    for (const at of Object.keys(all.segs).sort((a, b) => a.length - b.length)) {
      expect((await ask('user-bbb', all.segs[at])).status).toBe(403);
      expect((await fetch(`${base}/learndata/${all.segs[at]}`)).status).toBe(404);
      unpackBook(tree, tree.find(movesFromString(at)), new Uint8Array(await (await ask('user-aaa', all.segs[at])).arrayBuffer()));
    }
    const node = tree.find(movesFromString('h8h9i9i8j7a1'));
    expect(node).toBeGreaterThan(0);
    expect(tree.isLocked(node)).toBe(false);
    store.perms.revoke('feedback', '1');
    expect((await ask('user-aaa')).status).toBe(403);
    give();
    expect((await ask('user-aaa')).status).toBe(200);
  });

  it('整个开局锁定：前三手照样看得到，锁在每个白 4 上；只有结论的点带着结论', async () => {
    await upload();
    expect(await (async () => {
      await post('/states', { id: 'o-huayue', states: { '': 'lock' } });
      await post('/publish');
      return visible();
    })()).toEqual(['h8h9i9g8锁', 'h8h9i9h10锁', 'h8h9i9i8锁']);
    expect((await index()).openings[0]!.lock).toBeTruthy();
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
});
