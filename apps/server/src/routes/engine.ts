import { positionFromMoves } from '@renju/core';
import { parsePosition } from '../analysis.ts';
import { debugAnalyze, debugAnalyzeEnabled, debugLog, debugModeOn } from '../debugAnalyze.ts';
import { sharedEngine } from '../engine.ts';
import { readJson, router, send } from '../http.ts';
import { currentSite } from '../site.ts';

/** 服务器代算、调试模式的日志和对比、健康检查 */

export function engineRoutes() {
  const r = router();

  r.post('/api/engine/analyze', async (c) => {
    const sa = currentSite().bots.serverAssist;
    if (!sa.review && !sa.room) return send(c, 403, { error: '服务器代算没有开' });
    const b = (await readJson(c, 16_384)) as Record<string, unknown>;
    const parsed = parsePosition(b.rule, b.code);
    const nodes = Number(b.nodes);
    const maxSeconds = Number(b.maxSeconds);
    const nbest = Number(b.nbest);
    if (!parsed || !Number.isInteger(nodes) || nodes < 1000 || nodes > 100_000_000 || !(maxSeconds >= 1 && maxSeconds <= 120) || !Number.isInteger(nbest) || nbest < 1 || nbest > 5) return send(c, 400, { error: '参数不对' });
    const a = await sharedEngine().analyze(positionFromMoves(parsed.rule, parsed.moves), { timeMs: maxSeconds * 1000, nbest, maxNodes: nodes });
    return send(c, 200, { engine: a.engine, candidates: a.candidates });
  });

  r.post('/api/debug/log', async (c) => {
    if (!debugModeOn()) return c.notFound();
    await debugLog(await readJson(c, 9_000), c.req.header('user-agent') ?? '');
    return send(c, 200, { ok: true });
  });
  r.post('/api/debug/analyze', async (c) => {
    if (!debugAnalyzeEnabled()) return c.notFound();
    const res = await debugAnalyze(await readJson(c, 16_384));
    return send(c, res.status, res.data);
  });
  r.get('/api/health', (c) => send(c, 200, { ok: true }));

  return r;
}
