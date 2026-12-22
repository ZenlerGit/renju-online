import { randomUUID } from 'node:crypto';
import { applyAction, createGame, currentTurn, positionFromMoves, type BalancedOpening, type RuleId } from '@renju/core';
import type { Store } from '../db.ts';
import { sharedEngine } from '../engine.ts';
import { readJson, router, send } from '../http.ts';
import { currentSite } from '../site.ts';

/** 后台：平衡开局库的查看、清理、生成 */

export function readBalanced(store: Store, rule: RuleId): BalancedOpening[] {
  try {
    const raw = store.getMeta(`balanced:${rule}`);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed as BalancedOpening[] : [];
  } catch {
    return [];
  }
}

export function balancedRoutes(store: Store) {
  const r = router();

  r.get('/api/manage/balanced', (c) => {
    const free = readBalanced(store, 'freestyle');
    const renju = readBalanced(store, 'renju');
    return send(c, 200, {
      counts: { freestyle: free.length, renju: renju.length },
      legacyCounts: {
        freestyle: free.filter((x) => x.stones.length < 5).length,
        renju: renju.filter((x) => x.stones.length < 5).length,
      },
      range: currentSite().balancedWinrate,
      engineReady: sharedEngine().strongAvailable,
    });
  });

  r.post('/api/manage/balanced/clear', async (c) => {
    const body = (await readJson(c, 1024)) as { rule?: unknown; mode?: unknown };
    if (body.rule !== 'freestyle' && body.rule !== 'renju') {
      return send(c, 400, { error: '请选择无禁手或有禁手规则' });
    }
    const mode = body.mode === 'lt5' ? 'lt5' : 'all';
    const pool = readBalanced(store, body.rule);
    const next = mode === 'lt5' ? pool.filter((x) => x.stones.length >= 5) : [];
    const removed = pool.length - next.length;
    store.setMeta(`balanced:${body.rule}`, JSON.stringify(next));
    return send(c, 200, { removed, count: next.length });
  });

  r.post('/api/manage/balanced/generate', async (c) => {
    const body = (await readJson(c, 4096)) as { rule?: unknown; count?: unknown };
    if (body.rule !== 'freestyle' && body.rule !== 'renju') {
      return send(c, 400, { error: '请选择无禁手或有禁手规则' });
    }
    const rule = body.rule;
    const count = typeof body.count === 'number' && Number.isInteger(body.count) ? Math.max(1, Math.min(20, body.count)) : 5;
    const engine = sharedEngine();
    if (!engine.strongAvailable) {
      return send(c, 503, { error: 'Rapfi 引擎当前不可用，无法生成平衡开局库' });
    }
    const range = currentSite().balancedWinrate;
    const pool = readBalanced(store, rule);
    let accepted = 0;
    let attempts = 0;
    let lastError = '';
    const deadline = Date.now() + 25_000;
    const maxAttempts = Math.max(count * 4, 12);
    while (attempts < maxAttempts && accepted < count && Date.now() < deadline) {
      attempts++;
      const seed = await generateBalanced5Moves(rule, engine);
      if (!seed) continue;
      try {
        const analysis = await engine.analyze(positionFromMoves(rule, seed), { timeMs: 250, nbest: 1 });
        const best = analysis.candidates[0];
        if (analysis.engine !== 'rapfi' || !best) continue;
        const blackWinrate = seed.length % 2 === 0 ? best.winrate : 1 - best.winrate;
        if (blackWinrate < range.min || blackWinrate > range.max) continue;
        const key = seed.map((p) => `${p.x},${p.y}`).join(';');
        if (pool.some((item) => item.stones.map((p) => `${p.x},${p.y}`).join(';') === key)) continue;
        const id = randomUUID();
        pool.push({ id, name: `平衡开局 ${pool.length + 1}`, stones: seed.map((p, i) => ({ ...p, stone: i % 2 === 0 ? 'black' : 'white' })), blackWinrate, engine: analysis.engine, createdAt: Date.now() });
        accepted++;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    store.setMeta(`balanced:${rule}`, JSON.stringify(pool));
    return send(c, 200, {
      accepted,
      attempts,
      timedOut: Date.now() >= deadline && accepted < count,
      count: pool.length,
      range,
      engineReady: engine.strongAvailable,
      ...(accepted === 0 && lastError ? { error: lastError } : {}),
    });
  });

  return r;
}

/** 由 AI（Rapfi）下出前 5 手、全盘 15×15 不限落子范围且按规则合法的平衡候选。 */
async function generateBalanced5Moves(
  rule: RuleId,
  engine: ReturnType<typeof sharedEngine>,
): Promise<{ x: number; y: number }[] | null> {
  const TARGET_MOVES = 5;
  const points: { x: number; y: number }[] = [];
  let state = createGame({
    teamSizes: [1, 1], rule, opening: 'none', firstTeam: 0,
    clock: { gameSeconds: 600, moveSeconds: 60, incrementSeconds: 0 },
    chatMode: 'single', undoLimit: 0, autoStart: false,
  }, [['seed-black'], ['seed-white']], 0);

  // 第 1 手全盘随机，给开局库增加多样性
  const first = { x: Math.floor(Math.random() * 15), y: Math.floor(Math.random() * 15) };
  try {
    const turn0 = currentTurn(state);
    if (!turn0) return null;
    state = applyAction(state, { type: 'move', by: turn0.userId, ...first, at: 0 }, false);
    if (state.result) return null;
    points.push(first);
  } catch {
    return null;
  }

  // 第 2～5 手由 Rapfi 从靠前的候选点里选（带轻微随机性，避免每局都一模一样）
  for (let i = 1; i < TARGET_MOVES; i++) {
    const turn = currentTurn(state);
    if (!turn) return null;
    let pick: { x: number; y: number } | undefined;
    try {
      const res = await engine.analyze(positionFromMoves(rule, points), { timeMs: 80, nbest: 5 });
      const cands = res.candidates.filter((c) => !points.some((q) => q.x === c.move.x && q.y === c.move.y));
      if (cands.length > 0) {
        // 偏向选接近 50% 或前 3 个高质候选点
        const pool = [...cands].sort((a, b) => Math.abs(a.winrate - 0.5) - Math.abs(b.winrate - 0.5)).slice(0, Math.min(3, cands.length));
        const chosen = pool[Math.floor(Math.random() * pool.length)]!;
        pick = { x: chosen.move.x, y: chosen.move.y };
      }
    } catch {
      // ignore and fall back to unrestricted random point
    }
    if (!pick) {
      for (let tries = 0; tries < 60; tries++) {
        const candidate = { x: Math.floor(Math.random() * 15), y: Math.floor(Math.random() * 15) };
        if (!points.some((q) => q.x === candidate.x && q.y === candidate.y)) { pick = candidate; break; }
      }
    }
    if (!pick) return null;
    try {
      state = applyAction(state, { type: 'move', by: turn.userId, ...pick, at: 0 }, false);
    } catch {
      return null;
    }
    if (state.result) return null;
    points.push(pick);
  }
  return points;
}
