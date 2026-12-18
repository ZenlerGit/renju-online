import { BOARD_SIZE, getRule, positionToBoard, type Point, type Position } from '@renju/core';
import { localAnalyze, localMove } from './local.ts';
import { RapfiEngine, type RapfiOptions } from './rapfi.ts';
import { SimpleEngine } from './simple.ts';
import { Vcf } from './vcf.ts';
import { EngineError, type Analysis, type BotLevel, type Candidate, type Engine, type SuggestResult } from './types.ts';

/**
 * 引擎服务：房间和复盘只和它打交道。
 * - 同一时间只算一个局面（服务器只有 2 个线程，还跑着别的项目）；机器人走棋优先于复盘分析。
 * - 分析结果按局面缓存，同一局面不重复算。
 * - Rapfi 不可用（没装、崩溃、超时）时自动退回自研简易 AI，机器人永远能走出一步。
 * - 引擎给出的点都用我们自己的规则再检查一遍（占用、禁手）。
 * - 复盘里的“局面分析”（一次算约 10 秒）用另一个 Rapfi 进程，单独排队、一次只算一个，
 *   不耽误机器人走棋；空闲 2 分钟后关掉进程（休眠），下次有人点再启动。
 */

export interface EngineServiceOptions {
  /** 不给就只用自研简易 AI */
  rapfi?: RapfiOptions | Engine;
  /** 分析结果缓存条数，默认 2000 */
  cacheSize?: number;
  /** 排队中的分析任务上限，超过直接拒绝，默认 200 */
  maxQueuedAnalyses?: number;
  /** 局面分析排队上限，默认 8 */
  maxQueuedDeep?: number;
  /** 局面分析进程空闲多久后关闭（毫秒），默认 2 分钟 */
  deepIdleMs?: number;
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

/** 局面分析的进度回调 */
export interface DeepHooks {
  /** 入队时调用：前面还有几个 */
  queued?: (ahead: number) => void;
  /** 轮到它、开始计算时调用；timeMs 是这次实际算多久 */
  started?: (timeMs: number) => void;
}

type DeepJob = { pos: Position; timeMs: number; nbest: number; hooks: DeepHooks; resolve: (a: Analysis) => void; reject: (e: unknown) => void };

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
  /** 局面分析：单独的引擎进程（按需启动）和队列 */
  private readonly deepFactory: (() => Engine) | null;
  private deep: Engine | null = null;
  private deepQueue: DeepJob[] = [];
  private deepBusy = false;
  private deepIdle: ReturnType<typeof setTimeout> | null = null;
  private readonly maxQueuedDeep: number;
  private readonly deepIdleMs: number;

  constructor(opts: EngineServiceOptions = {}) {
    const r = opts.rapfi;
    this.strong = !r ? null : 'suggest' in r ? r : new RapfiEngine(r);
    // 传进来的是现成引擎（测试）时，局面分析也用它；传的是启动参数时另起一个进程
    this.deepFactory = !r ? null : 'suggest' in r ? () => r : () => new RapfiEngine(r);
    this.maxQueuedDeep = opts.maxQueuedDeep ?? 8;
    this.deepIdleMs = opts.deepIdleMs ?? 120_000;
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
      if (this.legal(pos, res.move)) {
        this.ok();
        return res;
      }
      this.log(`rapfi 给出不合法的点 ${res.move.x},${res.move.y}，改用简易 AI`);
    } catch (e) {
      this.fail(e);
    }
    return this.localBotMove(pos, 3);
  }

  /** 复盘分析：前 nbest 个候选点。结果缓存。Rapfi 不可用时用简易 AI 的排序。 */
  async analyze(pos: Position, opts: { timeMs?: number; nbest?: number } = {}): Promise<Analysis> {
    const nbest = opts.nbest ?? 3;
    const key = `${positionKey(pos)}|${nbest}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    let result: Analysis | null = null;
    if (this.strongAvailable && getRule(pos.rule).strongEngine) {
      if (this.queue.length >= this.maxQueued) throw new EngineError('unavailable', '分析任务太多，稍后再试');
      try {
        const a = await this.enqueue(1, () => this.strong!.analyze(pos, { timeMs: opts.timeMs ?? 500, nbest }));
        a.candidates = a.candidates.filter((c) => this.legal(pos, c.move)).map((c) => this.markWin(pos, c));
        if (a.candidates.length > 0) {
          this.ok();
          result = a;
        }
      } catch (e) {
        this.fail(e);
      }
    }
    result ??= await localAnalyze(pos, nbest);
    if (result.engine !== 'simple') {
      this.cache.set(key, result);
      if (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value!);
    }
    return result;
  }

  /** 局面分析排队中 + 计算中的个数 */
  get deepPending(): number {
    return this.deepQueue.length + (this.deepBusy ? 1 : 0);
  }

  /**
   * 局面分析（复盘里点一次算一次）：先找连续冲四必胜，找到直接返回这一个点；
   * 找不到再算满 timeMs（默认 10 秒），给出前 nbest 个候选点。
   * 全服一次只算一个，其余排队；同一局面算过直接用缓存。Rapfi 不可用时退回简易 AI（engine 为 simple）。
   */
  async deepAnalyze(pos: Position, opts: { timeMs?: number; nbest?: number } = {}, hooks: DeepHooks = {}): Promise<Analysis> {
    const nbest = opts.nbest ?? 3;
    const timeMs = opts.timeMs ?? 10_000;
    const key = `${positionKey(pos)}|deep${nbest}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const win = getRule(pos.rule).strongEngine ? vcfWin(pos) : null;
    if (win) return win;
    if (!this.deepFactory || !this.strongAvailable || !getRule(pos.rule).strongEngine) return localAnalyze(pos, nbest);
    if (this.deepQueue.length >= this.maxQueuedDeep) throw new EngineError('unavailable', '现在分析的人太多，稍后再试');
    let result: Analysis | null = null;
    try {
      const a = await new Promise<Analysis>((resolve, reject) => {
        hooks.queued?.(this.deepPending);
        this.deepQueue.push({ pos, timeMs, nbest, hooks, resolve, reject });
        void this.deepDrain();
      });
      a.candidates = a.candidates.filter((c) => this.legal(pos, c.move)).map((c) => this.markWin(pos, c));
      if (a.candidates.length > 0) result = a;
    } catch (e) {
      this.log(`局面分析出错：${e instanceof Error ? e.message : String(e)}`);
    }
    if (!result) return localAnalyze(pos, nbest);
    this.cache.set(key, result);
    if (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value!);
    return result;
  }

  private async deepDrain(): Promise<void> {
    if (this.deepBusy) return;
    this.deepBusy = true;
    if (this.deepIdle) clearTimeout(this.deepIdle);
    this.deepIdle = null;
    while (this.deepQueue.length > 0) {
      const job = this.deepQueue.shift()!;
      try {
        this.deep ??= this.deepFactory!();
        job.hooks.started?.(job.timeMs);
        job.resolve(await this.deep.analyze(job.pos, { timeMs: job.timeMs, nbest: job.nbest }));
      } catch (e) {
        // 进程出了问题就扔掉，下次重新启动
        if (this.deep !== this.strong) this.deep?.close();
        this.deep = null;
        job.reject(e);
      }
    }
    this.deepBusy = false;
    this.deepIdle = setTimeout(() => this.sleepDeep(), this.deepIdleMs);
    this.deepIdle.unref?.();
  }

  /** 空闲了：关掉局面分析进程，释放内存 */
  private sleepDeep(): void {
    this.deepIdle = null;
    if (this.deepBusy) return;
    if (this.deep && this.deep !== this.strong) this.deep.close();
    this.deep = null;
  }

  close(): void {
    if (this.deepIdle) clearTimeout(this.deepIdle);
    for (const j of this.deepQueue) j.reject(new EngineError('unavailable', '引擎服务已关闭'));
    this.deepQueue = [];
    if (this.deep && this.deep !== this.strong) this.deep.close();
    this.deep = null;
    this.strong?.close();
    for (const j of this.queue) j.reject(new EngineError('unavailable', '引擎服务已关闭'));
    this.queue = [];
  }

  private localBotMove(pos: Position, level: BotLevel): SuggestResult {
    const move = localMove(pos, level, this.random);
    if (!move) throw new EngineError('no-move', '没有可走的点');
    return { move, engine: this.simple.id };
  }

  private legal(pos: Position, p: Point): boolean {
    const board = positionToBoard(pos);
    return board.isEmpty(p.x, p.y) && !getRule(pos.rule).forbidden(board, p.x, p.y, pos.toMove);
  }

  /** 引擎发现一步成五时不搜索、不给估值，这里用我们自己的规则补上 */
  private markWin(pos: Position, c: Candidate): Candidate {
    if (c.mate !== undefined) return c;
    const board = positionToBoard(pos);
    board.place(c.move.x, c.move.y, pos.toMove);
    if (!getRule(pos.rule).isWin(board, c.move.x, c.move.y, pos.toMove)) return c;
    return { ...c, mate: 1, winrate: 1, eval: 29999 };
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

/**
 * 轮到的一方有连续冲四必胜就给出这一个点和整条冲四线，没有返回 null。
 * 在主线程上算，所以只按手数从少到多快速找一遍（约 0.3 秒封顶），更长的必胜留给引擎的 10 秒。
 */
function vcfWin(pos: Position): Analysis | null {
  const started = Date.now();
  const me = pos.toMove;
  const v = new Vcf(pos.rule, pos.stones);
  let first: Point | null = null;
  let depth = 0;
  while (!first && depth < 20 && Date.now() - started < 300) first = v.solve(me, ++depth, 5_000);
  if (!first) return null;
  const pv: Point[] = [];
  let mate = 0;
  let move: Point | null = first;
  while (move && depth > 0) {
    pv.push(move);
    mate++;
    const five = v.winsAt(move.x, move.y, me);
    const { block, attackerWon } = v.reply(move, me);
    if (attackerWon || !block) {
      if (!five) mate++; // 活四、四四或对方挡不了：还要再下一手成五
      break;
    }
    v.board.place(move.x, move.y, me);
    v.board.place(block.x, block.y, me === 'black' ? 'white' : 'black');
    pv.push(block);
    move = v.solve(me, --depth, 5_000);
  }
  return { candidates: [{ move: first, winrate: 1, eval: 30000 - mate, mate, pv, depth: mate }], engine: 'vcf', timeMs: Date.now() - started };
}
