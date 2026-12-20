import { dirname } from 'node:path';
import { EngineService } from '@renju/engine';

/**
 * 服务器上的 Rapfi：只给后台生成平衡开局（管理员存库）用；复盘分析和房间机器人都在玩家浏览器里算，不经过这里。
 * 全服务共用一个引擎（同一时间只算一个局面）。RAPFI_CMD 指向 Rapfi 可执行文件时用 Rapfi，否则只有简易 AI（生成不了平衡开局）。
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
    log: (m) => console.warn(`[engine] ${m}`),
  });
  console.log(cmd ? `AI 引擎：Rapfi（${cmd}，置换表 ${hashMb}MB，后台生成平衡开局用）` : 'AI 引擎：未配置 RAPFI_CMD，后台不能生成平衡开局');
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
