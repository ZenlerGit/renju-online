import { randomUUID } from 'node:crypto';
import { BOARD_SIZE, getRule, positionFromMoves, RULE_IDS, positionToBoard, type AnalyzeJobView, type Point, type RuleId } from '@renju/core';
import type { EngineService } from '@renju/engine';

/**
 * 个人局面分析（小游戏的“AI 分析次数”用在这里）：不建房间、不广播。
 * - 提交后立刻返回任务号，客户端轮询进度（微信小游戏的请求 10 秒就超时，不能一直等着）。
 * - 全服一次只算一个（和房间复盘的分析共用同一个队列）；默认算 10 秒，
 *   后面排队的人多时每人少算一点，最少 MIN_MS。
 * - 任务结果保留 10 分钟。
 */

const ANALYZE_MS = 10_000;
const MIN_MS = 3_000;
const NBEST = 3;
const KEEP_MS = 10 * 60_000;
const MAX_JOBS = 500;

type Job = AnalyzeJobView & { finishedAt: number | null };

export type SubmitResult = { ok: true; job: AnalyzeJobView } | { ok: false; error: 'bad-request' | 'position-over' | 'busy'; message: string };

export class AnalyzeJobs {
  private jobs = new Map<string, Job>();

  private readonly engine: () => EngineService;

  constructor(engine: () => EngineService) {
    this.engine = engine;
  }

  submit(raw: unknown): SubmitResult {
    const req = parse(raw);
    if (!req) return { ok: false, error: 'bad-request', message: '局面不对' };
    const pos = positionFromMoves(req.rule, req.moves);
    const last = req.moves[req.moves.length - 1];
    if (last) {
      const board = positionToBoard(pos);
      const color = req.moves.length % 2 === 1 ? 'black' : 'white';
      const rule = getRule(req.rule);
      if (rule.isWin(board, last.x, last.y, color) || rule.loses?.(board, last.x, last.y, color)) {
        return { ok: false, error: 'position-over', message: '这盘棋已经分出胜负了' };
      }
    }
    if (req.moves.length >= BOARD_SIZE * BOARD_SIZE) return { ok: false, error: 'position-over', message: '棋盘已经下满了' };
    this.prune();
    if (this.jobs.size >= MAX_JOBS) return { ok: false, error: 'busy', message: '现在分析的人太多，稍后再试' };

    const job: Job = { id: randomUUID(), status: 'queued', ahead: 0, startedAt: null, seconds: ANALYZE_MS / 1000, points: [], strong: true, now: 0, finishedAt: null };
    this.jobs.set(job.id, job);
    this.engine()
      .deepAnalyze(pos, { timeMs: ANALYZE_MS, minTimeMs: MIN_MS, nbest: NBEST }, {
        queued: (ahead) => {
          job.ahead = ahead;
        },
        started: (timeMs) => {
          job.status = 'running';
          job.ahead = 0;
          job.startedAt = Date.now();
          job.seconds = Math.round(timeMs / 100) / 10;
        },
      })
      .then((a) => {
        job.status = 'done';
        job.strong = a.engine !== 'simple';
        job.points = a.candidates.map((c) => ({ x: c.move.x, y: c.move.y, winrate: c.winrate, mate: c.mate, pv: c.pv.slice(0, 12) }));
      })
      .catch((e: unknown) => {
        job.status = 'failed';
        job.error = e instanceof Error ? e.message : '分析失败';
      })
      .finally(() => {
        job.finishedAt = Date.now();
      });
    return { ok: true, job: this.view(job) };
  }

  get(id: string): AnalyzeJobView | null {
    const job = this.jobs.get(id);
    return job ? this.view(job) : null;
  }

  private view(job: Job): AnalyzeJobView {
    const { finishedAt: _, ...rest } = job;
    return { ...rest, points: job.points.slice(), now: Date.now() };
  }

  private prune(): void {
    const now = Date.now();
    for (const [id, j] of this.jobs) if (j.finishedAt !== null && now - j.finishedAt > KEEP_MS) this.jobs.delete(id);
  }
}

function parse(raw: unknown): { rule: RuleId; moves: Point[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { rule?: unknown; moves?: unknown };
  if (!RULE_IDS.includes(r.rule as RuleId)) return null;
  if (!Array.isArray(r.moves) || r.moves.length > BOARD_SIZE * BOARD_SIZE) return null;
  const seen = new Set<number>();
  const moves: Point[] = [];
  for (const m of r.moves) {
    const x = (m as Point | null)?.x;
    const y = (m as Point | null)?.y;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= BOARD_SIZE || y >= BOARD_SIZE) return null;
    const k = y * BOARD_SIZE + x;
    if (seen.has(k)) return null;
    seen.add(k);
    moves.push({ x, y });
  }
  return { rule: r.rule as RuleId, moves };
}
