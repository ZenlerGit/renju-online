import { packAnalysis, unpackAnalysis } from '@renju/core';
import { analysisKey, packPoints, parsePosition, unpackPoints, type StoredPoint } from '../analysis.ts';
import type { Store } from '../db.ts';
import { findSharedGame, toSharedGame } from '../gameShare.ts';
import { clientIp, readJson, router, send } from '../http.ts';
import { RateLimiter } from '../ratelimit.ts';

/** /api/games：分享的一盘棋、单局面分析和整盘分析（玩家浏览器里算好存上来，别人直接读） */

export function gameRoutes(store: Store) {
  const analysisLimiter = new RateLimiter(120, 60 * 60_000); // 存复盘分析结果：每个网络每小时最多 120 次
  const gameOf = (id: string) => {
    const rec = store.getGame(id);
    return rec ? toSharedGame(rec, false) : null;
  };
  const r = router();

  r.get('/api/games/analysis', async (c) => {
    const p = parsePosition(c.req.query('rule') ?? null, c.req.query('moves') ?? '');
    if (!p) return send(c, 400, { error: 'bad-request' });
    const hit = store.getAnalysis(analysisKey(p.rule, p.moves));
    return hit ? send(c, 200, { points: unpackPoints(JSON.parse(hit) as StoredPoint[]) }) : send(c, 404, { error: 'not-found' });
  });

  r.post('/api/games/analysis', async (c) => {
    if (!analysisLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c, 8192)) as { rule?: unknown; moves?: unknown; points?: unknown };
    const p = parsePosition(body.rule, body.moves);
    const points = p && packPoints(p.rule, p.moves, body.points);
    if (!p || !points) return send(c, 400, { error: 'bad-request' });
    store.putAnalysis(analysisKey(p.rule, p.moves), JSON.stringify(points));
    return send(c, 200, { ok: true });
  });

  // 历史对局的整盘分析；重新分析覆盖
  r.get('/api/games/:id{[A-Za-z0-9_-]{8,64}}/analysis', (c) => {
    const game = gameOf(c.req.param('id'));
    const hit = game && store.getGameAnalysis(game.id);
    return hit ? send(c, 200, { analysis: JSON.parse(hit) as unknown }) : send(c, 404, { error: 'not-found' });
  });
  r.post('/api/games/:id{[A-Za-z0-9_-]{8,64}}/analysis', async (c) => {
    const game = gameOf(c.req.param('id'));
    if (!game) return send(c, 404, { error: 'not-found' });
    if (!analysisLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c, 32 * 1024)) as { analysis?: unknown };
    const a = unpackAnalysis(game.rule, game.moves, body.analysis);
    if (!a) return send(c, 400, { error: 'bad-request' });
    store.putGameAnalysis(game.id, JSON.stringify(packAnalysis(a)));
    return send(c, 200, { ok: true });
  });

  r.get('/api/games/:id{[A-Za-z0-9_-]{8,64}}', (c) => {
    const game = findSharedGame(store, c.req.param('id'));
    return game ? send(c, 200, { game }) : send(c, 404, { error: 'not-found' });
  });

  return r;
}
