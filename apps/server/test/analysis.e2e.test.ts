import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultConfig, packAnalysis, type AnalysisPoint, type GameAction, type GameSummary, type PackedAnalysis } from '@renju/core';
import { Store } from '../src/db.ts';

/** 复盘局面分析结果的存取：玩家浏览器算好存上来，别人看同一局面直接读。 */

let BASE = '';
let server: ChildProcess | null = null;
let dir = '';
const GAME = 'game-analysis-0001';

beforeAll(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  dir = mkdtempSync(join(tmpdir(), 'renju-analysis-'));
  // 先放一盘下完的棋：黑在第 8 行连五（9 手）
  const store = await Store.open(join(dir, 'test.db'));
  const actions: GameAction[] = [];
  for (let i = 0; i < 5; i++) {
    actions.push({ type: 'move', by: 'user-aaaa-1111', x: 3 + i, y: 7, at: 1000 + i * 2 });
    if (i < 4) actions.push({ type: 'move', by: 'user-bbbb-2222', x: 3 + i, y: 8, at: 1001 + i * 2 });
  }
  store.insertRoom({ id: '123456', hostId: 'user-aaaa-1111', config: defaultConfig(), gamesPlayed: 1, createdAt: 1 });
  store.saveGame({
    id: GAME,
    roomId: '123456',
    number: 1,
    config: { ...defaultConfig(), rule: 'freestyle' },
    roster: [['user-aaaa-1111'], ['user-bbbb-2222']],
    nicknames: { 'user-aaaa-1111': '小明', 'user-bbbb-2222': '小红' },
    actions,
    result: { kind: 'win', winner: 0, reason: 'five' },
    startedAt: 1000,
    endedAt: 2000,
  });
  store.close();
  server = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', 'src/index.ts'], {
    cwd: resolve(import.meta.dirname, '..'),
    env: { ...process.env, RAPFI_CMD: '', PORT: String(port), HOST: '127.0.0.1', DB_FILE: join(dir, 'test.db') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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
    server!.stdout!.on('data', on);
    server!.stderr!.on('data', on);
  });
  BASE = `http://127.0.0.1:${port}`;
}, 30000);

afterAll(() => {
  server?.kill();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 上数据库文件可能还被占用 */
  }
});

const post = (body: unknown) => fetch(`${BASE}/api/games/analysis`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = (rule: string, moves: string) => fetch(`${BASE}/api/games/analysis?rule=${rule}&moves=${moves}`);
const point = (x: number, y: number, extra: Partial<AnalysisPoint> = {}): AnalysisPoint => ({ x, y, winrate: 0.6, pv: [{ x, y }, { x: 9, y: 9 }], ...extra });

describe('复盘分析结果 /api/games/analysis', () => {
  it('存上去后，同一局面（走子顺序不同也算）能读到', async () => {
    expect((await get('freestyle', 'h8i9')).status).toBe(404);
    const r = await post({ rule: 'freestyle', moves: 'h8i9', points: [point(7, 8), point(6, 6, { winrate: 0.4, mate: -5 })] });
    expect(r.status).toBe(200);
    const hit = (await (await get('freestyle', 'h8i9')).json()) as { points: AnalysisPoint[] };
    expect(hit.points).toEqual([point(7, 8), point(6, 6, { winrate: 0.4, mate: -5 })]);
    // 换个规则就是另一个局面
    expect((await get('renju', 'h8i9')).status).toBe(404);
  });

  it('重新算的结果覆盖旧的', async () => {
    await post({ rule: 'renju', moves: 'h8', points: [point(8, 8)] });
    await post({ rule: 'renju', moves: 'h8', points: [point(6, 6, { winrate: 0.25 })] });
    const hit = (await (await get('renju', 'h8')).json()) as { points: AnalysisPoint[] };
    expect(hit.points).toEqual([point(6, 6, { winrate: 0.25 })]);
  });

  it('坏局面、坏结果不收', async () => {
    expect((await post({ rule: 'freestyle', moves: 'h8h8', points: [point(1, 1)] })).status).toBe(400);
    expect((await post({ rule: 'nope', moves: 'h8', points: [point(1, 1)] })).status).toBe(400);
    // 推荐点落在已有棋子上、胜率超出范围、没有候选点
    expect((await post({ rule: 'freestyle', moves: 'h8', points: [point(7, 7)] })).status).toBe(400);
    expect((await post({ rule: 'freestyle', moves: 'h8', points: [point(1, 1, { winrate: 2 })] })).status).toBe(400);
    expect((await post({ rule: 'freestyle', moves: 'h8', points: [] })).status).toBe(400);
    expect((await get('freestyle', 'z9')).status).toBe(400);
  });
});

describe('整盘分析 /api/games/:id/analysis', () => {
  const url = `/api/games/${GAME}/analysis`;
  const send = (analysis: unknown) => fetch(BASE + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ analysis }) });
  // 9 手棋，10 个局面：每个局面的最佳点放在左上角空着的地方，终局连五记 0
  const good = (w = 500): PackedAnalysis => ({
    v: 1,
    n: 100000,
    s: [...Array.from({ length: 9 }, (_, k) => [k, 0, w, 0, -1] as [number, number, number, number, number]), 0],
    l: [[4, 'a14b14']],
  });

  it('没人分析过时 404；存上去以后谁打开都能读到，历史对局列表标出已分析；重新分析覆盖', async () => {
    expect((await fetch(BASE + url)).status).toBe(404);
    expect((await send(good())).status).toBe(200);
    const hit = (await (await fetch(BASE + url)).json()) as { analysis: PackedAnalysis };
    expect(hit.analysis).toEqual(good());
    const list = (await (await fetch(`${BASE}/api/rooms/123456/games`)).json()) as { games: GameSummary[] };
    expect(list.games[0]!.analyzed).toBe(true);
    expect((await send(good(620))).status).toBe(200);
    expect(((await (await fetch(BASE + url)).json()) as { analysis: PackedAnalysis }).analysis.s[0]).toEqual([0, 0, 620, 0, -1]);
    // 一盘 80 手的大小：每个局面十几个字节
    const big = packAnalysis({ nodes: 100000, scan: Array.from({ length: 81 }, (_, k) => ({ x: k % 15, y: 14, w: 0.512, w2: 0.431 })), lines: Object.fromEntries([3, 9, 20, 41, 60].map((i) => [i, Array.from({ length: 10 }, (_, j) => ({ x: j, y: 13 }))])) });
    expect(JSON.stringify(big).length).toBeLessThan(2500);
  });

  it('局面数不对、点落在已有子上、对局不存在，都不收', async () => {
    const short = good();
    short.s.pop();
    expect((await send(short)).status).toBe(400);
    const taken = good();
    taken.s[2] = [3, 7, 500, 0, -1];
    expect((await send(taken)).status).toBe(400);
    expect((await fetch(`${BASE}/api/games/no-such-game-1/analysis`, { method: 'POST', body: '{}' })).status).toBe(404);
  });
});
