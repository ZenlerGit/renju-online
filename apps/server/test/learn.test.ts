import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cutBook, KIFU_ROOT, KifuTree, movesFromString, packBook, saysOf, unpackBook, voiceKey, type LearnAdmin, type LearnIndex, type LessonFile, type OpeningFile } from '@renju/core';
import { Store } from '../src/db.ts';
import { LearnService } from '../src/learn/service.ts';

/** 学习模块：传 → 挑分支 → 发布 → 玩家读到 → 退回 */

const pack = JSON.parse(readFileSync(new URL('../../../docs/学习包样例/花月第一课.json', import.meta.url), 'utf8')) as { items: { id: string; title?: string }[] };
const WEBM = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(40)]);

let http: Server;
let store: Store;
let base = '';
let dir = '';

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'renju-learn-'));
  store = new Store(':memory:');
  const learn = new LearnService(store, dir);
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

describe('学习模块', () => {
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
});
