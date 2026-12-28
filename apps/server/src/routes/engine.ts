import { positionFromMoves } from '@renju/core';
import { parsePosition } from '../analysis.ts';
import { debugAnalyze, debugAnalyzeEnabled, debugLog, debugModeOn } from '../debugAnalyze.ts';
import { sharedEngine } from '../engine.ts';
import { clientIp, readJson, router, send } from '../http.ts';
import { RateLimiter } from '../ratelimit.ts';
import { currentSite } from '../site.ts';

/** 服务器代算、调试日志和调试分析、健康检查 */
export function engineRoutes() {
  const engineLimiter = new RateLimiter(600, 60 * 60_000); // 服务器代算：每个网络每小时最多 600 步
  const JOBS_PER_IP = 3; // 同一个网络最多同时有几步在算或排队
  const jobs = new Map<string, number>();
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
    const ip = clientIp(c);
    const running = jobs.get(ip) ?? 0;
    if (running >= JOBS_PER_IP || !engineLimiter.hit(ip)) return send(c, 429, { error: 'rate-limit' });
    // 算多深不超过后台给复盘定的
    const { analysisNodes, analysisMaxSeconds, gameAnalysis: ga } = currentSite().bots;
    const maxNodes = Math.min(nodes, Math.max(analysisNodes, ga.scanNodes, ga.deepNodes));
    const timeMs = Math.min(maxSeconds, Math.max(analysisMaxSeconds, ga.scanMaxSeconds, ga.deepMaxSeconds)) * 1000;
    jobs.set(ip, running + 1);
    try {
      const a = await sharedEngine().analyze(positionFromMoves(parsed.rule, parsed.moves), { timeMs, nbest, maxNodes });
      return send(c, 200, { engine: a.engine, candidates: a.candidates });
    } finally {
      const left = jobs.get(ip)! - 1;
      if (left > 0) jobs.set(ip, left);
      else jobs.delete(ip);
    }
  });

  r.post('/api/debug/log', async (c, next) => {
    if (!debugModeOn()) return next();
    await debugLog(await readJson(c, 9_000), c.req.header('user-agent') ?? '');
    return send(c, 200, { ok: true });
  });
  r.post('/api/debug/analyze', async (c, next) => {
    if (!debugAnalyzeEnabled()) return next();
    const res = await debugAnalyze(await readJson(c, 16_384));
    return send(c, res.status, res.data);
  });

  r.get('/api/health', (c) => send(c, 200, { ok: true }));

  return r;
}
