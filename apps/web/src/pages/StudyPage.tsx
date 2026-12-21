import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  createReview,
  gradeGame,
  movesFromString,
  movesToString,
  MY_GAME_TITLE_MAX,
  MY_GAMES_LIMIT,
  packAnalysis,
  reviewBack,
  reviewPlay,
  studyKey,
  unpackAnalysis,
  type MyGame,
  type Point,
  type ReviewState,
  type RuleId,
} from '@renju/core';
import { CameraIcon, IconAction, ShareIcon, StudyBoard, type ReviewMode } from '../components/Study.tsx';
import { Board } from '../components/Board.tsx';
import type { ImageReadResult } from '../recognize/index.ts';
import { useSite } from '../site.ts';
import '../gamepage.css';
import { Presence } from '../components/Presence.tsx';
import { HomeSettings } from '../components/Settings.tsx';
import { copyText, inWeChat } from '../components/Invite.tsx';
import { popIn } from '../flip.ts';
import { engineUsable } from '../engine/analyze.ts';
import {
  analysisOf,
  cancelGameAnalysis,
  jobProgress,
  loadSavedAnalysis,
  pauseGameAnalysis,
  putCachedAnalysis,
  resumePausedAnalysis,
  setViewingGame,
  startStudyAnalysis,
  useGameAnalysis,
} from '../engine/gameAnalysis.ts';
import {
  deleteAnalysisHistory,
  findAnalysisHistory,
  listAnalysisHistory,
  unpackEntryAnalysis,
  type SavedAnalysisEntry,
} from '../engine/analysisHistory.ts';
import { canonicalPositionKey } from '../engine/symmetry.ts';
import { AnalysisHistoryModal } from '../components/AnalysisHistoryModal.tsx';
import { myGames, StoreFullError } from '../store/index.ts';

type Loaded = { tree: ReviewState; rule: RuleId; title: string; numbers: boolean; source: MyGame['source'] };

function validMoves(moves: Point[]): boolean {
  let t: ReviewState | null = createReview(null, []);
  for (const m of moves) {
    t = t && reviewPlay(t, m);
    if (!t) return false;
  }
  return true;
}

const EMPTY = (rule: RuleId): Loaded => ({ tree: createReview(null, []), rule, title: '', numbers: true, source: 'manual' });

function fromUrl(): Loaded | null {
  const q = new URLSearchParams(location.search);
  const code = q.get('code');
  if (!code || !/^[a-o0-9]{2,700}$/i.test(code)) return null;
  try {
    const moves = movesFromString(code);
    if (!validMoves(moves)) return null;
    const rule: RuleId = q.get('rule') === 'freestyle' ? 'freestyle' : 'renju';
    const at = Number(q.get('at'));
    const tree = createReview(null, moves);
    return {
      tree: Number.isInteger(at) && at >= 0 && at < moves.length ? reviewBack(tree, moves.length - at) : tree,
      rule,
      title: '',
      numbers: true,
      source: 'share',
    };
  } catch {
    return null;
  }
}

const studyUrl = (line: Point[], at: number, rule: RuleId) =>
  line.length ? `/study?code=${movesToString(line).replace(/[^a-o0-9]/gi, '')}&rule=${rule}&at=${at}` : `/study?rule=${rule}`;

const WX_HINT_KEY = 'renju.studyWxHint';
const DRAFT_KEY = 'renju.studyDraft';
const firstUrl = location.pathname + location.search;

function loadDraft(): Loaded | null {
  try {
    if (new URLSearchParams(location.search).get('my')) return null;
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as { rule?: unknown; code?: unknown; at?: unknown };
    if (typeof d.code !== 'string' || !d.code) return null;
    const moves = movesFromString(d.code);
    if (!moves.length || !validMoves(moves)) return null;
    const rule: RuleId = d.rule === 'freestyle' ? 'freestyle' : 'renju';
    const tree = createReview(null, moves);
    const at = typeof d.at === 'number' && Number.isInteger(d.at) && d.at >= 0 && d.at < moves.length ? d.at : moves.length;
    return { tree: reviewBack(tree, moves.length - at), rule, title: '', numbers: true, source: 'manual' };
  } catch {
    return null;
  }
}

type Snapshot = { key: string; rule: RuleId; moves: Point[]; numbers: boolean };

function defaultTitle(source: MyGame['source'], count: number, title: string): string {
  const t = title.trim();
  if (t && !/^\d+ 手$/.test(t)) return t.slice(0, MY_GAME_TITLE_MAX);
  const prefix = source === 'image' ? '图片识谱' : source === 'code' ? '局面代码' : source === 'share' ? '分享局面' : '摆棋';
  return `${prefix} · ${count} 手`.slice(0, MY_GAME_TITLE_MAX);
}

export function StudyPage() {
  const site = useSite();
  const f = site.web.features;
  useGameAnalysis();

  const [loaded, setLoaded] = useState<Loaded>(() => fromUrl() ?? loadDraft() ?? EMPTY('renju'));
  const rule = loaded.rule;
  const [image, setImage] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const [cur, setCur] = useState<{ line: Point[]; at: number }>({ line: [], at: 0 });
  const currentMovesCode = useMemo(() => movesToString(cur.line), [cur.line]);
  const currentKey = useMemo(() => studyKey(rule, currentMovesCode), [rule, currentMovesCode]);

  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [reviewOn, setReviewOn] = useState(() => new URLSearchParams(location.search).get('analyze') === '1');

  const [savedGame, setSavedGame] = useState<MyGame | null>(null);
  const [saveDialog, setSaveDialog] = useState<{ title: string; isUpdate: boolean } | null>(null);
  const [saveBannerDismissedKey, setSaveBannerDismissedKey] = useState<string | null>(null);
  const prevJobRunningRef = useRef(false);

  // /study?my=<id> 打开已保存棋谱
  useEffect(() => {
    const myId = new URLSearchParams(location.search).get('my');
    if (!myId) return;
    void myGames.get(myId).then((g) => {
      if (!g) return;
      const moves = movesFromString(g.moves);
      if (!validMoves(moves)) return;
      setLoaded({
        tree: createReview(null, moves),
        rule: g.rule,
        title: g.title,
        numbers: true,
        source: g.source,
      });
      setSavedGame(g);
      if (g.analysis) {
        const unpacked = unpackAnalysis(g.rule, moves, g.analysis);
        if (unpacked) {
          putCachedAnalysis(g.id, unpacked);
          setSnapshot({ key: g.id, rule: g.rule, moves, numbers: true });
          setReviewOn(true);
        }
      }
    });
  }, []);

  const activeKey = snapshot?.key ?? currentKey;
  const av = analysisOf(activeKey);
  const currentAv = analysisOf(currentKey);
  const currentFullStatus: 'none' | 'done' | 'running' | 'paused' | 'failed' =
    currentAv.job?.status === 'running'
      ? 'running'
      : currentAv.job?.status === 'paused'
        ? 'paused'
        : currentAv.job?.status === 'failed'
          ? 'failed'
          : currentAv.result
            ? 'done'
            : 'none';
  const currentFullProgress = currentAv.job ? jobProgress(currentAv.job) : 0;
  const snapshotChanged = !!(snapshot && (snapshot.rule !== rule || movesToString(snapshot.moves) !== currentMovesCode));

  useEffect(() => {
    setViewingGame(reviewOn ? activeKey : currentKey);
    return () => setViewingGame(null);
  }, [reviewOn, activeKey, currentKey]);

  useEffect(() => {
    if (cur.line.length >= 5) {
      void loadSavedAnalysis({
        id: currentKey,
        rule,
        moves: cur.line.map((p, i) => ({ x: p.x, y: p.y, stone: i % 2 === 0 ? 'black' : 'white' })),
      });
    }
  }, [currentKey, rule, cur.line]);

  useEffect(() => {
    let alive = true;
    void myGames.get(currentKey).then((g) => {
      if (alive) setSavedGame(g);
    });
    return () => {
      alive = false;
    };
  }, [currentKey]);

  useEffect(() => {
    if (new URLSearchParams(location.search).get('analyze') === '1' && cur.line.length >= 5) {
      setSnapshot((old) => old ?? { key: currentKey, rule, moves: cur.line.map((m) => ({ ...m })), numbers: loaded.numbers });
      setReviewOn(true);
    }
  }, [cur.line.length >= 5]);

  // 检测整盘分析刚算完 -> 提示是否存到我的棋谱
  const isJobRunningNow = !!av.job && av.job.status === 'running';
  const showSavePrompt =
    !isJobRunningNow &&
    prevJobRunningRef.current &&
    !!av.result &&
    !snapshotChanged &&
    saveBannerDismissedKey !== activeKey &&
    (!savedGame || !savedGame.analysis);
  const [savePromptOpen, setSavePromptOpen] = useState(false);
  useEffect(() => {
    if (showSavePrompt) setSavePromptOpen(true);
    prevJobRunningRef.current = isJobRunningNow;
  }, [showSavePrompt, isJobRunningNow]);

  const applyCode = async (text: string): Promise<string | void> => {
    if (!text) {
      setLoaded(EMPTY(rule));
      setSnapshot(null);
      setReviewOn(false);
      return;
    }
    const rest = text.replace(/[a-o]\d{1,2}/gi, '').replace(/[\s,，;；、.。\-—>→]+/g, '');
    if (rest) return `有看不懂的内容：${rest.slice(0, 12)}。列是 a–o，行是 1–15`;
    let moves: Point[];
    try {
      moves = movesFromString(text);
    } catch {
      return '局面代码里有不认识的坐标，列是 a–o，行是 1–15';
    }
    if (!moves.length) return '没读到坐标，局面代码长这样：h8i9j10';
    if (!validMoves(moves)) return '局面代码里有重复的落点，检查一下';
    setSnapshot(null);
    setReviewOn(false);
    setLoaded({ tree: createReview(null, moves), rule, title: `${moves.length} 手`, numbers: true, source: 'code' });
  };

  useEffect(() => {
    if (!new URLSearchParams(location.search).get('my')) {
      history.replaceState(null, '', studyUrl(cur.line, cur.at, rule));
      try {
        if (cur.line.length > 0) {
          localStorage.setItem(DRAFT_KEY, JSON.stringify({ rule, code: movesToString(cur.line), at: cur.at }));
        } else {
          localStorage.removeItem(DRAFT_KEY);
        }
      } catch {
        /* 存不上就算了 */
      }
    }
  }, [cur, rule]);

  const titleEl = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    try {
      if (sessionStorage.getItem('renju.studyArrive')) {
        sessionStorage.removeItem('renju.studyArrive');
        const page = titleEl.current?.closest('.page') ?? document.querySelector('main') ?? document.body.firstElementChild;
        popIn(page, { dy: 0, scale: 1, ms: 320 });
      }
    } catch {}
  }, []);

  const [note, setNote] = useState('');
  const say = (t: string) => {
    setNote(t);
    window.setTimeout(() => setNote(''), 2500);
  };
  useEffect(() => {
    try {
      if (sessionStorage.getItem(WX_HINT_KEY)) {
        sessionStorage.removeItem(WX_HINT_KEY);
        say('点右上角 ··· 发送给朋友');
      }
    } catch {}
  }, []);
  const share = async () => {
    const path = studyUrl(cur.line, cur.at, rule);
    const url = location.origin + path;
    const title = `五子棋 · 复盘推演（${cur.line.length} 手）`;
    if (inWeChat()) {
      if (path === firstUrl) return say('点右上角 ··· 发送给朋友');
      try {
        sessionStorage.setItem(WX_HINT_KEY, '1');
      } catch {}
      location.href = path;
      return;
    }
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text: title, url });
        return;
      } catch (e) {
        if ((e as DOMException)?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(`${title}\n${url}`);
    say(ok ? '局面链接已复制，去粘贴给朋友吧' : '复制失败，请稍后再试');
  };

  const fullAnalysisDisabledReason = !loaded.numbers
    ? '这张图没读出手数，只能分析当前局面。带手数的棋谱截图才能整盘分析。'
    : cur.line.length < 5
      ? '至少下 5 手才能整盘分析'
      : !engineUsable(rule)
        ? '这台设备用不了 AI 引擎'
        : null;

  const startFull = async (movesOverride?: Point[]) => {
    const targetMoves = (movesOverride ?? cur.line).map((m) => ({ x: m.x, y: m.y }));
    const key = await startStudyAnalysis(rule, targetMoves, site.bots.gameAnalysis);
    setSnapshot({ key, rule, moves: targetMoves, numbers: loaded.numbers });
    setReviewOn(true);
  };

  const reviewMode: ReviewMode | null = useMemo(() => {
    if (!reviewOn || snapshotChanged || !snapshot) return null;
    if (av.job) {
      return {
        report: { keys: [], curve: [], counts: { blunder: 0, mistake: 0, dubious: 0, good: 0 } },
        lines: {},
        running: {
          done: av.job.scan.length,
          total: av.job.moves.length + 1,
          progress: jobProgress(av.job),
          failed: av.job.status === 'failed',
          paused: av.job.status === 'paused',
        },
        who: () => undefined,
        fillLine: async () => undefined,
      };
    }
    if (!av.result) return null;
    return {
      report: gradeGame(snapshot.moves, av.result.scan, Math.min(3, snapshot.moves.length), site.bots.gameAnalysis),
      lines: av.result.lines,
      running: null,
      who: () => undefined,
      fillLine: async () => undefined,
    };
  }, [reviewOn, snapshotChanged, snapshot, av.job, av.result, site.bots.gameAnalysis]);

  const doSaveGame = async (titleInput: string) => {
    const now = Date.now();
    const title = titleInput.trim().slice(0, MY_GAME_TITLE_MAX) || defaultTitle(loaded.source, cur.line.length, loaded.title);
    const analysisPacked = currentAv.result ? packAnalysis(currentAv.result) : undefined;
    const item: MyGame = {
      id: currentKey,
      v: 1,
      title,
      rule,
      moves: currentMovesCode,
      source: savedGame?.source ?? loaded.source,
      ...(analysisPacked ? { analysis: analysisPacked } : {}),
      savedAt: savedGame?.savedAt ?? now,
      updatedAt: now,
    };
    try {
      await myGames.put(item);
      setSavedGame(item);
      setSaveDialog(null);
      setSavePromptOpen(false);
      say(savedGame ? '已更新到我的棋谱' : '已存到我的棋谱');
    } catch (e) {
      if (e instanceof StoreFullError) {
        say(`我的棋谱满了（${MY_GAMES_LIMIT} 份），先删掉几份再存`);
      } else {
        say('保存失败，请稍后再试');
      }
    }
  };

  const [transformMenu, setTransformMenu] = useState<'rotate' | 'shift' | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<SavedAnalysisEntry[]>([]);
  const refreshHistory = async () => {
    setHistoryEntries(await listAnalysisHistory());
  };
  useEffect(() => {
    void refreshHistory();
  }, [currentKey, isJobRunningNow]);

  const visibleMoves = useMemo(() => cur.line.slice(0, cur.at), [cur.line, cur.at]);
  const currentCanonId = useMemo(
    () => (visibleMoves.length > 0 ? canonicalPositionKey(rule, visibleMoves).key : null),
    [rule, visibleMoves],
  );
  const historyHit = useMemo(
    () => !!currentCanonId && historyEntries.some((e) => e.id === currentCanonId),
    [currentCanonId, historyEntries],
  );

  const canShift = useMemo(() => {
    let minX = 14, maxX = 0, minY = 14, maxY = 0;
    for (const m of cur.line) {
      if (m.x < minX) minX = m.x;
      if (m.x > maxX) maxX = m.x;
      if (m.y < minY) minY = m.y;
      if (m.y > maxY) maxY = m.y;
    }
    return {
      up: cur.line.length > 0 && minY > 0,
      down: cur.line.length > 0 && maxY < 14,
      left: cur.line.length > 0 && minX > 0,
      right: cur.line.length > 0 && maxX < 14,
    };
  }, [cur.line]);

  const applyTransform = (fn: (p: Point) => Point) => {
    if (!cur.line.length) return;
    const moved = cur.line.map((m) => fn(m));
    if (moved.some((m) => m.x < 0 || m.x > 14 || m.y < 0 || m.y > 14)) return;
    const tree = createReview(null, moved);
    const back = Math.max(0, moved.length - cur.at);
    setSnapshot(null);
    setReviewOn(false);
    setLoaded((l) => ({ ...l, tree: reviewBack(tree, back) }));
  };

  const openHistoryEntry = (entry: SavedAnalysisEntry, isCurrentMatch: boolean) => {
    setHistoryOpen(false);
    if (isCurrentMatch && visibleMoves.length > 0) {
      const targetMoves = visibleMoves.map((m) => ({ ...m }));
      const key = studyKey(rule, movesToString(targetMoves));
      void findAnalysisHistory(rule, targetMoves).then((hit) => {
        if (!hit) return;
        putCachedAnalysis(key, hit.analysis);
        setSnapshot({ key, rule, moves: targetMoves, numbers: loaded.numbers });
        setReviewOn(true);
      });
      return;
    }
    const unpacked = unpackEntryAnalysis(entry);
    if (!unpacked) return say('这份记录已损坏，无法打开');
    const key = studyKey(entry.rule, entry.code);
    putCachedAnalysis(key, unpacked.analysis);
    setLoaded({
      tree: createReview(null, unpacked.moves),
      rule: entry.rule,
      title: `${unpacked.moves.length} 手`,
      numbers: true,
      source: 'manual',
    });
    setSnapshot({ key, rule: entry.rule, moves: unpacked.moves, numbers: true });
    setReviewOn(true);
  };

  const canUpdateAnalysis = !!(savedGame && currentAv.result && !savedGame.analysis);
  const saveButtonLabel = !savedGame
    ? '存到我的棋谱'
    : canUpdateAnalysis
      ? '更新我的棋谱'
      : '已存到我的棋谱';

  return (
    <div class="page gp-page">
      <div class="topbar gp-topbar">
        <a class="gp-brand bold" href="/practice">‹ 练习</a>
        <span ref={titleEl} class="grow bold gp-topbar-title">复盘推演</span>
        <div class="gp-topbar-actions">
          <HomeSettings />
          <button type="button" class="icon-btn gp-share-btn" aria-label="分享当前局面" title="分享当前局面" onClick={() => void share()}>
            <ShareIcon />
          </button>
        </div>
      </div>
      {note ? <div class="toast" role="status">{note}</div> : null}

      {!f.study ? (
        <div class="gp-empty stack">
          <span class="bold">复盘推演暂未开放</span>
          <a class="btn btn-primary" href="/practice">回到练习</a>
        </div>
      ) : (
        <div class="gp-controls">
          <StudyBoard
            initial={loaded.tree}
            rule={rule}
            hasGame={false}
            numbers={loaded.numbers}
            onCode={f.studyCode ? applyCode : undefined}
            onLine={(line, at) => setCur({ line, at })}
            analysis
            review={reviewMode}
            hasFullAnalysis={!!currentAv.result}
            fullAnalysisStatus={currentFullStatus}
            fullAnalysisProgress={currentFullProgress}
            fullAnalysisDisabledReason={fullAnalysisDisabledReason}
            onStartFullAnalysis={() => void startFull()}
            onEnterFullAnalysis={() => {
              setSnapshot({ key: currentKey, rule, moves: cur.line.map((m) => ({ ...m })), numbers: loaded.numbers });
              setReviewOn(true);
            }}
            onExitFullAnalysis={() => {
              if (av.job) cancelGameAnalysis(activeKey);
              setSnapshot(null);
              setReviewOn(false);
            }}
            onPauseFullAnalysis={() => pauseGameAnalysis(activeKey)}
            onResumeFullAnalysis={() => resumePausedAnalysis(activeKey)}
            navCenter={
              <div class="study-tools-mid">
                <button
                  type="button"
                  class="study-tool-btn"
                  disabled={cur.line.length === 0}
                  title="左右镜像翻转"
                  onClick={() => applyTransform((p) => ({ x: 14 - p.x, y: p.y }))}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 3v18" />
                    <path d="M8 7l-4 5 4 5V7z" />
                    <path d="M16 7l4 5-4 5V7z" />
                  </svg>
                  <span>镜像</span>
                </button>
                <button
                  type="button"
                  class={`study-tool-btn${transformMenu === 'rotate' ? ' on' : ''}`}
                  disabled={cur.line.length === 0}
                  title="旋转棋盘"
                  onClick={() => setTransformMenu((m) => (m === 'rotate' ? null : 'rotate'))}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <path d="M21 3v6h-6" />
                  </svg>
                  <span>旋转</span>
                </button>
                <button
                  type="button"
                  class={`study-tool-btn${transformMenu === 'shift' ? ' on' : ''}`}
                  disabled={cur.line.length === 0}
                  title="平移棋盘"
                  onClick={() => setTransformMenu((m) => (m === 'shift' ? null : 'shift'))}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 2v20M2 12h20" />
                    <path d="M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3" />
                  </svg>
                  <span>平移</span>
                </button>
              </div>
            }
            afterNav={
              cur.line.length > 0 && transformMenu === 'rotate' ? (
                <div class="row" style={{ gap: '8px' }}>
                  <button type="button" class="btn btn-sm grow" onClick={() => applyTransform((p) => ({ x: p.y, y: 14 - p.x }))}>
                    ↺ 左转 90°
                  </button>
                  <button type="button" class="btn btn-sm grow" onClick={() => applyTransform((p) => ({ x: 14 - p.y, y: p.x }))}>
                    ↻ 右转 90°
                  </button>
                </div>
              ) : cur.line.length > 0 && transformMenu === 'shift' ? (
                <div class="row" style={{ gap: '6px' }}>
                  <button type="button" class="btn btn-sm grow" disabled={!canShift.up} onClick={() => applyTransform((p) => ({ x: p.x, y: p.y - 1 }))}>
                    ↑ 上
                  </button>
                  <button type="button" class="btn btn-sm grow" disabled={!canShift.down} onClick={() => applyTransform((p) => ({ x: p.x, y: p.y + 1 }))}>
                    ↓ 下
                  </button>
                  <button type="button" class="btn btn-sm grow" disabled={!canShift.left} onClick={() => applyTransform((p) => ({ x: p.x - 1, y: p.y }))}>
                    ← 左
                  </button>
                  <button type="button" class="btn btn-sm grow" disabled={!canShift.right} onClick={() => applyTransform((p) => ({ x: p.x + 1, y: p.y }))}>
                    → 右
                  </button>
                </div>
              ) : null
            }
            analysisChanged={
              reviewOn && snapshot && snapshotChanged && (av.result || av.job)
                ? {
                    onBackToSnapshot: () => {
                      setLoaded({
                        tree: createReview(null, snapshot.moves),
                        rule: snapshot.rule,
                        title: `${snapshot.moves.length} 手`,
                        numbers: snapshot.numbers,
                        source: loaded.source,
                      });
                      setReviewOn(true);
                    },
                    onReanalyze: () => void startFull(),
                  }
                : null
            }
            lead={
              <>
                {(['freestyle', 'renju'] as const).map((r) => (
                  <button
                    key={r}
                    class={`chip btn-sm${rule === r ? ' on' : ''}`}
                    aria-pressed={rule === r}
                    onClick={() => setLoaded((l) => ({ ...l, rule: r }))}
                  >
                    {r === 'renju' ? '有禁手' : '无禁手'}
                  </button>
                ))}
                {loaded.title ? <span class="tiny muted study-title">{loaded.title}</span> : null}
              </>
            }
            extra={
              f.studyImage ? (
                <>
                  <IconAction label="图片识谱" title="从截图或照片导入棋局" onClick={() => fileInput.current?.click()} icon={<CameraIcon />} />
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const el = e.target as HTMLInputElement;
                      const file = el.files?.[0];
                      el.value = '';
                      if (file) setImage(file);
                    }}
                  />
                </>
              ) : null
            }
          />

          <div class="row" style={{ gap: '8px', marginTop: '10px' }}>
            {cur.line.length > 0 ? (
              <button
                type="button"
                class="btn grow"
                disabled={!!savedGame && !canUpdateAnalysis}
                onClick={() =>
                  setSaveDialog({
                    title: savedGame?.title ?? defaultTitle(loaded.source, cur.line.length, loaded.title),
                    isUpdate: !!savedGame,
                  })
                }
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
                  <path d="M6 4h12v16l-6-4-6 4z" />
                </svg>
                <span>{saveButtonLabel}</span>
              </button>
            ) : null}
            <button
              type="button"
              class="btn grow"
              style={{ position: 'relative' }}
              onClick={() => {
                void refreshHistory().then(() => setHistoryOpen(true));
              }}
            >
              <span>我分析过的{historyEntries.length > 0 ? `（${historyEntries.length}）` : ''}</span>
              {historyHit ? (
                <span
                  aria-label="当前局面有分析记录"
                  style={{
                    marginLeft: '6px',
                    padding: '1px 6px',
                    borderRadius: '999px',
                    background: 'rgba(22, 163, 74, 0.14)',
                    color: '#15803d',
                    fontSize: '11px',
                    fontWeight: 700,
                    lineHeight: '16px',
                  }}
                >
                  有记录
                </span>
              ) : null}
            </button>
          </div>
          <Presence show={historyOpen}>
            {() => (
              <AnalysisHistoryModal
                entries={historyEntries}
                currentCanonId={currentCanonId}
                onSelect={openHistoryEntry}
                onDelete={(id) => {
                  void deleteAnalysisHistory(id).then(() => refreshHistory());
                }}
                onClose={() => setHistoryOpen(false)}
              />
            )}
          </Presence>

          <Presence show={!!saveDialog}>
            {() =>
              saveDialog ? (
                <div class="overlay" onClick={() => setSaveDialog(null)}>
                  <form
                    class="dialog"
                    role="dialog"
                    aria-modal="true"
                    aria-label={saveDialog.isUpdate ? '更新我的棋谱' : '存到我的棋谱'}
                    onClick={(e) => e.stopPropagation()}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void doSaveGame(saveDialog.title);
                    }}
                  >
                    <span class="bold" style={{ fontSize: '16px' }}>
                      {saveDialog.isUpdate ? '更新这份棋谱？' : '存到我的棋谱？'}
                    </span>
                    <input
                      class="input"
                      maxLength={MY_GAME_TITLE_MAX}
                      autoFocus
                      value={saveDialog.title}
                      onInput={(e) => setSaveDialog({ ...saveDialog, title: (e.currentTarget as HTMLInputElement).value })}
                    />
                    <span class="tiny muted">
                      {cur.line.length} 手 · {rule === 'renju' ? '有禁手' : '无禁手'}
                      {currentAv.result ? ' · 带整盘分析' : ''}
                    </span>
                    <div class="row" style={{ gap: '8px' }}>
                      <button type="button" class="btn grow" onClick={() => setSaveDialog(null)}>取消</button>
                      <button type="submit" class="btn btn-primary grow">存</button>
                    </div>
                  </form>
                </div>
              ) : null
            }
          </Presence>

          <Presence show={savePromptOpen}>
            {() => (
              <div class="overlay" onClick={() => (setSaveBannerDismissedKey(activeKey), setSavePromptOpen(false))}>
                <div class="sheet" role="dialog" aria-modal="true" aria-label="保存分析" onClick={(e) => e.stopPropagation()}>
                  <span class="bold" style={{ fontSize: '15px' }}>分析好了，存到我的棋谱吗？</span>
                  <div class="row" style={{ gap: '8px' }}>
                    <button
                      type="button"
                      class="btn grow"
                      onClick={() => {
                        setSaveBannerDismissedKey(activeKey);
                        setSavePromptOpen(false);
                      }}
                    >
                      不用
                    </button>
                    <button
                      type="button"
                      class="btn btn-primary grow"
                      onClick={() => void doSaveGame(savedGame?.title ?? defaultTitle(loaded.source, cur.line.length, loaded.title))}
                    >
                      存
                    </button>
                  </div>
                </div>
              </div>
            )}
          </Presence>

          <Presence show={!!image}>
            {() =>
              image && (
                <ImageDialog
                  file={image}
                  onRetry={() => fileInput.current?.click()}
                  onClose={() => setImage(null)}
                  onImport={(moves, title, noOrder) => {
                    setSnapshot(null);
                    setReviewOn(false);
                    setLoaded({ tree: createReview(null, moves), rule, title, numbers: !noOrder, source: 'image' });
                    setImage(null);
                  }}
                />
              )
            }
          </Presence>
        </div>
      )}
    </div>
  );
}

function ImageDialog({
  file,
  onRetry,
  onClose,
  onImport,
}: {
  file: File;
  onRetry: () => void;
  onClose: () => void;
  onImport: (moves: Point[], title: string, fakeOrder?: boolean) => void;
}) {
  const [res, setRes] = useState<ImageReadResult | null>(null);
  const [err, setErr] = useState('');
  const [url, setUrl] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    setRes(null);
    setErr('');
    let alive = true;
    const t = window.setTimeout(async () => {
      try {
        const m = await import('../recognize/index.ts');
        const r = await m.readBoardImage(file);
        if (!alive) return;
        if (r.stones.length < 2) setErr('没在图里找到棋子。请用包含整个棋盘的截图或照片，尽量拍正、拍清楚。');
        else setRes(r);
      } catch (e) {
        if (alive) setErr(e instanceof Error && e.message ? `识别失败：${e.message}` : '识别失败，换一张图试试');
      }
    }, 60);
    return () => {
      alive = false;
      window.clearTimeout(t);
      URL.revokeObjectURL(u);
    };
  }, [file]);

  const fake = res && !res.moves && res.balanced ? fakeOrder(res) : null;
  return (
    <div class="overlay" onClick={onClose}>
      <div
        class="dialog"
        style={{ gap: '10px', width: 'min(520px, 94vw)', textAlign: 'left', maxHeight: '92dvh', overflowY: 'auto' }}
        role="dialog"
        aria-modal="true"
        aria-label="图片识谱"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="row">
          <span class="bold grow">图片识谱</span>
          <button class="btn btn-sm" aria-label="关闭" onClick={onClose}>✕</button>
        </div>
        {!res && !err ? (
          <div class="stack" style={{ gap: '8px', alignItems: 'center', padding: '12px 0' }} aria-live="polite">
            {url ? <img src={url} alt="" style={{ maxWidth: '100%', maxHeight: '220px', borderRadius: '8px', opacity: 0.6 }} /> : null}
            <span class="bold">正在识别…</span>
            <span class="tiny muted">一般要几秒，期间页面可能会卡一下</span>
          </div>
        ) : null}
        {err ? (
          <>
            <span class="small" style={{ color: '#b42318' }}>{err}</span>
            <div class="row" style={{ gap: '6px' }}>
              <span class="grow" />
              <button class="btn btn-sm" onClick={onClose}>取消</button>
              <button class="btn btn-sm btn-primary" onClick={onRetry}>换一张图</button>
            </div>
          </>
        ) : null}
        {res ? (
          <>
            <span class="tiny muted">左边是原图，右边是认出来的棋盘。对照一下，没问题再导入；导入后可以在棋盘上接着摆。</span>
            <div class="row" style={{ gap: '8px', alignItems: 'flex-start' }}>
              <img src={url} alt="原图" style={{ width: '50%', minWidth: 0, borderRadius: '6px', objectFit: 'contain' }} />
              <div style={{ width: '50%', minWidth: 0 }}>
                <Board stones={res.moves ? res.moves.map((m, i) => ({ ...m, stone: i % 2 === 0 ? 'black' : 'white' })) : res.stones} showNumbers={!!res.moves} />
              </div>
            </div>
            <span class="small">{res.note}</span>
            {!res.moves && !res.balanced ? (
              <span class="small" style={{ color: '#b42318' }}>黑白子数对不上，摆不成黑白轮流下出来的局面。可能有子认错了，换一张更清楚的图试试。</span>
            ) : null}
            {fake ? <span class="tiny muted">没有手序，会按“黑白轮流”随便排一个顺序摆出这个局面：局面是对的，手数不是真的。</span> : null}
            <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
              <button class="btn btn-sm" onClick={onRetry}>换一张图</button>
              <span class="grow" />
              <button class="btn btn-sm" onClick={onClose}>取消</button>
              {res.moves ? (
                <button class="btn btn-sm btn-primary" onClick={() => onImport(res.moves!, `图片识谱 · ${res.moves!.length} 手`)}>按手序导入</button>
              ) : fake ? (
                <button class="btn btn-sm btn-primary" onClick={() => onImport(fake, `图片识谱 · 局面 ${fake.length} 子`, true)}>按局面导入</button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function fakeOrder(r: ImageReadResult): Point[] | null {
  const b = r.stones.filter((s) => s.stone === 'black');
  const w = r.stones.filter((s) => s.stone === 'white');
  if (!(b.length === w.length || b.length === w.length + 1)) return null;
  const out: Point[] = [];
  b.forEach((s, i) => {
    out.push({ x: s.x, y: s.y });
    const o = w[i];
    if (o) out.push({ x: o.x, y: o.y });
  });
  return out;
}
