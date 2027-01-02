import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { SINGLE_TIP } from './SingleTip.tsx';
import type { ComponentChildren } from 'preact';
import {
  BOARD_SIZE,
  Board as BoardModel,
  createReview,
  favoritePositionId,
  getRule,
  matchOpeningLabel,
  movesFromString,
  movesToString,
  boardCode,
  reviewBack,
  reviewBranchPoint,
  reviewDepth,
  reviewEnd,
  reviewForward,
  reviewIsMain,
  reviewJump,
  reviewLeaves,
  reviewMoves,
  reviewPlay,
  reviewStart,
  toCoord,
  isAlternating,
  positionFromMoves,
  stoneToMove,
  wallsToString,
  type AnalysisPoint,
  type GameReport,
  type MovePoint,
  type OpeningLabel,
  type Point,
  type ReviewState,
  type RuleId,
  type Stone,
} from '@renju/core';
import { Board } from './Board.tsx';
import { OpeningBadge } from './OpeningBadge.tsx';
import { useSite } from '../site.ts';
import { track } from '../track.ts';
import { Presence } from './Presence.tsx';
import { analyzeHere, getEngineModeLabel, type AnalyzeProgress } from '../engine/analyze.ts';
import { canonicalPositionKey, transformAnalysisPoints } from '../engine/symmetry.ts';
import { KeyMoveBox, WinCurve } from './GameReview.tsx';
import { preloadWhenIdle } from '../engine/files.ts';

/** 本机单步分析对称缓存（旋转/镜像同一手顺直接复用，不上传服务器） */
const canonStepCache = new Map<
  string,
  { points: AnalysisPoint[]; strong: boolean; early?: boolean; stopped?: boolean; note?: string; engineMode?: string }
>();

const ANALYSIS_TIPS = [
  '正在分析，请不要关闭游戏。',
  '你可以先去做别的，分析好了会提醒你。',
  '点「退出分析」会停止并取消本次分析。',
  '支持多核多线程与大记忆表，算完可往深处多算一会儿。',
  '同一局面旋转或镜像后直接复用本机结果，不用重算。',
  '随时可点「暂停分析」，进度暂存本机稍后继续。',
  '单步 3 个推荐点可切换，点「后续变化」逐手推演。',
  '全程在你自己设备上计算，不占服务器也不用排队。',
];

/** 黑棋禁手点：复盘时照常标出，但不强制。walls 是禁点，size 是几路棋盘 */
export function forbiddenOf(moves: Point[], walls: readonly Point[] = [], size?: number): Point[] {
  if (moves.length % 2 === 1) return [];
  const board = new BoardModel(size);
  moves.forEach((m, i) => board.isEmpty(m.x, m.y) && board.place(m.x, m.y, i % 2 === 0 ? 'black' : 'white'));
  for (const w of walls) board.wall(w.x, w.y);
  const rule = getRule('renju');
  const out: Point[] = [];
  for (let y = 0; y < board.size; y++) for (let x = 0; x < board.size; x++) if (board.isEmpty(x, y) && rule.forbidden(board, x, y, 'black')) out.push({ x, y });
  return out;
}

const stonesOf = (moves: MovePoint[]) => positionFromMoves('freestyle', moves).stones;
/** 从 first 开始黑白交替的第 j 手 */
const alternate = (first: Stone, j: number): Stone => ((first === 'black') === (j % 2 === 0) ? 'black' : 'white');

const NO_WALLS: Point[] = [];

interface Props {
  /** 初始的着法树（载入对局时原局就是实战） */
  initial: ReviewState;
  rule: RuleId;
  /** 禁点：双方都不能下，AI 和禁手判断都当棋盘边缘 */
  walls?: Point[];
  /** 几路棋盘，默认 15 */
  size?: number;
  /** 正在摆禁点：点棋盘交给它，不落子 */
  onWall?: (p: Point) => void;
  /** 有原局时叫“实战”，空棋盘摆谱叫“主线” */
  hasGame: boolean;
  /** 标题栏右边的额外按钮（如“换一局”） */
  extra?: ComponentChildren;
  /** 实战里哪几手是机器人托管下的（下标从 0 起） */
  autoAt?: readonly boolean[];
  /** 有这个时“复制局面代码”换成“局面代码”弹窗，点确定按代码刷新局面；返回错误提示，成功返回空 */
  onCode?: (text: string) => Promise<string | void>;
  /** 默认显示手数（历史对局默认不显示） */
  numbers?: boolean;
  /** 显示“自动播放”（沿实战一手手往前走） */
  autoplay?: boolean;
  /** 叠在棋盘左下角的开局名角标（按当前局面识别，点开看介绍和开局知识库）；平衡开局等书里没有的传固定的一条 */
  openingLabel?: OpeningLabel | null;
  /** 棋盘上方一行的左边（规则）；右边留给“回实战”，出现时棋盘不移位 */
  lead?: ComponentChildren;
  /** 当前这条线（从第 1 手到这条线的最后一手）和停在第几手；同步网址、“去复盘”用 */
  onLine?: (line: Point[], at: number) => void;
  /** false：不显示 AI 分析（复盘推演页、历史对局不要） */
  analysis?: boolean;
  /** 放在“播放”前面的自定义按钮（如历史对局里替换原 AI 分析位置的“分享这局”） */
  beforePlay?: ComponentChildren;
  /** 放在“播放”后面的自定义按钮 */
  afterPlay?: ComponentChildren;
  /** 整盘分析模式（历史对局）：拖动条换成胜率曲线，多出关键手跳转和关键手说明框 */
  review?: ReviewMode | null;
  /** 复盘推演：开启「AI 分析」两选一底部弹窗（分析这一步 / 整盘分析） */
  onStartFullAnalysis?: () => void;
  /** 整盘分析不可用时的灰掉原因 */
  fullAnalysisDisabledReason?: string | null;
  /** 当前棋谱是否已有整盘分析结果 */
  hasFullAnalysis?: boolean;
  /** 当前棋谱整盘分析状态 */
  fullAnalysisStatus?: 'none' | 'done' | 'running' | 'paused' | 'failed';
  /** 当前棋谱整盘分析进度 0–1 */
  fullAnalysisProgress?: number;
  /** 整盘分析完成后，在复盘推演中切进/退出分析模式 */
  onEnterFullAnalysis?: () => void;
  onExitFullAnalysis?: () => void;
  onPauseFullAnalysis?: () => void;
  onResumeFullAnalysis?: () => void;
  /** 前进后退按钮中间的小工具（如复盘推演的 镜像/旋转/平移） */
  navCenter?: ComponentChildren;
  /** 前进后退行下面展开的工具选项 */
  afterNav?: ComponentChildren;
  /** 棋谱被改过后，提示对应原棋谱的分析 */
  analysisChanged?: { onBackToSnapshot: () => void; onReanalyze: () => void } | null;
}

export interface ReviewMode {
  report: GameReport;
  lines: Record<number, Point[]>;
  /** 还在算：已算完几个局面、共几个、整体进度 0–1 */
  running: { done: number; total: number; progress: number; failed: boolean; paused?: boolean } | null;
  /** 第 i 手是谁下的（组队时） */
  who: (i: number) => string | undefined;
  /** 关键手没有 AI 变化时现算 */
  fillLine: (i: number) => Promise<void>;
}

/** 分析结果：按节点缓存，翻回去还能看。saved：别人分析过、从服务器读的 */
type Result =
  | { status: 'running'; progress: AnalyzeProgress | null }
  | { status: 'done'; points: AnalysisPoint[]; strong: boolean; saved: boolean; early?: boolean; stopped?: boolean; note?: string; engineMode?: string }
  | { status: 'failed'; message: string };

/**
 * 棋盘 + 前进后退 + 拖动条 + AI 分析。
 * 历史对局（hasGame）：点一个和实战不同的点就进推演，右上角“回实战”；
 * 复盘推演页（没有原局）：只有一条线，点棋盘就改写后面的棋。
 */
export function StudyBoard({
  initial,
  rule,
  walls = NO_WALLS,
  size = BOARD_SIZE,
  onWall,
  hasGame,
  extra,
  autoAt,
  onCode,
  numbers = true,
  autoplay,
  openingLabel,
  lead,
  onLine,
  analysis = true,
  beforePlay,
  afterPlay,
  review,
  onStartFullAnalysis,
  fullAnalysisDisabledReason,
  hasFullAnalysis,
  fullAnalysisStatus,
  fullAnalysisProgress,
  onEnterFullAnalysis,
  onExitFullAnalysis,
  onPauseFullAnalysis,
  onResumeFullAnalysis,
  navCenter,
  afterNav,
  analysisChanged,
}: Props) {
  const site = useSite();
  const [tree, setTree] = useState(initial);
  const [codeOpen, setCodeOpen] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [showNumbers, setShowNumbers] = useState(numbers);
  const [playing, setPlaying] = useState(false);
  const [tipIdx, setTipIdx] = useState(0);
  const main = hasGame ? '实战' : '主线';
  useEffect(() => track('review'), []);

  const moves = useMemo(() => reviewMoves(tree), [tree]);
  const depth = reviewDepth(tree);
  const onMain = reviewIsMain(tree);
  const branchAt = onMain ? depth : reviewDepth(tree, reviewBranchPoint(tree));
  const leaves = reviewLeaves(tree);
  const marks = useMemo(() => (rule === 'renju' ? forbiddenOf(moves, walls, size) : []), [moves, rule, walls, size]);
  const placed = useMemo(() => stonesOf(moves), [moves]);
  const line = useMemo(() => reviewMoves(reviewEnd(tree)), [tree]);
  useEffect(() => onLine?.(line, depth), [line, depth]);
  // 后台预下载 AI 权重时，先下这个规则要用的
  useEffect(() => preloadWhenIdle(rule, site.web.features.enginePreloadMetered), [rule, site.web.features.enginePreloadMetered]);
  /** 拖动条：跳到这条线的第 n 手 */
  const goTo = (n: number) => act(n < depth ? reviewBack(tree, depth - n) : reviewForward(tree, n - depth));

  // ---------- AI 分析（在自己的手机上算；别人分析过的同一局面直接读服务器存的结果） ----------
  const analysisOn = site.bots.analysis && analysis && !review;
  const [results, setResults] = useState<Record<string, Result>>({});
  const [collapsedNodes, setCollapsedNodes] = useState<Set<number>>(() => new Set());
  // 换了一局：节点编号会重复，分析结果一起清掉
  useLayoutEffect(() => {
    setTree(initial);
    setResults({});
    setCollapsedNodes(new Set());
    setShowNumbers(numbers);
    setPlaying(false);
  }, [initial]);

  // 自动播放：沿实战每 0.8 秒往前一手，到头或进了推演就停
  useEffect(() => {
    if (!playing) return;
    const next = reviewForward(tree);
    if (!onMain || next.cursor === tree.cursor) return setPlaying(false);
    const t = window.setTimeout(() => setTree(next), 800);
    return () => window.clearTimeout(t);
  }, [playing, tree]);
  /** 手动操作棋盘时停掉自动播放 */
  const act = (next: ReviewState) => {
    setPlaying(false);
    setTree(next);
  };
  /** 回到实战：清掉自己摆的所有子，停在开始推演的那一手 */
  const backToMain = () => {
    const mainLine = reviewMoves(reviewJump(tree, leaves[0]!));
    const fresh = createReview(tree.gameId, mainLine);
    act(reviewBack(fresh, mainLine.length - branchAt));
  };
  /** 局面代码弹窗的“确定”（父组件没接管时）：从第一手起按代码摆，和实战一样的部分沿实战走，不同处自动成推演 */
  const applyCode = async (text: string): Promise<string | void> => {
    const rest = text.replace(/[a-o]\d{1,2}/gi, '').replace(/[\s,，;；、.。\-—>→]+/g, '');
    if (rest) return `有看不懂的内容：${rest.slice(0, 12)}。列是 a–o，行是 1–15`;
    let list: Point[];
    try {
      list = movesFromString(text);
    } catch {
      return '局面代码里有不认识的坐标，列是 a–o，行是 1–15';
    }
    let t: ReviewState | null = reviewStart(tree);
    for (const m of list) {
      t = t && reviewPlay(t, m);
      if (!t) return '局面代码里有重复的落点，检查一下';
    }
    act(t!);
  };
  const node = tree.cursor;
  // 分析结果按「规则 + 棋盘大小 + 节点 + 这一手的局面和禁点」存：局面变了（回到实战、改局面代码、动了禁点）就不会把旧局面的点显示在新局面上
  const resultKey = `${rule}|${size}|${node}|${movesToString(moves, size)}|${wallsToString(walls, size)}`;
  const res = results[resultKey];
  const abortRef = useRef<AbortController | null>(null);
  const stopAnalyze = () => {
    abortRef.current?.abort();
  };
  const analyze = async (again = false) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const at = node;
    setCollapsedNodes((prev) => {
      if (!prev.has(at)) return prev;
      const next = new Set(prev);
      next.delete(at);
      return next;
    });
    const put = (r: Result) => setResults((m) => ({ ...m, [resultKey]: r }));
    const ck = canonicalPositionKey(rule, moves, walls, size);
    put({ status: 'running', progress: null });
    if (!again) {
      const hit = canonStepCache.get(ck.key);
      if (hit) {
        put({ status: 'done', ...hit, points: transformAnalysisPoints(hit.points, ck.transform, true, size), saved: true });
        return;
      }
    }
    try {
      const a = await analyzeHere(
        rule,
        moves,
        { nodes: site.bots.analysisNodes, maxSeconds: site.bots.analysisMaxSeconds },
        (progress) => put({ status: 'running', progress }),
        ctrl.signal,
        site.bots.analysisNbest ?? 3,
        walls,
        size,
      );
      if (a.stopped && a.points.length === 0) {
        put({ status: 'failed', message: '已停止，还没算完第一层，可以点「单步分析」继续' });
        return;
      }
      put({ status: 'done', ...a, saved: false });
      if (a.strong && a.points.length > 0 && !a.stopped) {
        canonStepCache.set(ck.key, {
          points: transformAnalysisPoints(a.points, ck.transform, false, size),
          strong: a.strong,
          early: a.early,
          stopped: a.stopped,
          note: a.note,
          engineMode: a.engineMode,
        });
      }
    } catch (e) {
      const msg = e instanceof Error && e.message ? e.message : 'AI 引擎没有下载下来，检查网络后再点一次';
      put({ status: 'failed', message: msg });
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  };
  const toMove = stoneToMove(line, depth);
  const side = toMove === 'black' ? '黑' : '白';
  const pct = (w: number) => `${Math.round(w * 100)}%`;
  const verdict = (p: AnalysisPoint) => (p.mate !== undefined ? (p.mate > 0 ? `${side}必胜（${p.mate} 手内）` : `${side}必败`) : `${side}胜率 ${pct(p.winrate)}`);
  const done = res?.status === 'done' ? res : undefined;
  const isCollapsed = !!done && collapsedNodes.has(node);
  const visibleDone = done && !isCollapsed ? done : undefined;
  const toggleCollapse = () =>
    setCollapsedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(node)) next.delete(node);
      else next.add(node);
      return next;
    });
  const [selIdx, setSelIdx] = useState(0);
  const [pvBranch, setPvBranch] = useState<{ pv: Point[]; step: number; label: string } | null>(null);
  useEffect(() => {
    setSelIdx(0);
    setPvBranch(null);
  }, [node, done]);
  const activePoint = visibleDone?.points[selIdx] ?? visibleDone?.points[0];
  const running = res?.status === 'running' ? res : null;
  /** 还在算：每算完一层，棋盘和下面的列表就换成最新的候选点 */
  const livePoints = running?.progress?.kind === 'think' ? running.progress.points : undefined;
  const hintPoints = visibleDone?.points ?? livePoints;
  const hints =
    hintPoints && !pvBranch
      ? hintPoints.map((p, i) => ({ x: p.x, y: p.y, rank: i === selIdx ? 0 : i + 1, text: p.mate !== undefined ? (p.mate > 0 ? '胜' : '负') : pct(p.winrate).replace('%', '') }))
      : undefined;
  const pvAiLine = pvBranch
    ? pvBranch.pv.slice(0, pvBranch.step).map((p, j) => ({ x: p.x, y: p.y, stone: alternate(toMove, j), label: String(j + 1) }))
    : undefined;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setTick((x) => x + 1), 300);
    return () => window.clearInterval(t);
  }, [!!running]);
  const tipsActive = !!running || !!(review?.running && !review.running.paused && !review.running.failed);
  useEffect(() => {
    if (!tipsActive) return;
    const t = window.setInterval(() => setTipIdx((i) => (i + 1) % ANALYSIS_TIPS.length), 3800);
    return () => window.clearInterval(t);
  }, [tipsActive]);
  const progress = running?.progress;
  const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
  const maxSec = Math.max(1, site.bots.analysisMaxSeconds);
  const elapsedSec = progress?.kind === 'think' ? (Date.now() - progress.startedAt) / 1000 : 0;
  const runningPct = !progress
    ? 8
    : progress.kind === 'download'
      ? Math.max(4, Math.min(100, Math.round((progress.loaded / Math.max(1, progress.total)) * 100)))
      : progress.kind === 'init'
        ? 100
        : Math.max(6, Math.min(95, Math.round((elapsedSec / maxSec) * 100)));
  const runningText = !progress
    ? 'AI 正在准备…'
    : progress.kind === 'download'
      ? `正在下载 AI 引擎：${mb(progress.loaded)} / ${mb(progress.total)} MB（${runningPct}%）`
      : progress.kind === 'init'
        ? `AI 引擎已下载，正在启动（${getEngineModeLabel()}）…`
        : `AI 正在分析（${getEngineModeLabel()}）…${progress.depth > 0 ? ` 已算到第 ${progress.depth} 层，` : ' '}${Math.floor(elapsedSec)} / ${maxSec} 秒`;

  const atLast = reviewForward(tree).cursor === tree.cursor;

  // ---------- 整盘分析模式 ----------
  const keys = review && !review.running ? review.report.keys : [];
  const curKey = review && onMain ? (keys.find((k) => k.i + 1 === depth) ?? null) : null;
  const curLine = curKey ? review!.lines[curKey.i] : undefined;
  const [lineStep, setLineStep] = useState<number | null>(null);
  const [filling, setFilling] = useState(false);
  useEffect(() => setLineStep(null), [tree.cursor, !!review]);
  const prevKey = [...keys].reverse().find((k) => k.i + 1 < depth);
  const nextKey = keys.find((k) => k.i + 1 > depth);
  /** 在看 AI 变化：棋盘停在这一手之前，◀ ▶ 一步一步走变化，不能落子 */
  const showLine = curKey && curLine && lineStep !== null;
  /** 退一步：看 AI 变化、分支时在变化里退；已经在开头就没有 */
  const backOne = showLine
    ? lineStep > 0 ? () => setLineStep(lineStep - 1) : undefined
    : pvBranch
      ? pvBranch.step > 0 ? () => setPvBranch({ ...pvBranch, step: pvBranch.step - 1 }) : undefined
      : depth > 0 ? () => act(reviewBack(tree)) : undefined;
  const boardStones = showLine ? placed.slice(0, curKey.i) : placed;
  const aiLine = showLine
    ? curLine.slice(0, lineStep).map((p, j) => ({ x: p.x, y: p.y, stone: alternate(placed[curKey.i]!.stone, j), label: String(j + 1) }))
    : undefined;
  const ring = curKey ? moves[curKey.i] : null;
  const canAnalyzeHere = site.bots.analysis && moves.length > 0;
  const dims = useMemo(() => ({ w: size, h: size }), [size]);
  const bans = useMemo(() => walls.map((w) => ({ ...w, stone: 'both' as const })), [walls]);
  const back = pvBranch ? (
    <button class="btn btn-sm btn-primary study-back" onClick={() => setPvBranch(null)}>
      回{main}
    </button>
  ) : hasGame && !onMain ? (
    <button class="btn btn-sm btn-primary study-back" onClick={backToMain}>
      回{main}
    </button>
  ) : null;
  const reviewBox = !review ? null : !onMain ? (
    <div class="kb">
      <div class="row" style={{ gap: '6px' }}>
        <span class="small bold grow" style={{ color: '#d4570f' }}>推演中</span>
        {canAnalyzeHere ? (
          <button class="btn btn-sm" disabled={!!running || !!done} onClick={() => analyze()}>{running ? '分析中…' : done ? '已分析' : 'AI 分析'}</button>
        ) : null}
        {back}
      </div>
      <span class="tiny muted">
        {running
          ? runningText
          : res?.status === 'failed'
            ? res.message
            : done && done.points[0]
              ? `AI 最佳 ${toCoord(done.points[0], size)} · ${verdict(done.points[0])}`
              : '点棋盘接着摆；想看这个局面怎么下，点“AI 分析”'}
      </span>
    </div>
  ) : review.running ? (
    <div class="kb">
      <span class="small">
        {review.running.paused ? (
          <span class="bold" style={{ color: '#ea580c' }}>已暂停 · </span>
        ) : null}
        已分析 {Math.min(review.running.done, review.running.total - 1)} / {review.running.total - 1} 手 · {Math.round(review.running.progress * 100)}%
      </span>
      <div class="kb-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(review.running.progress * 100)}>
        <span style={{ width: `${review.running.progress * 100}%`, ...(review.running.paused ? { background: '#ea580c' } : {}) }} />
      </div>
      <span key={review.running.failed || review.running.paused ? 'status' : tipIdx} class="tiny muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', transition: 'opacity 0.25s ease' }}>
        {review.running.failed
          ? '分析中断了，点「继续分析」接着算'
          : review.running.paused
            ? '已暂停，可点「继续分析」或「退出分析」取消'
            : ANALYSIS_TIPS[tipIdx]}
      </span>
    </div>
  ) : (
    <KeyMoveBox
      size={size}
      km={curKey}
      curve={review.report.curve}
      depth={depth}
      move={curKey ? moves[curKey.i] : undefined}
      who={curKey ? review.who(curKey.i) : undefined}
      line={curLine}
      lineStep={lineStep}
      setLineStep={setLineStep}
      filling={filling}
      fillLine={() => {
        if (!curKey) return;
        setFilling(true);
        void review.fillLine(curKey.i).finally(() => setFilling(false));
      }}
      hasKeys={keys.length > 0}
      fav={false}
      onToggleFav={undefined}
    />
  );
  const jump = (k: { i: number } | undefined) => k && goTo(k.i + 1);

  return (
    <div class="stack study" style={{ gap: '8px' }}>
      {/* 棋盘上方一行：左边规则，右边“回实战”（只在有原局、摆了别的子时出现）；高度固定，棋盘不移位。
          没有这一行时（历史对局）“回实战”放在前进后退中间 */}
      {lead ? (
        <div class="study-top">
          {lead}
          <span class="grow" />
          {back}
        </div>
      ) : null}
      <div class="study-board">
      <Board size={dims} stones={boardStones} aiLine={pvBranch ? pvAiLine : aiLine} ring={ring} hideLastMark={!!curKey} showNumbers={showNumbers} marks={showLine || pvBranch ? undefined : marks} hints={hints} bans={bans} altFrom={onMain || !hasGame ? undefined : branchAt} onBack={backOne} onPick={(p) => {
        if (showLine) return;
        if (pvBranch) setPvBranch(null);
        if (onWall) {
          if (moves.some((m) => m.x === p.x && m.y === p.y)) return;
          // 后面的棋下在这一点：从那一手起去掉
          const later = line.findIndex((m) => m.x === p.x && m.y === p.y);
          if (later >= 0) act(reviewBack(createReview(tree.gameId, line.slice(0, later)), later - depth));
          return onWall(p);
        }
        if (walls.some((w) => w.x === p.x && w.y === p.y)) return;
        const next = reviewPlay(tree, p, size);
        if (!next) return;
        // 没有原局：后面的棋直接改写（不留分支）
        act(hasGame ? next : createReview(tree.gameId, reviewMoves(next)));
      }} />
      </div>
      {/* 棋盘底栏：左开局名 · 中手数/AI变化 · 右水印 */}
      <div class="study-meta">
        <div class="row" style={{ minWidth: 0 }}>
          {size === BOARD_SIZE ? <OpeningBadge label={openingLabel ?? matchOpeningLabel(placed, site.openingLabels)} moves={placed} rule={rule} /> : null}
        </div>
        <span class="small num study-meta-mid">
          {showLine ? (
            <span class="bold" style={{ color: '#1d4ed8' }}>
              AI 变化 {lineStep} / {curLine.length}
            </span>
          ) : pvBranch ? (
            <span class="bold" style={{ color: '#1d4ed8' }}>
              {pvBranch.label} {pvBranch.step} / {pvBranch.pv.length}
            </span>
          ) : (
            <>
              {depth} / {line.length}
              {onMain && autoAt?.[depth - 1] ? <span class="auto-tag">托管</span> : null}
            </>
          )}
        </span>
        <span class="board-mark">{site.texts.watermark}</span>
      </div>
      {/* 前进后退最常用：中间留给镜像/旋转/平移小工具（或回实战按钮） */}
      <div class={`study-nav${review ? ' review' : ''}${navCenter && !review && !showLine && !pvBranch ? ' has-tools' : ''}`}>
        {review ? (
          <button class="btn" disabled={!onMain || !prevKey || !!showLine} aria-label="上一个关键手" onClick={() => jump(prevKey)}>‹ 关键</button>
        ) : pvBranch ? (
          <button class="btn" disabled={pvBranch.step === 0} aria-label="回到分支开头" onClick={() => setPvBranch({ ...pvBranch, step: 0 })}>⏮</button>
        ) : (
          <button class="btn" disabled={depth === 0} aria-label="回到开头" onClick={() => act(reviewStart(tree))}>⏮</button>
        )}
        {showLine ? (
          <button class="btn big" disabled={!backOne} aria-label="变化后退一手" onClick={backOne}>◀</button>
        ) : pvBranch ? (
          <button class="btn big" disabled={!backOne} aria-label="分支后退一手" onClick={backOne}>◀</button>
        ) : (
          <button class="btn big" disabled={!backOne} aria-label="后退" onClick={backOne}>◀</button>
        )}
        <span class="grow" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 0 }}>
          {!lead && back && !review && !showLine ? (
            back
          ) : navCenter && !review && !showLine && !pvBranch ? (
            navCenter
          ) : null}
        </span>
        {showLine ? (
          <button class="btn big" disabled={lineStep >= curLine.length} aria-label="变化前进一手" onClick={() => setLineStep(lineStep + 1)}>▶</button>
        ) : pvBranch ? (
          <button class="btn big" disabled={pvBranch.step >= pvBranch.pv.length} aria-label="分支前进一手" onClick={() => setPvBranch({ ...pvBranch, step: pvBranch.step + 1 })}>▶</button>
        ) : (
          <button class="btn big" disabled={depth >= line.length} aria-label="前进" onClick={() => act(reviewForward(tree))}>▶</button>
        )}
        {review ? (
          <button class="btn" disabled={!onMain || !nextKey || !!showLine} aria-label="下一个关键手" onClick={() => jump(nextKey)}>关键 ›</button>
        ) : pvBranch ? (
          <button class="btn" disabled={pvBranch.step >= pvBranch.pv.length} aria-label="跳到分支结尾" onClick={() => setPvBranch({ ...pvBranch, step: pvBranch.pv.length })}>⏭</button>
        ) : (
          <button class="btn" disabled={depth >= line.length} aria-label="跳到结尾" onClick={() => act(reviewEnd(tree))}>⏭</button>
        )}
      </div>
      {!review && !showLine && !pvBranch ? afterNav : null}
      {review ? (
        <WinCurve curve={review.report.curve} keys={keys} depth={onMain ? depth : branchAt} gray={!onMain || !!showLine} onGo={(n) => (onMain && !showLine ? goTo(n) : undefined)} />
      ) : pvBranch ? (
        <input class="study-slider" type="range" min={0} max={pvBranch.pv.length} value={pvBranch.step} aria-label="拖动到分支第几手" disabled={pvBranch.pv.length === 0} onInput={(e) => setPvBranch({ ...pvBranch, step: Number((e.target as HTMLInputElement).value) })} />
      ) : (
        <input class="study-slider" type="range" min={0} max={line.length} value={depth} aria-label="拖动到第几手" disabled={line.length === 0} onInput={(e) => goTo(Number((e.target as HTMLInputElement).value))} />
      )}
      {reviewBox}

      {analysisChanged ? (
        <div class="card row" style={{ padding: '10px 12px', gap: '8px', flexWrap: 'wrap' }}>
          <span class="small muted grow">棋谱改过了，这份分析对应原来的棋谱</span>
          <button type="button" class="btn btn-sm" onClick={analysisChanged.onBackToSnapshot}>回到原棋谱</button>
          <button type="button" class="btn btn-sm btn-primary" onClick={analysisChanged.onReanalyze}>按现在的重新分析</button>
        </div>
      ) : null}

      {review && (onExitFullAnalysis || onStartFullAnalysis || onPauseFullAnalysis || onResumeFullAnalysis) ? (
        <div class="row" style={{ gap: '8px' }}>
          {onExitFullAnalysis ? (
            <button type="button" class="btn btn-sm grow" onClick={onExitFullAnalysis}>退出分析</button>
          ) : null}
          {review.running && !review.running.paused && !review.running.failed && onPauseFullAnalysis ? (
            <button type="button" class="btn btn-sm grow" onClick={onPauseFullAnalysis}>暂停分析</button>
          ) : null}
          {review.running && (review.running.paused || review.running.failed) && onResumeFullAnalysis ? (
            <button type="button" class="btn btn-sm btn-primary grow" onClick={onResumeFullAnalysis}>继续分析</button>
          ) : null}
          {!review.running && onStartFullAnalysis ? (
            <button type="button" class="btn btn-sm grow" onClick={() => setAiMenuOpen(true)}>重新分析</button>
          ) : null}
        </div>
      ) : null}

      {/* 功能按钮一行：图标 + 小字 */}
      <div class="study-acts">
        {beforePlay}
        {analysisOn ? (
          <IconAction
            label={running ? '分析中' : '单步分析'}
            title={done ? (isCollapsed ? '展开这一步的 AI 分析结果' : '收起这一步的 AI 分析结果') : moves.length === 0 && walls.length === 0 ? '摆几手棋后可以让 AI 分析' : 'AI 分析当前局面'}
            on={!!done && !isCollapsed}
            badge={!!done}
            disabled={!!running || (moves.length === 0 && walls.length === 0)}
            onClick={() => {
              if (done) toggleCollapse();
              else void analyze();
            }}
            icon={<AiIcon spin={!!running} />}
          />
        ) : null}
        {analysisOn && onStartFullAnalysis ? (() => {
          const st = fullAnalysisStatus ?? (hasFullAnalysis ? 'done' : 'none');
          const pctNum = Math.round((fullAnalysisProgress ?? 0) * 100);
          const badgeKind = st === 'paused' ? 'paused' : st === 'running' ? 'running' : undefined;
          const label = st === 'paused' ? `已暂停 ${pctNum}%` : st === 'running' ? `分析中 ${pctNum}%` : '整盘分析';
          const canEnter = st === 'done' || st === 'paused' || st === 'running' || st === 'failed';
          return (
            <IconAction
              label={label}
              title={
                fullAnalysisDisabledReason ??
                (st === 'done'
                  ? '查看整盘分析报告'
                  : st === 'paused'
                    ? `整盘分析已暂停（${pctNum}%），点此查看或继续`
                    : st === 'running'
                      ? `整盘分析中（${pctNum}%），点此查看进度`
                      : '分析整盘棋并生成报告')
              }
              on={!!review}
              badge={badgeKind}
              disabled={!canEnter && !!fullAnalysisDisabledReason}
              onClick={() => {
                if (canEnter && onEnterFullAnalysis) onEnterFullAnalysis();
                else setAiMenuOpen(true);
              }}
              icon={<AiIcon spin={st === 'running'} />}
            />
          );
        })() : null}
        {autoplay && onMain ? (
          <IconAction
            label={playing ? '暂停' : atLast ? '从头播' : '播放'}
            title="沿实战自动往前播"
            on={playing}
            disabled={!playing && atLast && depth === 0}
            onClick={() => {
              if (playing) return setPlaying(false);
              if (atLast) setTree(reviewStart(tree)); // 在最后一手：从头播
              setPlaying(true);
            }}
            icon={playing ? <PauseIcon /> : <PlayIcon />}
          />
        ) : null}
        <IconAction label="局面代码" title="查看、修改局面代码" disabled={!isAlternating(line)} onClick={() => setCodeOpen(true)} icon={<CodeIcon />} />
        {afterPlay}
        {extra}
      </div>
      {analysisOn && res ? (
        <div class="stack" style={{ gap: '6px' }}>
          {running ? (
            <div class="stack" style={{ gap: '4px' }} aria-live="polite">
              <div class="row" style={{ gap: '8px', alignItems: 'center' }}>
                <span class="small muted grow">{runningText}</span>
                <button
                  type="button"
                  class="chip btn-sm"
                  style={{ minHeight: '26px', padding: '0 10px', color: '#b42318', borderColor: 'rgba(180, 35, 24, 0.35)' }}
                  onClick={stopAnalyze}
                >
                  停止并返回结果
                </button>
              </div>
              <div class="kb-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={runningPct}>
                <span style={{ width: `${runningPct}%` }} />
              </div>
              {livePoints?.length ? (
                livePoints.map((p, i) => (
                  <div key={i} class="row small" style={{ gap: '8px', padding: '4px 6px', border: '1px solid transparent' }}>
                    <PointName p={p} i={i} size={size} />
                    <span class="grow">{verdict(p)}</span>
                  </div>
                ))
              ) : (
                <span key={tipIdx} class="tiny muted" style={{ opacity: 0.9, transition: 'opacity 0.25s ease' }}>
                  小贴士：{ANALYSIS_TIPS[tipIdx]}
                </span>
              )}
            </div>
          ) : null}
          {res?.status === 'failed' ? <span class="small" style={{ color: '#b42318' }}>{res.message}</span> : null}
          {done && !isCollapsed ? (
            <div class="stack" style={{ gap: '4px' }} aria-live="polite">
              {done.points.map((p, i) => {
                const active = i === selIdx;
                const label = pointLabel(i);
                return (
                  <div
                    key={i}
                    role="button"
                    tabIndex={0}
                    class="row small"
                    style={{
                      gap: '8px',
                      padding: '4px 6px',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      background: active ? 'rgba(29, 78, 216, 0.08)' : 'transparent',
                      border: active ? '1px solid rgba(29, 78, 216, 0.35)' : '1px solid transparent',
                    }}
                    onClick={() => {
                      setSelIdx(i);
                      if (pvBranch) {
                        if (p.pv.length > 1) setPvBranch({ pv: p.pv, step: 1, label: `${label} ${toCoord(p, size)}` });
                        else setPvBranch(null);
                      }
                    }}
                  >
                    <PointName p={p} i={i} size={size} active={active} />
                    <span class="grow">
                      {done.note ?? verdict(p)}
                      {done.early ? <span class="muted">（已确定）</span> : null}
                      {done.stopped ? <span class="muted">（已停止）</span> : null}
                    </span>
                    {p.pv.length > 1 ? (
                      <span class="tiny" style={{ color: active ? '#1d4ed8' : 'var(--muted)' }}>
                        {active ? '已选' : '查看'}
                      </span>
                    ) : null}
                  </div>
                );
              })}
              <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
                {activePoint && activePoint.pv.length > 1 ? (
                  <button
                    class={`chip btn-sm${pvBranch ? ' on' : ''}`}
                    style={{ minHeight: '30px' }}
                    aria-pressed={!!pvBranch}
                    onClick={() => {
                      if (pvBranch) setPvBranch(null);
                      else {
                        const label = `${pointLabel(selIdx)} ${toCoord(activePoint, size)}`;
                        setPvBranch({ pv: activePoint.pv, step: 1, label });
                      }
                    }}
                  >
                    {pvBranch ? `回${main}` : '后续变化'}
                  </button>
                ) : null}
                <span class="tiny muted grow">
                  {done.strong
                    ? `轮到${side}走 · 胜率是${side}方的${done.engineMode ? ` · ${done.engineMode}` : ''}${done.saved ? ' · 别人分析过的结果' : done.stopped ? ' · 可重新分析' : ''}`
                    : '这个规则或这台手机用不了 AI 引擎，这是简易估算，仅供参考'}
                  {done.engineMode === '单线程' ? <><br />{SINGLE_TIP}</> : null}
                </span>
                <button class="chip btn-sm" style={{ minHeight: '30px' }} onClick={() => analyze(true)}>
                  {/* 多线程版和原生引擎、记忆表一直留着，再算一轮会接着往深里算；单线程版停过就是从头算 */}
                  {done.strong && !done.saved && done.engineMode?.includes('多线程') ? '多算一会儿' : '重新分析'}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {!review ? <span class="tiny muted">{hasGame ? '在任意一手点棋盘就能推演，点“回实战”回来。' : '在任意一手点棋盘就能接着摆，后面的棋会改掉。'}</span> : null}
      <Presence show={codeOpen}>{() => <CodeDialog code={boardCode(moves, walls, size)} hint={onCode ? '按落子顺序写的坐标，比如 h8i9j10；不是 15 路就在开头写大小，比如 6x6;c3d4。' : undefined} onClose={() => setCodeOpen(false)} onOk={onCode ?? applyCode} />}</Presence>
      <Presence show={aiMenuOpen}>
        {() => {
          const estMinLow = Math.max(1, Math.round((line.length + 1) * 0.06));
          const estMinHigh = Math.max(estMinLow + 1, Math.ceil((line.length + 1) * 0.13));
          return (
            <div class="overlay" onClick={() => setAiMenuOpen(false)}>
              <div class="sheet" role="dialog" aria-modal="true" aria-label="确认整盘分析" onClick={(e) => e.stopPropagation()}>
                <span class="bold" style={{ fontSize: '16px' }}>确定要整盘分析吗？</span>
                <p class="small muted" style={{ margin: '6px 0 10px', lineHeight: 1.55 }}>
                  共 {line.length} 手，预计耗时约 <b>{estMinLow}–{estMinHigh} 分钟</b>（视设备性能而定）。<br />
                  分析期间<b>请不要关闭游戏/页面</b>，但可以在游戏内自由做其他操作，分析完成后会通知你。
                  {hasFullAnalysis ? <><br />重新分析期间若点右上角「×」取消，会保留上一次已保存的结果。</> : null}
                </p>
                <div class="row" style={{ gap: '8px' }}>
                  <button type="button" class="btn grow" onClick={() => setAiMenuOpen(false)}>取消</button>
                  <button
                    type="button"
                    class="btn btn-primary grow"
                    disabled={!!fullAnalysisDisabledReason}
                    onClick={() => {
                      setAiMenuOpen(false);
                      onStartFullAnalysis?.();
                    }}
                  >
                    确定开始分析
                  </button>
                </div>
              </div>
            </div>
          );
        }}
      </Presence>
    </div>
  );
}

/**
 * 局面代码弹窗：显示当前局面的代码，可以改（复盘推演、出题共用）；不给 onOk 就只能看和复制（看题）。
 * 全选、复制、粘贴、撤回（撤销上一次修改），确定后按代码刷新局面。
 */
export function CodeDialog({ code, hint = '按落子顺序写的坐标，比如 h8i9j10。', placeholder = 'h8i9j10…', onClose, onOk }: { code: string; hint?: string; placeholder?: string; onClose: () => void; onOk?: (text: string) => Promise<string | void> }) {
  const [text, setText] = useState(code);
  const [history, setHistory] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  // 连着打字算一次修改（停顿 1 秒以上、粘贴才另记一次），撤回时一次退一段
  const lastEdit = useRef(0);
  const change = (next: string, typing = false) => {
    if (next === text) return;
    const now = Date.now();
    if (!typing || now - lastEdit.current > 1000) setHistory((h) => [...h.slice(-50), text]);
    lastEdit.current = typing ? now : 0;
    setText(next);
    setMsg(null);
  };
  const selectAll = () => {
    area.current?.focus();
    area.current?.select();
  };
  const copy = async () => {
    if (!text.trim()) return setMsg({ text: '没有可复制的内容', bad: true });
    try {
      await navigator.clipboard.writeText(text);
      setMsg({ text: '已复制' });
    } catch {
      selectAll();
      setMsg({ text: '浏览器不让直接复制，已全选，长按或 Ctrl+C 复制', bad: true });
    }
  };
  const paste = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (!t) return setMsg({ text: '剪贴板是空的', bad: true });
      change(t);
    } catch {
      area.current?.focus();
      setMsg({ text: '浏览器不让直接读剪贴板，请长按输入框粘贴', bad: true });
    }
  };
  const undo = () => {
    const prev = history[history.length - 1];
    if (prev === undefined) return;
    setHistory((h) => h.slice(0, -1));
    lastEdit.current = 0;
    setText(prev);
    setMsg(null);
  };
  const ok = async () => {
    setBusy(true);
    const err = await onOk!(text.trim());
    setBusy(false);
    if (err) setMsg({ text: err, bad: true });
    else onClose();
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog" style={{ gap: '10px', width: 'min(420px, 92vw)', textAlign: 'left' }} role="dialog" aria-modal="true" aria-label="局面代码" onClick={(e) => e.stopPropagation()}>
        <div class="row">
          <span class="bold grow">局面代码</span>
          <button class="btn btn-sm" aria-label="关闭" onClick={onClose}>✕</button>
        </div>
        {onOk ? <span class="tiny muted">{hint}改完点“确定”，棋盘按代码重新摆。留空点确定就是清空棋盘。</span> : null}
        <textarea ref={area} class="input" rows={4} readOnly={!onOk} value={text} placeholder={placeholder} style={{ fontFamily: 'var(--mono, monospace)' }} onInput={(e) => change((e.target as HTMLTextAreaElement).value, true)} />
        {msg ? <span class="small" style={{ color: msg.bad ? '#b42318' : 'var(--ok)' }} aria-live="polite">{msg.text}</span> : null}
        <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
          <button class="btn btn-sm" onClick={selectAll}>全选</button>
          <button class="btn btn-sm" onClick={copy}>复制</button>
          {onOk ? (
            <>
              <button class="btn btn-sm" onClick={paste}>粘贴</button>
              <button class="btn btn-sm" disabled={!history.length} onClick={undo}>撤回</button>
              <span class="grow" />
              <button class="btn btn-sm btn-primary" disabled={busy} onClick={ok}>{busy ? '正在载入…' : '确定'}</button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const pointLabel = (i: number) => (i === 0 ? '最佳' : `候选 ${i}`);

/** 分析结果一行开头的「最佳 K8」「候选 1 J11」 */
function PointName({ p, i, size, active }: { p: Point; i: number; size: number; active?: boolean }) {
  return (
    <>
      <span class="bold" style={{ width: '40px', color: i === 0 ? 'var(--ok)' : active ? '#1d4ed8' : 'var(--muted)' }}>{pointLabel(i)}</span>
      <span class="bold num" style={{ width: '36px' }}>{toCoord(p, size)}</span>
    </>
  );
}

/** 复盘下面一行功能按钮里的一个：上面图标、下面小字；badge 支持绿色对号 / 橙色暂停 / 蓝色进行中 */
export function IconAction({ icon, label, title, onClick, disabled, on, badge }: { icon: ComponentChildren; label: string; title?: string; onClick: () => void; disabled?: boolean; on?: boolean; badge?: boolean | 'done' | 'paused' | 'running' }) {
  const kind = badge === true ? 'done' : badge || null;
  const badgeColor = kind === 'paused' ? '#ea580c' : kind === 'running' ? '#2563eb' : '#16a34a';
  const badgeText = kind === 'paused' ? '‖' : kind === 'running' ? '·' : '✓';
  return (
    <button class={`study-act${on ? ' on' : ''}`} style={{ position: 'relative' }} title={title ?? label} aria-label={title ?? label} disabled={disabled} onClick={onClick}>
      {kind ? (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: '3px',
            right: '5px',
            width: '14px',
            height: '14px',
            borderRadius: '999px',
            background: badgeColor,
            color: '#fff',
            fontSize: kind === 'paused' ? '9px' : '10px',
            fontWeight: 900,
            lineHeight: '14px',
            textAlign: 'center',
            boxShadow: '0 0 0 1.5px #fff',
          }}
        >
          {badgeText}
        </span>
      ) : null}
      <span class="study-act-icon" aria-hidden="true">{icon}</span>
      <span class="study-act-label">{label}</span>
    </button>
  );
}

const svg = (children: ComponentChildren) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    {children}
  </svg>
);
/** 圆圈里写 AI；分析中转圈 */
export const AiIcon = ({ spin }: { spin?: boolean }) =>
  svg(
    <>
      <circle cx="12" cy="12" r="10" stroke-dasharray={spin ? '40 23' : undefined} class={spin ? 'study-spin' : undefined} />
      <text x="12" y="16" text-anchor="middle" font-size="10" font-weight="800" fill="currentColor" stroke="none" font-family="system-ui, sans-serif">AI</text>
    </>,
  );
export const PlayIcon = () => svg(<><circle cx="12" cy="12" r="10" /><path d="M10 8.5v7l6-3.5z" fill="currentColor" /></>);
export const PauseIcon = () => svg(<><circle cx="12" cy="12" r="10" /><path d="M10 9v6M14 9v6" /></>);
export const CodeIcon = () => svg(<><path d="M8 7l-5 5 5 5" /><path d="M16 7l5 5-5 5" /><path d="M13.5 5l-3 14" /></>);
export const ShareIcon = () => svg(<><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="M8.2 10.8l7.6-4.5M8.2 13.2l7.6 4.5" /></>);
export const ReviewIcon = () => svg(<><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /><path d="M9 8h6M9 12h4" /></>);
export const TrashIcon = () => svg(<><path d="M4 7h16M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /></>);
export const EraserIcon = () => svg(<><path d="M4 14L14 4l6 6-10 10H8z" /><path d="M9 9l6 6M12 20h8" /></>);
export const SizeIcon = () => svg(<><rect x="3" y="3" width="18" height="18" /><path d="M9 3v18M15 3v18M3 9h18M3 15h18" /></>);
export const BanIcon = () => svg(<><circle cx="12" cy="12" r="9" /><path d="M5.8 5.8l12.4 12.4" /></>);
export const CameraIcon = () => svg(<><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.5" r="3.5" /></>);
