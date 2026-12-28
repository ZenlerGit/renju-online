import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { defaultConfig, sharedTitle, type GameAction, type GameRecord, type SharedGame } from '@renju/core';
import { Store } from '../src/db.ts';
import { handleGameShare } from '../src/gameShare.ts';

const A = 'user-aaaa-1111';
const B = 'user-bbbb-2222';

function record(id: string, roomId: string, number: number): GameRecord {
  // 黑（甲队 A）在第 8 行连五，白（乙队 B）在第 9 行
  const actions: GameAction[] = [];
  for (let i = 0; i < 5; i++) {
    actions.push({ type: 'move', by: A, x: 3 + i, y: 7, at: 1000 + i * 2 });
    if (i < 4) actions.push({ type: 'move', by: B, x: 3 + i, y: 8, at: 1001 + i * 2 });
  }
  return {
    id,
    roomId,
    number,
    config: defaultConfig(),
    roster: [[A], [B]],
    nicknames: { [A]: '小明', [B]: '小红' },
    actions,
    result: { kind: 'win', winner: 0, reason: 'five' },
    startedAt: 1000,
    endedAt: 2000,
  };
}

describe('分享对局 GET /api/games/:id', () => {
  let store: Store;
  let server: Server;
  let base = '';
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  beforeAll(async () => {
    store = await Store.open(':memory:');
    store.insertRoom({ id: '123456', hostId: A, config: defaultConfig(), gamesPlayed: 60, createdAt: 1 });
    // 超过“最近 50 盘”也能按 id 取到
    for (let n = 1; n <= 60; n++) store.saveGame(record(`game-${String(n).padStart(4, '0')}-xyz`, '123456', n));
    // 房间号已经不在库里的对局
    store.saveGame(record('game-orphan-xyz', '654321', 1));
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (!handleGameShare(req.method, url, res, store, json)) json(res, 418, {});
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('按 id 取到对局（第 1 局，不在最近 50 盘里）', async () => {
    const res = await fetch(`${base}/api/games/game-0001-xyz`);
    expect(res.status).toBe(200);
    const { game } = (await res.json()) as { game: SharedGame };
    expect(game.number).toBe(1);
    expect(game.roomId).toBe('123456');
    expect(game.roomOpen).toBe(true);
    expect(game.moves).toHaveLength(9);
    expect(game.moves[0]).toEqual({ x: 3, y: 7, stone: 'black' });
    expect(game.teams[0]).toEqual({ names: ['小明'], stone: 'black' });
    expect(game.teams[1]).toEqual({ names: ['小红'], stone: 'white' });
    expect(game.result).toEqual({ kind: 'win', winner: 0, reason: 'five' });
    // 黑 1 不在天元（3,7），标准开局平移也认
    expect(sharedTitle(game)).toBe('小明 vs 小红 · 黑胜 · 9手 · 雨月 | 群弈五子棋');
  });

  it('返回的数据不含 userId', async () => {
    const text = await (await fetch(`${base}/api/games/game-0060-xyz`)).text();
    expect(text).not.toContain(A);
    expect(text).not.toContain(B);
    expect(text).not.toContain('"by"');
  });

  it('不存在的对局返回 404，房间号不在了 roomOpen 为 false', async () => {
    expect((await fetch(`${base}/api/games/no-such-game-id`)).status).toBe(404);
    expect((await fetch(`${base}/api/games/bad`)).status).toBe(418); // id 太短：不归这个接口管
    const { game } = (await (await fetch(`${base}/api/games/game-orphan-xyz`)).json()) as { game: SharedGame };
    expect(game.roomOpen).toBe(false);
  });

  it('只处理 GET', async () => {
    expect((await fetch(`${base}/api/games/game-0001-xyz`, { method: 'POST' })).status).toBe(418);
  });
});
