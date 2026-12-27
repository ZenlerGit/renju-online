import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyPuzzleProgress, mergePuzzleProgress } from '@renju/core';
import { LoginStore, type SyncItem } from '../../server/src/account/loginStore.ts';
import { DatabaseSync } from 'node:sqlite';

/** 两台设备各有自己的 localStorage，通过真的服务器存储同步 */
type Device = Map<string, string>;
let device: Device;
let server: LoginStore;
let online = true;
const newDevice = (): Device => new Map([['renju.login', 'a@x.com'], ['renju.userId', 'user-12345'], ['renju.deviceKey', 'key-12345678']]);
const put = (key: string, items: unknown[]) => void device.set(key, JSON.stringify(items));
const ids = (key: string) => (JSON.parse(device.get(key) ?? '[]') as { id: string }[]).map((x) => x.id).sort();

beforeEach(() => {
  online = true;
  vi.useRealTimers();
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE identities (kind TEXT, value TEXT, account_id TEXT, created_at INTEGER, last_used INTEGER)');
  server = new LoginStore(db);
  vi.stubGlobal('localStorage', { getItem: (k: string) => device.get(k) ?? null, setItem: (k: string, v: string) => void device.set(k, v), removeItem: (k: string) => void device.delete(k) });
  vi.stubGlobal('dispatchEvent', () => true);
  vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
    if (!online) throw new Error('offline');
    const b = JSON.parse(init.body) as { since: number; items: SyncItem[] };
    const d = server.sync('user-12345', b.since, b.items);
    return { ok: true, json: async () => JSON.parse(JSON.stringify(d)) as unknown };
  });
});
const load = () => import('../src/store/sync.ts');

describe('两台设备同步', () => {
  it('互相看得到，改和删都同步，断网时的改动联网后补上', async () => {
    const { syncNow, pending } = await load();
    const now = Date.now();
    const A = newDevice();
    const B = newDevice();
    device = A;
    put('renju.myGames', [{ id: 'g1', updatedAt: now - 100 }, { id: 'g2', updatedAt: now - 100 }]);
    expect(await syncNow()).toBe(true);
    expect(pending()).toEqual([]);
    device = B;
    put('renju.myGames', [{ id: 'g3', updatedAt: now - 90 }]);
    expect(await syncNow()).toBe(true);
    expect(ids('renju.myGames')).toEqual(['g1', 'g2', 'g3']);
    // B 断网时删 g1、改 g2
    online = false;
    put('renju.myGames', [{ id: 'g2', updatedAt: now - 50, title: '新名字' }, { id: 'g3', updatedAt: now - 90 }]);
    expect(await syncNow()).toBe(false);
    expect(pending()).toHaveLength(2);
    online = true;
    expect(await syncNow()).toBe(true);
    device = A;
    expect(await syncNow()).toBe(true);
    expect(ids('renju.myGames')).toEqual(['g2', 'g3']);
    expect(device.get('renju.myGames')).toContain('新名字');
    expect(await syncNow()).toBe(true);
    expect(pending()).toEqual([]);
  });

  it('两边都做了题：进度合成一份，两台最后一样', async () => {
    const { syncNow } = await load();
    const [A, B] = [newDevice(), newDevice()];
    device = A;
    put('renju.puzzleProgress', [{ ...emptyPuzzleProgress(1000), solved: ['a'], bestScore: 5 }]);
    await syncNow();
    device = B;
    put('renju.puzzleProgress', [{ ...emptyPuzzleProgress(2000), solved: ['b'], bestScore: 3 }]);
    expect(await syncNow()).toBe(true);
    device = A;
    await syncNow();
    expect(A.get('renju.puzzleProgress')).toBe(B.get('renju.puzzleProgress'));
    expect(JSON.parse(A.get('renju.puzzleProgress')!)[0]).toMatchObject({ solved: ['a', 'b'], bestScore: 5 });
  });

  it('东西多时分几次传；没登录不传', async () => {
    const { syncNow } = await load();
    device = newDevice();
    put('renju.myGames', Array.from({ length: 150 }, (_, i) => ({ id: `g${i}`, updatedAt: 1000 + i, moves: 'x'.repeat(3000) })));
    expect(await syncNow()).toBe(true);
    device = newDevice();
    await syncNow();
    expect(ids('renju.myGames')).toHaveLength(150);
    device.delete('renju.login');
    expect(await syncNow()).toBe(false);
  });
});

it('残局进度合并：今天的次数取大的不相加，错题同一道留晚的', () => {
  const base = emptyPuzzleProgress(1);
  const m = mergePuzzleProgress(
    { ...base, updatedAt: 5, todayTried: 4, wrong: [{ id: 'w', at: 1 }], answerQuota: { 1: 2 } },
    { ...base, updatedAt: 9, todayTried: 6, wrong: [{ id: 'w', at: 3, solved: true }], answerQuota: { 1: 1, 2: 1 } },
    10,
  );
  expect(m).toMatchObject({ todayTried: 6, wrong: [{ id: 'w', at: 3, solved: true }], answerQuota: { 1: 2, 2: 1 }, updatedAt: 10 });
});
