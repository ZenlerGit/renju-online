import type { Position } from '@renju/core';
import { PiskvorkProcess } from './piskvork.ts';
import { boardLines, parseCandidates, parseMoveLine, RULE_CODE } from './protocol.ts';
import { EngineError, type Analysis, type Engine, type SuggestResult } from './types.ts';

export interface RapfiOptions {
  /** 引擎可执行文件，如 /opt/rapfi/pbrain-rapfi-linux-avx2 */
  command: string;
  /** 启动参数。例如用 nice 降低优先级：command = "nice"，args = ["-n", "10", "/opt/rapfi/pbrain-rapfi"]，此时要给 cwd */
  args?: string[];
  /** 引擎目录（config.toml 和权重文件所在处），默认为可执行文件所在目录 */
  cwd?: string;
  /** 置换表内存上限（字节）；默认 128MB，进程实际占用约再加 40MB 权重 */
  maxMemoryBytes?: number;
  threads?: number;
  onLine?: (line: string) => void;
}

/** 首次启动要加载权重，多给一些时间 */
const START_GRACE_MS = 15_000;
const REPLY_GRACE_MS = 3_000;

/**
 * Rapfi 引擎（开源，GPL-3.0，https://github.com/dhbloo/rapfi）。
 * 作为独立进程运行，通过标准输入输出通信；每次请求都发送完整局面，进程本身无状态。
 */
export class RapfiEngine implements Engine {
  readonly id = 'rapfi';
  private readonly proc: PiskvorkProcess;

  constructor(opts: RapfiOptions) {
    const cwd = opts.cwd ?? opts.command.replace(/[\\/][^\\/]*$/, '');
    this.proc = new PiskvorkProcess({
      command: opts.command,
      args: opts.args,
      cwd: cwd || undefined,
      onLine: opts.onLine,
      init: [
        'START 15',
        `INFO thread_num ${opts.threads ?? 1}`,
        `INFO max_memory ${opts.maxMemoryBytes ?? 128 * 1024 * 1024}`,
        'INFO timeout_match 100000000',
        'INFO time_left 2147483647',
        // 2 = 每完成一层搜索输出 INFO PV / EVAL / WINRATE / BESTLINE
        'INFO show_detail 2',
        'INFO pondering 0',
      ],
    });
  }

  private setup(pos: Position, timeMs: number, maxNodes = 0, match?: { totalMs: number; leftMs: number }, skill = 100): string[] {
    return [
      `INFO rule ${RULE_CODE[pos.rule] ?? 0}`,
      `INFO timeout_turn ${Math.max(10, Math.round(timeMs))}`,
      `INFO max_node ${Math.max(0, Math.round(maxNodes))}`,
      `INFO timeout_match ${match ? Math.max(1, Math.round(match.totalMs)) : 100000000}`,
      `INFO time_left ${match ? Math.max(1, Math.round(match.leftMs)) : 2147483647}`,
      `INFO strength ${Math.min(100, Math.max(1, Math.round(skill)))}`,
    ];
  }

  private budget(timeMs: number): number {
    return timeMs + REPLY_GRACE_MS + (this.proc.running ? 0 : START_GRACE_MS);
  }

  async suggest(pos: Position, opts: { timeMs: number; maxNodes?: number }): Promise<SuggestResult> {
    const lines = await this.proc.request(
      [...this.setup(pos, opts.timeMs, opts.maxNodes), 'BOARD', ...boardLines(pos), 'DONE'],
      (l) => parseMoveLine(l) !== null,
      this.budget(opts.timeMs),
    );
    const move = parseMoveLine(lines[lines.length - 1]!);
    if (!move) throw new EngineError('no-move', '引擎没有给出落点');
    const best = parseCandidates(lines)[0];
    return { move, engine: this.id, winrate: best && best.move.x === move.x && best.move.y === move.y ? best.winrate : undefined };
  }

  async analyze(pos: Position, opts: { timeMs: number; nbest: number; maxNodes?: number; match?: { totalMs: number; leftMs: number }; skill?: number }): Promise<Analysis> {
    const started = Date.now();
    const lines = await this.proc.request(
      [...this.setup(pos, opts.timeMs, opts.maxNodes, opts.match, opts.skill), 'YXBOARD', ...boardLines(pos), 'DONE', `YXNBEST ${Math.max(1, Math.round(opts.nbest))}`],
      (l) => parseMoveLine(l) !== null,
      this.budget(opts.timeMs),
    );
    const candidates = parseCandidates(lines);
    // 引擎最后给的落点排第一：棋力限制时它从前几个好点里随机挑，不一定是分最高的
    const final = parseMoveLine(lines[lines.length - 1]!);
    if (final) {
      const i = candidates.findIndex((c) => c.move.x === final.x && c.move.y === final.y);
      if (i > 0) candidates.unshift(...candidates.splice(i, 1));
      else if (i < 0) candidates.unshift({ move: final, winrate: candidates[0]?.winrate ?? 0.5, eval: candidates[0]?.eval ?? 0, pv: [final], depth: 0 });
    }
    if (candidates.length === 0) throw new EngineError('no-move', '引擎没有给出分析结果');
    return { candidates: candidates.slice(0, opts.nbest), engine: this.id, timeMs: Date.now() - started };
  }

  close(): void {
    this.proc.close();
  }
}
