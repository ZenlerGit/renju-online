import { useEffect, useState } from 'preact/hooks';
import {
  gradeGame,
  lookupOpeningBook,
  MAX_LINE,
  packAnalysis,
  unpackAnalysis,
  type GameAnalysis,
  type GameAnalysisConfig,
  type Point,
  type RuleId,
  type ScanPoint,
  type SharedGame,
} from '@renju/core';
import type { Candidate } from '@renju/engine/browser';
import { engineCandidates, engineUsable, whenNoUrgent } from './analyze.ts';
import { loadOpeningBook } from '../openingBook.ts';

/**
 * 历史对局的整盘分析：在看棋的人自己的浏览器里算，挂在整个网页上，不跟着某个页面走：
 * 关掉这盘、回首页、进房间都接着算；每算完一个局面就记进本机，网页被系统关掉后再打开接着算。
 * 先把每个局面快扫一遍（N 手算 N+1 个局面），再挑出关键手深算 AI 变化；算完存到服务器，别人打开直接读。
 * 房间机器人要这台手机算棋时，算完当前这个局面就停下让它先算。
 */

export interface AnalysisJob {
  gameId: string;
  roomId: string;
  number: number;
  rule: RuleId;
  moves: Point[];
  /** 终局是连五（最后一个局面不用算） */
  five: boolean;
  /** 前几手不评（开局库里的手） */
  skip: number;
  cfg: GameAnalysisConfig;
  scan: (ScanPoint | null)[];
  lines: Record<number, Point[]>;
  /** 快扫完以后挑出来要深算的手 */
  deep: number[] | null;
  status: 'running' | 'done' | 'failed';
}

const STORE_KEY = 'renju.gameAnalysisJobs';
const jobs = new Map<string, AnalysisJob>();
/** 算完的（自己算的或从服务器读的） */
const results = new Map<string, GameAnalysis>();
const listeners = new Set<() => void>();
/** 正在看的那一盘（看着的时候右上角不显示小标） */
let viewing: string | null = null;
/** 算完了、但当时没在看的那盘：右上角提示“第 X 局分析好了” */
let notice: AnalysisJob | null = null;
const emit = () => listeners.forEach((f) => f());

function persist() {
  try {
    const open = [...jobs.values()].filter((j) => j.status === 'running');
    if (open.length) localStorage.setItem(STORE_KEY, JSON.stringify(open));
    else localStorage.removeItem(STORE_KEY);
  } catch {
    /* 本机存不了就不存，下次从头算 */
  }
}

/** 整盘分析的进度 0–1：快扫和深算按计算量加权 */
export function jobProgress(j: AnalysisJob): number {
  const total = j.moves.length + 1;
  const deepCount = j.deep?.length ?? j.cfg.keyMoves;
  const deepDone = j.deep ? j.deep.filter((i) => j.lines[i]).length : 0;
  const all = total * j.cfg.scanNodes + deepCount * j.cfg.deepNodes;
  return all > 0 ? Math.min(1, (j.scan.length * j.cfg.scanNodes + deepDone * j.cfg.deepNodes) / all) : 1;
}

const valueOf = (c: Candidate) => (c.mate !== undefined ? (c.mate > 0 ? 1 : 0) : c.winrate);

/** 一个局面快扫：最佳点和次优点 */
async function scanOne(j: AnalysisJob, k: number): Promise<ScanPoint | null> {
  if (k === j.moves.length && j.five) return null;
  const cs = await engineCandidates(j.rule, j.moves.slice(0, k), { nodes: j.cfg.scanNodes, maxSeconds: j.cfg.scanMaxSeconds, nbest: 2 });
  const best = cs[0];
  if (!best) throw new Error('引擎没有给出落点');
  const second = cs[1];
  return { x: best.move.x, y: best.move.y, w: best.winrate, ...(best.mate !== undefined ? { mate: best.mate } : {}), ...(second ? { w2: valueOf(second) } : {}) };
}

/** 从第 i 手之前的局面深算，返回双方最好的下法 */
async function deepLine(rule: RuleId, moves: readonly Point[], i: number, cfg: GameAnalysisConfig): Promise<Point[]> {
  const cs = await engineCandidates(rule, moves.slice(0, i), { nodes: cfg.deepNodes, maxSeconds: cfg.deepMaxSeconds, nbest: 1 });
  return cs[0] ? cs[0].pv.slice(0, MAX_LINE) : [];
}

let running = false;

/** 一个一个局面往下算，所有排队的盘都算完才停 */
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
          j.scan.push(await scanOne(j, j.scan.length));
        } else {
          j.deep ??= gradeGame(j.moves, j.scan, j.skip, j.cfg).keys.map((k) => k.i);
          const next = j.deep.find((i) => !j.lines[i]);
          if (next !== undefined) j.lines[next] = await deepLine(j.rule, j.moves, next, j.cfg);
          else {
            const a: GameAnalysis = { scan: j.scan, lines: j.lines, nodes: j.cfg.scanNodes };
            results.set(j.gameId, a);
            j.status = 'done';
            if (viewing !== j.gameId) notice = j;
            void upload(j.gameId, a);
          }
        }
      } catch {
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
  return fetch(`/api/games/${encodeURIComponent(gameId)}/analysis`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ analysis: packAnalysis(a) }),
  }).catch(() => undefined);
}

/** 前几手不评：至少前 3 手；有禁手对局按漱星阁开局库，书里有的第 4、5 手也不评；平衡开局的 5 手不评 */
export async function openingSkip(game: SharedGame): Promise<number> {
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

/** 这盘能不能整盘分析：规则有 Rapfi、这台手机跑得动 */
export function canAnalyzeGame(game: SharedGame): boolean {
  return game.moves.length > 0 && engineUsable(game.rule);
}

/** 开始整盘分析一盘棋；上次中途失败的接着算 */
export async function startGameAnalysis(game: SharedGame, cfg: GameAnalysisConfig): Promise<void> {
  const old = jobs.get(game.id);
  if (old?.status === 'running') return;
  if (old?.status === 'failed') {
    old.status = 'running';
    persist();
    emit();
    return void pump();
  }
  const skip = await openingSkip(game);
  results.delete(game.id);
  jobs.set(game.id, {
    gameId: game.id,
    roomId: game.roomId,
    number: game.number,
    rule: game.rule,
    moves: game.moves.map((m) => ({ x: m.x, y: m.y })),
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

/** 关键手的门槛在后台改过、新挑出来的关键手没有变化时，单独补算这一手，并把结果存回服务器 */
export async function fillLine(game: SharedGame, i: number, cfg: GameAnalysisConfig): Promise<void> {
  const a = results.get(game.id);
  if (!a || a.lines[i]) return;
  const line = await deepLine(game.rule, game.moves, i, cfg);
  if (!line.length) return;
  const next = { ...a, lines: { ...a.lines, [i]: line } };
  results.set(game.id, next);
  emit();
  void upload(game.id, next);
}

/** 打开一盘棋时：问服务器有没有别人分析过 */
export async function loadSavedAnalysis(game: SharedGame): Promise<void> {
  if (results.has(game.id) || jobs.get(game.id)?.status === 'running') return;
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
  /** 算完的结果 */
  result: GameAnalysis | null;
  /** 正在算（或失败了）的 */
  job: AnalysisJob | null;
}

export function analysisOf(gameId: string): GameAnalysisView {
  const job = jobs.get(gameId) ?? null;
  return { result: results.get(gameId) ?? null, job: job && job.status !== 'done' ? job : null };
}

/** 正在后台算的那一盘（右上角的小标用） */
export function runningJob(): AnalysisJob | null {
  return [...jobs.values()].find((j) => j.status === 'running') ?? null;
}

/** 组件里用：分析状态一变就重画 */
export function useGameAnalysis(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const f = () => setTick((t) => t + 1);
    listeners.add(f);
    return () => void listeners.delete(f);
  }, []);
  return tick;
}

/** 刷新页面或网页被系统关掉后：接着算上次没算完的 */
export function resumeGameAnalysis(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    for (const j of JSON.parse(raw) as AnalysisJob[]) if (j && j.status === 'running' && Array.isArray(j.scan)) jobs.set(j.gameId, j);
  } catch {
    return;
  }
  if (jobs.size) void pump();
}

export function setViewingGame(id: string | null): void {
  viewing = id;
  if (id && notice?.gameId === id) notice = null;
  emit();
}

/** 右上角小标要显示什么：后台在算的那盘（没在看它时），或刚算完的那盘 */
export function badgeState(): { job: AnalysisJob; done: boolean } | null {
  const j = runningJob();
  if (j && j.gameId !== viewing) return { job: j, done: false };
  return notice ? { job: notice, done: true } : null;
}

export function dismissNotice(): void {
  notice = null;
  emit();
}
