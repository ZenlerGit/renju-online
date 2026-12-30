import { packAnalysis, unpackAnalysis } from '@renju/core';
import { analysisKey, packPoints, parsePosition, unpackPoints, type StoredPoint } from '../analysis.ts';
import type { Store } from '../db.ts';
import { toSharedGame } from '../gameShare.ts';
import { clientIp, readJson, router, send } from '../http.ts';
import { RateLimiter } from '../ratelimit.ts';

/** 复盘的局面分析、一盘棋的整盘分析、分享出去的一盘棋 */
export function gameRoutes(store: Store) {
  const analysisLimiter = new RateLimiter(120, 60 * 60_000); // 存复盘分析结果：每个网络每小时最多 120 次
  const r = router();

  // 复盘局面分析的结果：玩家浏览器里算好存上来，别人看同一局面直接读
  r.get('/api/games/analysis', (c) => {
    const p = parsePosition(c.req.query('rule'), c.req.query('moves') ?? '');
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

  // 历史对局的整盘分析：看棋的人浏览器里算好存上来，别人打开同一盘直接读；重新分析覆盖
  const sharedOf = (id: string) => {
    const rec = store.getGame(id);
    const shared = rec ? toSharedGame(rec, false) : null;
    return rec && shared ? { rec, shared } : null;
  };
  r.get('/api/games/:id{[\\w-]{8,64}}/analysis', (c) => {
    const g = sharedOf(c.req.param('id'));
    const hit = g && store.getGameAnalysis(g.rec.id);
    return hit ? send(c, 200, { analysis: JSON.parse(hit) as unknown }) : send(c, 404, { error: 'not-found' });
  });
  r.post('/api/games/:id{[\\w-]{8,64}}/analysis', async (c) => {
    const g = sharedOf(c.req.param('id'));
    if (!g) return send(c, 404, { error: 'not-found' });
    if (!analysisLimiter.hit(clientIp(c))) return send(c, 429, { error: 'rate-limit' });
    const body = (await readJson(c, 32 * 1024)) as { analysis?: unknown };
    const a = unpackAnalysis(g.shared.rule, g.shared.moves, body.analysis);
    if (!a) return send(c, 400, { error: 'bad-request' });
    store.putGameAnalysis(g.rec.id, JSON.stringify(packAnalysis(a)));
    return send(c, 200, { ok: true });
  });

  // 分享的一盘棋；房间已解散的，回放页不显示“进入原房间”
  r.get('/api/games/:id{[\\w-]{8,64}}', (c) => {
    const rec = store.getGame(c.req.param('id'));
    const open = !!rec && store.roomExists(rec.roomId) && !store.getMeta(`roomClosed:${rec.roomId}`);
    const shared = rec ? toSharedGame(rec, open) : null;
    return shared ? send(c, 200, { game: shared }) : send(c, 404, { error: 'not-found' });
  });

  return r;
}
