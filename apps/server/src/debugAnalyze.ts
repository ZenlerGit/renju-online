import { positionFromMoves } from '@renju/core';
import { RapfiEngine } from '@renju/engine';
import { dirname } from 'node:path';
import { appendFile, stat } from 'node:fs/promises';
import { parsePosition } from './analysis.ts';

/**
 * 测试环境专用：让服务器上的原生 Rapfi 算同一个局面，给浏览器里的调试面板对比用。
 * 只在设了 ENGINE_DEBUG_API=1 且配了 RAPFI_CMD 时开；同一时间只算一个，忙时直接拒绝。
 */
let busy = false;

export const debugAnalyzeEnabled = (): boolean => process.env.ENGINE_DEBUG_API === '1' && !!process.env.RAPFI_CMD?.trim();

export async function debugAnalyze(body: unknown): Promise<{ status: number; data: unknown }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const parsed = parsePosition(b.rule, b.code);
  const nodes = Number(b.nodes);
  const maxSeconds = Number(b.maxSeconds);
  if (!parsed || !Number.isInteger(nodes) || nodes < 1000 || nodes > 100_000_000 || !(maxSeconds >= 1 && maxSeconds <= 120)) return { status: 400, data: { error: '参数不对' } };
  if (busy) return { status: 429, data: { error: '服务器正在算别的，稍后再试' } };
  busy = true;
  const cmd = process.env.RAPFI_CMD!.trim();
  let info = '';
  const engine = new RapfiEngine({
    command: cmd,
    cwd: dirname(cmd),
    maxMemoryBytes: Math.max(8, Number(process.env.RAPFI_HASH_MB ?? 64)) * 1024 * 1024,
    threads: 1,
    onLine: (l) => {
      if (l.startsWith('MESSAGE Depth')) info = l.replace(/^MESSAGE\s*/, '');
    },
  });
  try {
    const started = Date.now();
    const a = await engine.analyze(positionFromMoves(parsed.rule, parsed.moves), { timeMs: maxSeconds * 1000, nbest: 1, maxNodes: nodes });
    const best = a.candidates[0];
    return { status: 200, data: { info, ms: Date.now() - started, threads: 1, best: best ? { x: best.move.x, y: best.move.y, winrate: best.winrate, mate: best.mate } : null } };
  } catch (e) {
    return { status: 500, data: { error: e instanceof Error ? e.message : String(e) } };
  } finally {
    engine.close();
    busy = false;
  }
}

/** 测试环境：浏览器把调试信息和报错发过来，追加写进日志文件，方便直接看（文件超过 5MB 就不再写） */
export async function debugLog(body: unknown, ua: string): Promise<void> {
  const file = process.env.DEBUG_LOG_FILE || '/var/lib/renju-staging/debug.log';
  const text = JSON.stringify(body ?? {}).slice(0, 8000);
  try {
    if (((await stat(file).catch(() => null))?.size ?? 0) > 5_000_000) return;
    await appendFile(file, `${new Date().toISOString()} ${ua.slice(0, 160)} ${text}\n`);
  } catch {
    // 写不了日志不影响别的
  }
}
