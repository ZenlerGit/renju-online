import { dirname } from 'node:path';
import { EngineService } from '@renju/engine';

/**
 * 全服务共用一个引擎（同一时间只算一个局面）。
 * RAPFI_CMD 指向 Rapfi 可执行文件时用 Rapfi，否则只用自研简易 AI。
 * RAPFI_HASH_MB：置换表大小，默认 64MB（服务器内存小）。
 * RAPFI_NICE：大于 0 时用 nice 降低引擎进程优先级，不和对局服务、别的项目抢 CPU。
 */
let shared: EngineService | null = null;

export function sharedEngine(): EngineService {
  if (shared) return shared;
  const cmd = process.env.RAPFI_CMD?.trim();
  const hashMb = Number(process.env.RAPFI_HASH_MB ?? 64);
  shared = new EngineService({
    rapfi: cmd ? { ...launch(cmd), maxMemoryBytes: Math.max(8, hashMb) * 1024 * 1024, threads: 1 } : undefined,
    // 局面分析排队上限：小游戏每个人都能分析，排得长一些（人多时每人少算几秒）
    maxQueuedDeep: 30,
    log: (m) => console.warn(`[engine] ${m}`),
  });
  console.log(cmd ? `AI 引擎：Rapfi（${cmd}，置换表 ${hashMb}MB）` : 'AI 引擎：未配置 RAPFI_CMD，机器人使用简易 AI');
  return shared;
}

function launch(cmd: string): { command: string; args?: string[]; cwd: string } {
  const nice = Number(process.env.RAPFI_NICE ?? 0);
  const cwd = dirname(cmd);
  return nice > 0 ? { command: 'nice', args: ['-n', String(Math.min(19, nice)), cmd], cwd } : { command: cmd, cwd };
}

export function closeEngine(): void {
  shared?.close();
  shared = null;
}
