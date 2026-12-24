import { positionFromMoves } from '@renju/core';
import { RapfiEngine } from '@renju/engine';
import { dirname } from 'node:path';
import { appendFile, readFile, stat, writeFile } from 'node:fs/promises';
import { currentSite } from './site.ts';
import { parsePosition } from './analysis.ts';

/**
 * 测试环境专用：让服务器上的原生 Rapfi 算同一个局面，给浏览器里的调试面板对比用。
 * 只在设了 ENGINE_DEBUG_API=1 且配了 RAPFI_CMD 时开；同一时间只算一个，忙时直接拒绝。
 */
let busy = false;

/** 后台开了「调试模式」才接受调试请求；服务器对比还要配了 RAPFI_CMD */
export const debugModeOn = (): boolean => currentSite().bots.debugMode;
export const debugAnalyzeEnabled = (): boolean => debugModeOn() && !!process.env.RAPFI_CMD?.trim();

let logFile = 'debug.log';
export function setDebugLogFile(path: string): void {
  logFile = path;
}

/** 后台「调试日志」读最近的记录（最新的在前） */
export async function debugLogTail(maxLines = 300): Promise<string[]> {
  const text = await readFile(logFile, 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).slice(-maxLines).reverse();
}
export async function debugLogClear(): Promise<void> {
  await writeFile(logFile, '').catch(() => undefined);
}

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

/** 日志文件最大多少字节 */
const LOG_MAX = 5_000_000;

/** 浏览器把调试信息和报错发过来，追加写进日志文件，后台「日志」里看。文件写满就丢掉较旧的一半 */
export async function debugLog(body: unknown, ua: string): Promise<void> {
  const file = logFile;
  const text = JSON.stringify(body ?? {}).slice(0, 8000);
  try {
    if (((await stat(file).catch(() => null))?.size ?? 0) > LOG_MAX) {
      const old = await readFile(file, 'utf8');
      const half = old.slice(old.length >> 1);
      await writeFile(file, half.slice(half.indexOf('\n') + 1));
    }
    await appendFile(file, `${new Date().toISOString()} ${ua.slice(0, 160)} ${text}\n`);
  } catch {
    // 写不了日志不影响别的
  }
}
