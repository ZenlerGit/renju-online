import { useEffect, useState } from 'preact/hooks';
import {
  BOARD_SIZE,
  gradeGame,
  isAlternating,
  lookupOpeningBook,
  MAX_LINE,
  movesToString,
  packAnalysis,
  positionBefore,
  studyKey,
  unpackAnalysis,
  wallsToString,
  type GameAnalysis,
  type GameAnalysisConfig,
  type MovePoint,
  type Point,
  type RuleId,
  type ScanPoint,
  type SharedGame,
} from '@renju/core';
import type { Candidate } from '@renju/engine/browser';
import { engineCandidates, engineUsable, whenNoUrgent } from './analyze.ts';
import { canonicalPositionKey, transformGameAnalysis } from './symmetry.ts';
import { findAnalysisHistory, saveAnalysisHistory } from './analysisHistory.ts';
import { loadOpeningBook } from '../openingBook.ts';
import { myGames } from '../store/index.ts';

/**
 * 整盘分析：在看棋的人自己的浏览器里算，挂在整个网页上，不跟着某个页面走：
 * 关掉这盘、回首页、进房间都接着算；每算完一个局面就记进本机，网页被系统关掉后再打开接着算。
 * 先把每个局面快扫一遍（N 手算 N+1 个局面），再挑出关键手深算 AI 变化。
 * 服务器对局算完上传服务器；复盘推演（study: 键）不上传服务器，只留在内存/「我的棋谱」里。
 */

export interface AnalysisJob {
  gameId: string;
  roomId: string;
  number: number;
  rule: RuleId;
  moves: MovePoint[];
  /** 禁点 */
  walls?: Point[];
  /** 几路棋盘，不写就是 15 */
  size?: number;
  five: boolean;
  skip: number;
  cfg: GameAnalysisConfig;
  scan: (ScanPoint | null)[];
  lines: Record<number, Point[]>;
  deep: number[] | null;
  status: 'running' | 'paused' | 'done' | 'failed';
}

export const isStudyKey = (gameId: string): boolean => gameId.startsWith('study:');
export const shouldUploadAnalysis = (gameId: string): boolean => !isStudyKey(gameId);

const STORE_KEY = 'renju.gameAnalysisJobs';
const jobs = new Map<string, AnalysisJob>();
const results = new Map<string, GameAnalysis>();
const canonResults = new Map<string, GameAnalysis>();
const listeners = new Set<() => void>();
let viewing: string | null = null;
let notice: AnalysisJob | null = null;
const emit = () => listeners.forEach((f) => f());

function persist() {
  try {
    const open = [...jobs.values()].filter((j) => j.status === 'running' || j.status === 'paused');
    if (open.length) localStorage.setItem(STORE_KEY, JSON.stringify(open));
    else localStorage.removeItem(STORE_KEY);
  } catch {
    /* 本机存不了就不存，下次从头算 */
  }
}

export function jobProgress(j: AnalysisJob): number {
  const total = j.moves.length + 1;
  const deepCount = j.deep?.length ?? j.cfg.keyMoves;
  const deepDone = j.deep ? j.deep.filter((i) => j.lines[i]).length : 0;
  const all = total * j.cfg.scanNodes + deepCount * j.cfg.deepNodes;
  return all > 0 ? Math.min(1, (j.scan.length * j.cfg.scanNodes + deepDone * j.cfg.deepNodes) / all) : 1;
}

const valueOf = (c: Candidate) => (c.mate !== undefined ? (c.mate > 0 ? 1 : 0) : c.winrate);

/** 第 k 手之前的局面，交给引擎用；15 路、黑白交替、没有禁点的直接给手顺 */
const beforeMove = (rule: RuleId, moves: readonly MovePoint[], k: number, walls: Point[] = [], size = BOARD_SIZE) =>
  isAlternating(moves) && !walls.length && size === BOARD_SIZE ? moves.slice(0, k) : { ...positionBefore(rule, moves, k), walls, size };

async function scanOne(j: AnalysisJob, k: number): Promise<ScanPoint | null> {
  if (k === j.moves.length && j.five) return null;
  const cs = await engineCandidates(j.rule, beforeMove(j.rule, j.moves, k, j.walls, j.size), { nodes: j.cfg.scanNodes, maxSeconds: j.cfg.scanMaxSeconds, nbest: 2, tag: '整盘扫描' });
  const best = cs[0];
  if (!best) throw new Error('引擎没有给出落点');
  const second = cs[1];
  return { x: best.move.x, y: best.move.y, w: best.winrate, ...(best.mate !== undefined ? { mate: best.mate } : {}), ...(second ? { w2: valueOf(second) } : {}) };
}

async function deepLine(rule: RuleId, moves: readonly MovePoint[], i: number, cfg: GameAnalysisConfig, walls?: Point[], size?: number): Promise<Point[]> {
  const cs = await engineCandidates(rule, beforeMove(rule, moves, i, walls, size), { nodes: cfg.deepNodes, maxSeconds: cfg.deepMaxSeconds, nbest: 1, tag: '整盘细算' });
  return cs[0] ? cs[0].pv.slice(0, MAX_LINE) : [];
}

let running = false;

async function pump() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const j = [...jobs.values()].find((x) => x.status === 'running');
      if (!j) break;
      await whenNoUrgent();
      try {
        if (j.scan.length <= j.moves.length) {
          const sp = await scanOne(j, j.scan.length);
          if (jobs.get(j.gameId) !== j || j.status !== 'running') continue;
          j.scan.push(sp);
        } else {
          j.deep ??= gradeGame(j.moves, j.scan, j.skip, j.cfg).keys.map((k) => k.i);
          const next = j.deep.find((i) => !j.lines[i]);
          if (next !== undefined) {
            const line = await deepLine(j.rule, j.moves, next, j.cfg, j.walls, j.size);
            if (jobs.get(j.gameId) !== j || j.status !== 'running') continue;
            j.lines[next] = line;
          } else {
            if (jobs.get(j.gameId) !== j || j.status !== 'running') continue;
            const a: GameAnalysis = { scan: j.scan, lines: j.lines, nodes: j.cfg.scanNodes };
            results.set(j.gameId, a);
            if (isStudyKey(j.gameId)) {
              const ck = canonicalPositionKey(j.rule, j.moves, j.walls, j.size);
              canonResults.set(ck.key, transformGameAnalysis(a, ck.transform, false, j.size));
              void saveAnalysisHistory(j.rule, j.moves, a, j.walls, j.size);
            }
            j.status = 'done';
            if (viewing !== j.gameId) notice = j;
            if (shouldUploadAnalysis(j.gameId)) void upload(j.gameId, a);
          }
        }
      } catch {
        if (jobs.get(j.gameId) !== j || j.status !== 'running') continue;
        j.status = 'failed';
      }
      persist();
      emit();
    }
  } finally {
    running = false;
  }
}

function upload(gameId: string, a: GameAnalysis) {
  if (!shouldUploadAnalysis(gameId)) return Promise.resolve();
  return fetch(`/api/games/${encodeURIComponent(gameId)}/analysis`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ analysis: packAnalysis(a) }),
  }).catch(() => undefined);
}

export async function openingSkip(game: Pick<SharedGame, 'rule' | 'moves' | 'balancedOpening'>): Promise<number> {
  let skip = 3;
  if (game.balancedOpening) skip = 5;
  if (game.rule === 'renju') {
    const book = await loadOpeningBook();
    const hit = book && lookupOpeningBook(book, game.moves.slice(0, 5));
    if (hit?.point) skip = Math.max(skip, 5);
    else if (hit?.variant) skip = Math.max(skip, 4);
  }
  return Math.min(skip, game.moves.length);
}

export function canAnalyzeGame(game: Pick<SharedGame, 'rule' | 'moves'>): boolean {
  return game.moves.length > 0 && engineUsable(game.rule);
}

export async function startGameAnalysis(game: SharedGame, cfg: GameAnalysisConfig, walls: Point[] = [], size = BOARD_SIZE): Promise<void> {
  const old = jobs.get(game.id);
  if (old?.status === 'running') return;
  if (old?.status === 'failed' || old?.status === 'paused') {
    old.status = 'running';
    persist();
    emit();
    return void pump();
  }
  // 有禁点、不是 15 路的棋对不上开局知识库，只跳过前三手
  const skip = walls.length || size !== BOARD_SIZE ? Math.min(3, game.moves.length) : await openingSkip(game);
  // 重新分析时不删除上一次已保存的结果：只有本次全部算完才会覆盖 results，取消/关闭就继续保留旧结果
  jobs.set(game.id, {
    gameId: game.id,
    roomId: game.roomId,
    number: game.number,
    rule: game.rule,
    moves: game.moves.map((m) => ({ x: m.x, y: m.y, ...(m.stone ? { stone: m.stone } : {}) })),
    ...(walls.length ? { walls } : {}),
    ...(size === BOARD_SIZE ? {} : { size }),
    five: game.result?.kind === 'win' && game.result.reason === 'five',
    skip,
    cfg,
    scan: [],
    lines: {},
    deep: null,
    status: 'running',
  });
  persist();
  emit();
  void pump();
}

/** 暂停整盘分析：保留已算完的进度，稍后可继续分析 */
export function pauseGameAnalysis(gameId: string): void {
  const j = jobs.get(gameId);
  if (!j || j.status !== 'running') return;
  j.status = 'paused';
  if (notice?.gameId === gameId) notice = null;
  persist();
  emit();
}

/** 继续暂停或中断的整盘分析 */
export function resumePausedAnalysis(gameId: string): void {
  const j = jobs.get(gameId);
  if (!j || (j.status !== 'paused' && j.status !== 'failed')) return;
  j.status = 'running';
  persist();
  emit();
  void pump();
}

/** 取消正在进行的整盘分析：不保存这一次的半成品，上一次已保存的结果原样保留 */
export function cancelGameAnalysis(gameId: string): void {
  const j = jobs.get(gameId);
  if (!j) return;
  jobs.delete(gameId);
  if (notice?.gameId === gameId) notice = null;
  persist();
  emit();
}

/** 复盘推演：按当前主线快照开始整盘分析（使用 study: 键，不上传服务器） */
export async function startStudyAnalysis(rule: RuleId, moves: readonly Point[], walls: Point[], size: number, cfg: GameAnalysisConfig): Promise<string> {
  const id = studyKey(rule, movesToString(moves, size), wallsToString(walls, size), size);
  const game = {
    id,
    roomId: '',
    number: 0,
    rule,
    moves: moves.map((m) => ({ x: m.x, y: m.y })),
    result: null,
  } as unknown as SharedGame;
  await startGameAnalysis(game, cfg, walls, size);
  return id;
}

export function putCachedAnalysis(gameId: string, a: GameAnalysis): void {
  results.set(gameId, a);
  emit();
}

export async function fillLine(game: SharedGame, i: number, cfg: GameAnalysisConfig): Promise<void> {
  const a = results.get(game.id);
  if (!a || a.lines[i]) return;
  const line = await deepLine(game.rule, game.moves, i, cfg);
  if (!line.length) return;
  const next = { ...a, lines: { ...a.lines, [i]: line } };
  results.set(game.id, next);
  emit();
  if (shouldUploadAnalysis(game.id)) void upload(game.id, next);
}

/** 打开一盘棋时：服务器对局查服务器，study: 键查「我的棋谱」 */
export async function loadSavedAnalysis(game: Pick<SharedGame, 'id' | 'rule' | 'moves'> & { walls?: Point[]; size?: number }): Promise<void> {
  if (results.has(game.id) || jobs.get(game.id)?.status === 'running') return;
  if (isStudyKey(game.id)) {
    const ck = canonicalPositionKey(game.rule, game.moves, game.walls, game.size);
    const canonHit = canonResults.get(ck.key);
    if (canonHit) {
      results.set(game.id, transformGameAnalysis(canonHit, ck.transform, true, game.size));
      emit();
      return;
    }
    try {
      const saved = await myGames.get(game.id);
      const a = saved?.analysis ? unpackAnalysis(game.rule, game.moves, saved.analysis, game.size) : null;
      if (a) {
        results.set(game.id, a);
        canonResults.set(ck.key, transformGameAnalysis(a, ck.transform, false, game.size));
        emit();
        return;
      }
      const hist = await findAnalysisHistory(game.rule, game.moves, game.walls, game.size);
      if (hist) {
        results.set(game.id, hist.analysis);
        canonResults.set(ck.key, transformGameAnalysis(hist.analysis, ck.transform, false, game.size));
        emit();
      }
    } catch {
      /* 读不到就当没分析过 */
    }
    return;
  }
  try {
    const r = await fetch(`/api/games/${encodeURIComponent(game.id)}/analysis`);
    if (!r.ok) return;
    const a = unpackAnalysis(game.rule, game.moves, ((await r.json()) as { analysis?: unknown }).analysis);
    if (a) {
      results.set(game.id, a);
      emit();
    }
  } catch {
    /* 读不到就当没分析过 */
  }
}

export interface GameAnalysisView {
  result: GameAnalysis | null;
  job: AnalysisJob | null;
}

export function analysisOf(gameId: string): GameAnalysisView {
  const job = jobs.get(gameId) ?? null;
  return { result: results.get(gameId) ?? null, job: job && job.status !== 'done' ? job : null };
}

export function runningJob(): AnalysisJob | null {
  return [...jobs.values()].find((j) => j.status === 'running') ?? null;
}

export function useGameAnalysis(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const f = () => setTick((t) => t + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return tick;
}

export function resumeGameAnalysis(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    for (const j of JSON.parse(raw) as AnalysisJob[]) {
      if (j && (j.status === 'running' || j.status === 'paused') && Array.isArray(j.scan)) jobs.set(j.gameId, j);
    }
  } catch {
    return;
  }
  if (runningJob()) void pump();
}

export function setViewingGame(id: string | null): void {
  viewing = id;
  if (id && notice?.gameId === id) notice = null;
  emit();
}

export function badgeState(): { job: AnalysisJob; done: boolean } | null {
  const j = runningJob();
  if (j && j.gameId !== viewing) return { job: j, done: false };
  return notice ? { job: notice, done: true } : null;
}

export function dismissNotice(): void {
  notice = null;
  emit();
}
