import { BOARD_SIZE, getRule, positionToBoard, type Point, type Position } from '@renju/core';
import { localAnalyze, localMove } from './local.ts';
import { RapfiEngine, type RapfiOptions } from './rapfi.ts';
import { SimpleEngine } from './simple.ts';
import { legalMove, markWin } from './check.ts';
import { EngineError, type Analysis, type BotLevel, type Candidate, type Engine, type SuggestResult } from './types.ts';

/**
 * 引擎服务：房间和复盘只和它打交道。
 * - 同一时间只算一个局面（服务器只有 2 个线程，还跑着别的项目）；机器人走棋优先于复盘分析。
 * - 分析结果按局面缓存，同一局面不重复算。
 * - Rapfi 不可用（没装、崩溃、超时）时自动退回自研简易 AI，机器人永远能走出一步。
 * - 引擎给出的点都用我们自己的规则再检查一遍（占用、禁手）。
 */

export interface EngineServiceOptions {
  /** 不给就只用自研简易 AI */
  rapfi?: RapfiOptions | Engine;
  /** 分析结果缓存条数，默认 2000 */
  cacheSize?: number;
  /** 排队中的分析任务上限，超过直接拒绝，默认 200 */
  maxQueuedAnalyses?: number;
  random?: () => number;
  log?: (msg: string) => void;
}

/**
 * 各难度的做法。local：用简易算法（见 local.ts，任何规则都能用）；
 * 否则用强引擎，time 为思考时间（毫秒），在和最佳点胜率差不超过 tolerance 的 nbest 个点里随机。
 * 规则强引擎不会、或强引擎不可用时，4–5 级退回简易算法的“中等”。
 */
export const BOT_LEVEL_SETTINGS: Record<BotLevel, { name: string; time: number; nbest: number; tolerance: number; local?: true }> = {
  1: { name: '入门', time: 0, nbest: 1, tolerance: 0, local: true },
  2: { name: '简单', time: 0, nbest: 1, tolerance: 0, local: true },
  3: { name: '中等', time: 0, nbest: 1, tolerance: 0, local: true },
  4: { name: '困难', time: 200, nbest: 3, tolerance: 0.05 },
  5: { name: '大师', time: 5000, nbest: 1, tolerance: 0 },
};

type Job<T> = { priority: number; run: () => Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };

export function positionKey(pos: Position): string {
  const cells = pos.stones
    .map((s) => s.y * BOARD_SIZE + s.x + (s.stone === 'black' ? 0 : 1000))
    .sort((a, b) => a - b)
    .join('.');
  return `${pos.rule}|${pos.toMove}|${cells}`;
}

export class EngineService {
  private readonly strong: Engine | null;
  private readonly simple: SimpleEngine;
  private readonly cache = new Map<string, Analysis>();
  private readonly cacheSize: number;
  private readonly maxQueued: number;
  private readonly random: () => number;
  private readonly log: (msg: string) => void;
  private queue: Job<unknown>[] = [];
  private busy = false;
  /** 连续失败次数；失败多了暂停使用 Rapfi 一段时间 */
  private failures = 0;
  private pausedUntil = 0;

  constructor(opts: EngineServiceOptions = {}) {
    const r = opts.rapfi;
    this.strong = !r ? null : 'suggest' in r ? r : new RapfiEngine(r);
    this.random = opts.random ?? Math.random;
    this.simple = new SimpleEngine({ random: this.random });
    this.cacheSize = opts.cacheSize ?? 2000;
    this.maxQueued = opts.maxQueuedAnalyses ?? 200;
    this.log = opts.log ?? (() => undefined);
  }

  /** Rapfi 是否配置且当前可用 */
  get strongAvailable(): boolean {
    return !!this.strong && Date.now() >= this.pausedUntil;
  }

  get pending(): number {
    return this.queue.length + (this.busy ? 1 : 0);
  }

  /**
   * 机器人走一步。maxTimeMs：考虑对局计时后最多能想多久（不传则按难度）。
   * 永远返回一个合法落点；局面已满时抛错。
   */
  async botMove(pos: Position, level: BotLevel, maxTimeMs?: number): Promise<SuggestResult> {
    const cfg = BOT_LEVEL_SETTINGS[level];
    const time = Math.max(50, Math.min(cfg.time, maxTimeMs ?? Infinity));
    if (cfg.local || !this.strongAvailable || !getRule(pos.rule).strongEngine) {
      return this.localBotMove(pos, cfg.local ? level : 3);
    }
    try {
      const res = await this.enqueue(0, async () => {
        if (cfg.nbest <= 1) return this.strong!.suggest(pos, { timeMs: time });
        // 弱一些的级别：多点分析后，在和最佳点胜率相差不多的点里随机选
        const a = await this.strong!.analyze(pos, { timeMs: time, nbest: cfg.nbest });
        const best = a.candidates[0]!;
        const pool = a.candidates.filter((c) => c.mate === undefined || c.mate > 0).filter((c) => best.winrate - c.winrate <= cfg.tolerance);
        // 有必胜就走必胜，对方要赢就走最佳防守，不送
        const choice = best.mate !== undefined || pool.length === 0 ? best : pool[Math.floor(this.random() * pool.length)]!;
        return { move: choice.move, engine: a.engine, winrate: choice.winrate };
      });
      if (legalMove(pos, res.move)) {
        this.ok();
        return res;
      }
      this.log(`rapfi 给出不合法的点 ${res.move.x},${res.move.y}，改用简易 AI`);
    } catch (e) {
      this.fail(e);
    }
    return this.localBotMove(pos, 3);
  }

  /** 算一个局面：前 nbest 个候选点。urgent：有人在等这一步棋，排在复盘分析前面。结果缓存（棋力低于 100% 时每次随机挑，不缓存）。Rapfi 不可用时用简易 AI 的排序。 */
  async analyze(pos: Position, opts: { timeMs?: number; nbest?: number; maxNodes?: number; match?: { totalMs: number; leftMs: number }; skill?: number; urgent?: boolean } = {}): Promise<Analysis> {
    const nbest = opts.nbest ?? 3;
    const skill = opts.skill ?? 100;
    const key = `${positionKey(pos)}|${nbest}|${opts.maxNodes ?? 0}`;
    const hit = skill < 100 ? undefined : this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    let result: Analysis | null = null;
    if (this.strongAvailable && getRule(pos.rule).strongEngine) {
      if (!opts.urgent && this.queue.length >= this.maxQueued) throw new EngineError('unavailable', '分析任务太多，稍后再试');
      try {
        const a = await this.enqueue(opts.urgent ? 0 : 1, () => this.strong!.analyze(pos, { timeMs: opts.timeMs ?? 500, nbest, maxNodes: opts.maxNodes, match: opts.match, skill }));
        a.candidates = a.candidates.filter((c) => legalMove(pos, c.move)).map((c) => markWin(pos, c));
        if (a.candidates.length > 0) {
          this.ok();
          result = a;
        }
      } catch (e) {
        this.fail(e);
      }
    }
    result ??= await localAnalyze(pos, nbest);
    if (result.engine !== 'simple' && skill >= 100) {
      this.cache.set(key, result);
      if (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value!);
    }
    return result;
  }

  close(): void {
    this.strong?.close();
    for (const j of this.queue) j.reject(new EngineError('unavailable', '引擎服务已关闭'));
    this.queue = [];
  }

  private localBotMove(pos: Position, level: BotLevel): SuggestResult {
    const move = localMove(pos, level, this.random);
    if (!move) throw new EngineError('no-move', '没有可走的点');
    return { move, engine: this.simple.id };
  }

  private ok(): void {
    this.failures = 0;
  }

  private fail(e: unknown): void {
    this.failures++;
    this.log(`rapfi 出错（第 ${this.failures} 次）：${e instanceof Error ? e.message : String(e)}`);
    if (this.failures >= 3) {
      this.pausedUntil = Date.now() + 60_000;
      this.failures = 0;
      this.log('rapfi 连续出错，暂停使用 60 秒');
    }
  }

  /** priority 越小越先执行 */
  private enqueue<T>(priority: number, run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job = { priority, run, resolve, reject } as Job<unknown>;
      const i = this.queue.findIndex((j) => j.priority > priority);
      if (i < 0) this.queue.push(job);
      else this.queue.splice(i, 0, job);
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length > 0) {
      const job = this.queue.shift()!;
      try {
        job.resolve(await job.run());
      } catch (e) {
        job.reject(e);
      }
    }
    this.busy = false;
  }
}
