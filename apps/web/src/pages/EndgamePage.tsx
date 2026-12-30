import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { emptyPuzzleProgress, FORBIDDEN_NAMES, otherStone, positionCode, VcfJudge, type Point, type PuzzleProgress } from '@renju/core';
import { Link } from 'wouter-preact';
import { applyPuzzleSolved, applyPuzzleWrong, dropFromWrongBook, loadPuzzleProgress, normalizePuzzleDay, putInWrongBook, savePuzzleProgress, type PuzzleInfo } from '../endgame/progress.ts';
import { Board, type AnswerStep, type BoardStone } from '../components/Board.tsx';
import {
  CHALLENGE_COOLDOWN_MINUTES,
  CHALLENGE_MAX_LEVEL,
  CHALLENGE_UPGRADE_STEP,
  coordText,
  ENDGAME_LEVELS,
  findPuzzleById,
  HARD_LEVEL,
  loadHardPuzzles,
  loadVcfManifest,
  loadVcfShard,
  MOCK_PK_PLAYERS,
  parseCoordPoint,
  PERSISTENT_PK_ROOMS,
  PK_COUNT_OPTIONS,
  preloadVcfShard,
  SAMPLE_PUZZLES,
  type EndgameLevelMeta,
  type EndgamePuzzle,
  type PersistentPkRoom,
  type VcfManifest,
} from '../endgame/puzzles.ts';

import { playBlocked, playCountdownTick, playHeartBurn, playResult, playStone, unlockAudio } from '../sound.ts';
import { loadSanshouTotal, SanshouView, sanshouParent } from '../endgame/SanshouView.tsx';
import { loadSiteExtra } from '../site.ts';
import { go, up, useSearch } from '../nav.ts';
import { useDoing } from '../presence.ts';
import { track } from '../track.ts';
import './endgame.css';

type Screen =
  | 'home'
  | 'vcf_practice'
  | 'sanshou'
  | 'challenge'
  | 'result'
  | 'select'
  | 'practice'
  | 'hard'
  | 'pk_lobby'
  | 'pk_room'
  | 'pk_play'
  | 'pk_result';

type PracticeFilter = 'all' | 'black_five' | 'white_five' | 'white_forbidden';

interface RunItem {
  puzzle: EndgamePuzzle;
  ok: boolean;
  usedSec: number;
  note: string;
}

function CountdownRing({ left, total }: { left: number; total: number }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const ratio = total > 0 ? Math.max(0, Math.min(1, left / total)) : 1;
  const warn = total > 0 && left <= 10;
  return (
    <div class={`eg-timer${warn ? ' warn' : ''}`}>
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r={r} fill="none" stroke="var(--line)" stroke-width="3.5" />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke={warn ? '#b42318' : 'var(--team-a)'}
          stroke-width="3.5"
          stroke-linecap="round"
          stroke-dasharray={`${c * ratio} ${c}`}
        />
      </svg>
      <span class="eg-timer-num">{total > 0 ? `${left}` : '∞'}</span>
    </div>
  );
}

function BackIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

/** 练习题横条左边的小棋盘图标 */
function MiniBoard({ kind }: { kind: 'vcf' | 'sanshou' }) {
  const stones: [number, number, 'b' | 'w'][] =
    kind === 'vcf'
      ? [[1, 4, 'b'], [2, 3, 'b'], [3, 2, 'b'], [4, 1, 'w'], [2, 2, 'w'], [3, 4, 'w']]
      : [[2, 2, 'b'], [3, 2, 'b'], [2, 3, 'w'], [1, 3, 'b'], [3, 3, 'w']];
  return (
    <svg class="eg-row-icon" viewBox="0 0 60 60" aria-hidden="true">
      <rect x="1" y="1" width="58" height="58" rx="12" class="eg-mb-bg" />
      {[1, 2, 3, 4].map((i) => (
        <g key={i}>
          <line x1={i * 12} y1="8" x2={i * 12} y2="52" class="eg-mb-line" />
          <line x1="8" y1={i * 12} x2="52" y2={i * 12} class="eg-mb-line" />
        </g>
      ))}
      {stones.map(([x, y, c]) => (
        <circle key={`${x}-${y}`} cx={x * 12} cy={y * 12} r="5" class={c === 'b' ? 'eg-mb-b' : 'eg-mb-w'} />
      ))}
    </svg>
  );
}

/** 进错题本时记下的题目信息 */
function bookInfo(p: EndgamePuzzle): PuzzleInfo {
  return { id: p.id, title: p.title, side: p.side, code: positionCode({ black: p.stones.filter((s) => s.stone === 'black'), white: p.stones.filter((s) => s.stone === 'white') }) };
}

/** 每一屏的上一层：顶栏返回回这里 */
const PARENT: Record<Screen, Screen | null> = {
  home: null,
  vcf_practice: 'home',
  sanshou: 'home',
  select: 'vcf_practice',
  practice: 'select',
  hard: 'home',
  challenge: 'home',
  result: 'home',
  pk_lobby: 'home',
  pk_room: 'pk_lobby',
  pk_play: 'pk_room',
  pk_result: 'pk_lobby',
};
/** 要内存里的状态才能显示的屏，刷新或直接打开时回到上一层 */
const NEEDS_STATE: Screen[] = ['select', 'practice', 'hard', 'challenge', 'result', 'pk_play', 'pk_result'];

/** 做题用哪一屏：困难题没有选题页，返回直接回残局主页 */
const drillScreen = (p: EndgamePuzzle): Screen => (p.level === HARD_LEVEL ? 'hard' : 'practice');

/** 打乱，没做过的排前面 */
function shuffleUnsolved(list: EndgamePuzzle[], solved: ReadonlySet<string>): EndgamePuzzle[] {
  return list
    .map((p) => ({ p, k: Math.random() + (solved.has(p.id) ? 1 : 0) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.p);
}

function screenOf(search: string): Screen {
  const q = new URLSearchParams(search);
  const sub = q.get('s');
  if (sub && sub in PARENT) return sub as Screen;
  if (/^\d{6}$/.test(q.get('pk') ?? '')) return 'pk_room';
  if (q.get('tab') === 'pk') return 'pk_lobby';
  return 'home';
}

/** 当前网址的上一层；残局主页返回 null（离开残局，默认回练习 tab） */
function parentUrl(pk: string): string | null {
  const cur = screenOf(location.search);
  if (cur === 'sanshou') {
    const p = sanshouParent(location.search);
    if (p) return p;
  }
  const to = PARENT[cur];
  return to ? screenUrl(to, pk) : null;
}

function screenUrl(to: Screen, pk: string): string {
  if (to === 'home') return '/endgame';
  return `/endgame?s=${to}${pk && to.startsWith('pk_') && to !== 'pk_lobby' ? `&pk=${pk}` : ''}`;
}

/** 残局页（10 屏交互预览）：VCF 限时挑战 / 分级练习 / 试下 / 好友 PK */
export function EndgamePage() {
  // 当前屏记在网址 ?s= 里，跳屏走浏览器历史：往里走压一条，回上一层退一条，同层换屏原地替换
  const screen = screenOf(useSearch());
  const pkCodeRef = useRef('');
  const setScreen = (to: Screen, pk = pkCodeRef.current) => {
    if (to === screen) return;
    const url = screenUrl(to, pk);
    if (PARENT[to] === screen) go(url);
    else if (PARENT[screen] === to) up(url);
    else go(url, true);
  };
  useEffect(() => {
    if (!NEEDS_STATE.includes(screen)) return;
    let to = PARENT[screen]!;
    while (NEEDS_STATE.includes(to)) to = PARENT[to]!;
    go(screenUrl(to, ''), true);
  }, []);
  const [puzzleIdx, setPuzzleIdx] = useState(0);
  const [selectedLevel, setSelectedLevel] = useState<EndgameLevelMeta['level']>(1);
  useEffect(() => {
    const ev =
      screen === 'challenge'
        ? 'endgame_challenge'
        : screen === 'practice' || screen === 'hard'
          ? 'endgame_practice'
          : screen === 'pk_room' || screen === 'pk_lobby'
            ? 'endgame_pk'
            : null;
    if (!ev) return;
    try {
      const userId = localStorage.getItem('renju.userId');
      const nickname = localStorage.getItem('renju.nickname');
      void fetch('/api/rooms/event', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          event: ev,
          userId: userId && /^[\w-]{8,64}$/.test(userId) ? userId : undefined,
          nickname: nickname ?? undefined,
          mode: ev !== 'endgame_practice' ? screen : screen === 'hard' ? '困难' : `L${selectedLevel}`,
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* ignore */
    }
  }, [screen]);
  const [filter, setFilter] = useState<PracticeFilter>('all');
  const progressRef = useRef<PuzzleProgress>(emptyPuzzleProgress());
  /** 在错题本里的题 */
  const [bookIds, setBookIds] = useState<Set<string>>(new Set());
  const [solvedIds, setSolvedIds] = useState<Set<string>>(new Set());

  const persistProgress = (updater: (cur: PuzzleProgress) => PuzzleProgress) => {
    const next = updater(progressRef.current);
    progressRef.current = next;
    setBookIds(new Set(next.wrong.map((x) => x.id)));
    void savePuzzleProgress(next);
  };

  /** 今天看过答案的三手胜题 */
  const [sanshouSeen, setSanshouSeen] = useState<string[]>([]);
  const seeSanshouAnswer = (id: string) => {
    persistProgress((p) => {
      const cur = normalizePuzzleDay(p);
      return { ...cur, sanshouSeenToday: [...new Set([...(cur.sanshouSeenToday ?? []), id])] };
    });
    setSanshouSeen(progressRef.current.sanshouSeenToday ?? []);
  };

  useEffect(() => {
    void loadPuzzleProgress().then((p) => {
      progressRef.current = p;
      setSolvedIds(new Set(p.solved));
      setBookIds(new Set(p.wrong.map((x) => x.id)));
      setAnsQuotaByLvl(p.answerQuota);
      setAnsCorrectByLvl(p.answerCorrect);
      setAnsSeen(new Set(p.answerSeen));
      setBestLevel(Math.max(1, Math.min(CHALLENGE_MAX_LEVEL, p.bestLevel)) as EndgameLevelMeta['level']);
      setBestScore(p.bestScore);
      setSanshouSeen(p.sanshouSeenToday ?? []);
    });
  }, []);

  const markSolved = (id: string) => {
    setSolvedIds((prev) => new Set(prev).add(id));
    persistProgress((cur) => applyPuzzleSolved(cur, id));
    track('endgame_right', { kind: 'vcf' });
  };

  const markWrong = (p: EndgamePuzzle) => {
    persistProgress((cur) => applyPuzzleWrong(cur, bookInfo(p)));
    track('endgame_wrong', { kind: 'vcf' });
  };

  const toggleBook = (p: EndgamePuzzle) => {
    const has = bookIds.has(p.id);
    persistProgress((cur) => (has ? dropFromWrongBook(cur, p.id) : putInWrongBook(cur, bookInfo(p), { added: true })));
    setFlash(has ? { kind: 'info', text: '已从错题本移出' } : { kind: 'ok', text: '已加入「我的 → 残局 → 错题本」' });
  };

  // 棋盘与解题状态
  const [stones, setStones] = useState<BoardStone[]>([]);
  const [flash, setFlash] = useState<{ kind: 'info' | 'warn' | 'ok' | 'err'; text: string } | null>(null);
  const [hints, setHints] = useState<(Point & { rank: number; text: string })[]>([]);
  const [solvedCurrent, setSolvedCurrent] = useState(false);
  const [showAnswer, setShowAnswer] = useState(false);
  const [answerSteps, setAnswerSteps] = useState<AnswerStep[]>([]);
  const [answerLine, setAnswerLine] = useState<string[]>([]);

  // 挑战态（动态升级与本地记录）
  const [hearts, setHearts] = useState(3);
  const [burnIdx, setBurnIdx] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [ansQuotaByLvl, setAnsQuotaByLvl] = useState<Record<string, number>>({});
  const [ansCorrectByLvl, setAnsCorrectByLvl] = useState<Record<string, number>>({});
  const [ansConfirmOpen, setAnsConfirmOpen] = useState(false);
  const [ansSeen, setAnsSeen] = useState<Set<string>>(new Set());
  const [challengeCorrect, setChallengeCorrect] = useState(0);
  const [bestLevel, setBestLevel] = useState<EndgameLevelMeta['level']>(1);
  const [bestScore, setBestScore] = useState<number>(0);
  const [timeLeft, setTimeLeft] = useState(60);
  const [timeTotal, setTimeTotal] = useState(60);
  const [runLog, setRunLog] = useState<RunItem[]>([]);

  const recordChallengeProgress = (lvl: EndgameLevelMeta['level'], nextScore: number) => {
    const nextBestLvl = lvl > bestLevel ? lvl : bestLevel;
    const nextBestScore = nextScore > bestScore ? nextScore : bestScore;
    if (lvl > bestLevel) setBestLevel(lvl);
    if (nextScore > bestScore) setBestScore(nextScore);
    persistProgress((cur) => ({
      ...cur,
      level: Math.max(cur.level, nextBestLvl),
      bestLevel: Math.max(cur.bestLevel, nextBestLvl),
      bestScore: Math.max(cur.bestScore, nextBestScore),
    }));
  };

  // PK 态
  const [pkSeats, setPkSeats] = useState<number>(4);
  const [pkCountOptions, setPkCountOptions] = useState<number[]>(PK_COUNT_OPTIONS);
  const [pkCount, setPkCount] = useState(5);
  const [pkSec, setPkSec] = useState(60);
  const [pkRole, setPkRole] = useState<'host' | 'guest'>('host');
  const [pkReady, setPkReady] = useState(false);
  const [pkSeated, setPkSeated] = useState(true);
  const [pkCountdown, setPkCountdown] = useState<number | null>(null);
  const [pkWatchIdx, setPkWatchIdx] = useState(0);
  const [pkRoomCode, setPkRoomCode] = useState('');
  const [pkActiveCode, setPkActiveCode] = useState(() => {
    const pk = new URLSearchParams(window.location.search).get('pk');
    return pk && /^\d{6}$/.test(pk) ? pk : '';
  });
  pkCodeRef.current = pkActiveCode;
  const [sanshouTotal, setSanshouTotal] = useState<number | null>(null);
  useEffect(() => {
    loadSanshouTotal().then(setSanshouTotal, () => {});
  }, []);
  const [pkLobbyTip, setPkLobbyTip] = useState('');
  const [pkIdx, setPkIdx] = useState(0);
  const [pkResults, setPkResults] = useState<boolean[]>([]);

  const launchPkMatch = async () => {
    setPkCountdown(null);
    setPkIdx(0);
    setPkResults([]);
    setPoolLoading(true);
    const shard = await loadVcfShard('challenge', 1);
    setPoolLoading(false);
    const pool = shard.length > 0 ? shard : SAMPLE_PUZZLES;
    setChallengeQueue(pool);
    setPuzzleIdx(0);
    loadBoardForPuzzle(pool[0]!, 'pk_play', pkSec);
  };

  // PK 房间座位（预览数据）：一进房间自动上座；下来观战时由房主和另一位玩家对战，方便看观战和「切换」
  const pkSeatedPlayers = pkRole === 'host'
    ? (pkSeated ? [{ name: '你', isHost: true, ready: pkReady }] : [])
    : pkSeated
      ? [
          { name: '房主', isHost: true, ready: true },
          { name: '你', isHost: false, ready: pkReady },
        ]
      : [
          { name: '房主', isHost: true, ready: true },
          { name: '小林', isHost: false, ready: true },
        ];
  // PK 房间：至少 2 人且全员准备后等待 3 秒自动开始，期间取消准备、下来观战或离开会打断倒计时
  const pkAllReadyInRoom = screen === 'pk_room' && pkSeatedPlayers.length >= 2 && pkSeatedPlayers.every((p) => p.ready);
  useEffect(() => {
    if (!pkAllReadyInRoom) {
      setPkCountdown(null);
      return;
    }
    setPkCountdown(3);
    const t = window.setInterval(() => {
      setPkCountdown((c) => {
        if (c === null) return null;
        if (c <= 1) {
          window.clearInterval(t);
          void launchPkMatch();
          return null;
        }
        return c - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [pkAllReadyInRoom]);

  const createPkRoom = () => {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    setPkRole('host');
    setPkSeated(true);
    setPkWatchIdx(0);
    setPkActiveCode(code);
    setPkReady(false);
    setPkLobbyTip('');
    setScreen('pk_room', code);
  };

  const joinPersistentPkRoom = (r: PersistentPkRoom, watch = false) => {
    setPkRole('guest');
    setPkSeated(!watch);
    setPkWatchIdx(0);
    setPkActiveCode(r.code);
    setPkCount(r.count);
    setPkSec(r.seconds);
    setPkSeats(r.maxSeats);
    setPkReady(false);
    setPkLobbyTip('');
    setScreen('pk_room', r.code);
  };

  const joinPkRoom = () => {
    const code = pkRoomCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setPkLobbyTip('请输入 6 位数字房间号');
      return;
    }
    const hit = PERSISTENT_PK_ROOMS.find((r) => r.code === code);
    if (hit) {
      joinPersistentPkRoom(hit);
      return;
    }
    setPkRole('guest');
    setPkSeated(true);
    setPkWatchIdx(0);
    setPkActiveCode(code);
    setPkReady(false);
    setPkLobbyTip('');
    setScreen('pk_room', code);
  };

  // 静态分片题库状态（按需加载与缓存）
  const [manifest, setManifest] = useState<VcfManifest | null>(null);
  const [poolLoading, setPoolLoading] = useState(false);
  const [practicePool, setPracticePool] = useState<EndgamePuzzle[]>([]);
  const [practicePage, setPracticePage] = useState(0);
  const [challengeQueue, setChallengeQueue] = useState<EndgamePuzzle[]>([]);
  const [challengeLevel, setChallengeLevel] = useState<EndgameLevelMeta['level']>(1);
  const [activePuzzle, setActivePuzzle] = useState<EndgamePuzzle>(SAMPLE_PUZZLES[0]!);
  const PAGE_SIZE = 60;

  const activePracticeList = practicePool;
  const activeChallengeList = challengeQueue.length > 0 ? challengeQueue : SAMPLE_PUZZLES;
  const curPuzzle = activePuzzle;
  // 三手胜由 SanshouView 自己报
  useDoing(screen === 'select' ? `第 ${selectedLevel} 级选题` : screen === 'practice' || screen === 'challenge' ? `第 ${curPuzzle.level} 级` : null);
  const timerRef = useRef<number | null>(null);
  const replyTimerRef = useRef<number | null>(null);
  const tipTimerRef = useRef<number | null>(null);
  const [replyBusy, setReplyBusy] = useState(false);
  /** 本轮挑战已经出过的题，同一轮不重复 */
  const usedRef = useRef<Set<string>>(new Set());
  /** 离开挑战/PK 时加一，正在加载的下一题就作废，不会把人拉回去 */
  const runRef = useRef(0);
  const [boardTip, setBoardTip] = useState<string | null>(null);
  const [tipKey, setTipKey] = useState(0);
  const [boardResult, setBoardResult] = useState<'win' | 'lose' | null>(null);

  useEffect(() => {
    document.title = '残局 · VCF 挑战';
    unlockAudio();
    void loadVcfManifest().then((m) => {
      if (m) setManifest(m);
    });
    void loadSiteExtra()
      .then((d) => {
        if (Array.isArray(d.vcfPkCounts)) {
          const list = d.vcfPkCounts.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 50);
          if (list.length > 0) {
            setPkCountOptions(list);
            setPkCount((cur) => (list.includes(cur) ? cur : list[0]!));
          }
        }
      })
      .catch(() => {
        /* 保持默认题数选项 */
      });
    // 支持通过求助链接 ?puzzle=<id> 直接打开对应题目
    const q = new URLSearchParams(window.location.search).get('puzzle');
    if (q) {
      void findPuzzleById(q).then((hit) => {
        if (hit) {
          setSelectedLevel(hit.level);
          const hard = hit.level === HARD_LEVEL;
          void (hard ? loadHardPuzzles().then((l) => shuffleUnsolved(l, new Set(progressRef.current.solved))) : loadVcfShard('practice', hit.level)).then((list) => {
            const i = list.findIndex((x) => x.id === hit.id);
            if (i >= 0) {
              setPracticePool(list);
              setPuzzleIdx(i);
            }
          });
          loadBoardForPuzzle(hit, drillScreen(hit), 0);
        }
      });
    }
    return () => {
      if (replyTimerRef.current !== null) window.clearTimeout(replyTimerRef.current);
      if (tipTimerRef.current !== null) window.clearTimeout(tipTimerRef.current);
    };
  }, []);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const clearReplyTimer = () => {
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    setReplyBusy(false);
  };

  /** 离开做题页：停表、取消还没执行的下一题 */
  const leave = (to: Screen) => {
    runRef.current++;
    clearTimer();
    clearReplyTimer();
    setScreen(to);
  };
  // 用手机返回手势离开时也要做的收尾
  const prevScreenRef = useRef(screen);
  useEffect(() => {
    const prev = prevScreenRef.current;
    prevScreenRef.current = screen;
    if (prev === screen) return;
    if (prev === 'challenge' || prev === 'practice' || prev === 'hard' || prev === 'pk_play') {
      runRef.current++;
      clearTimer();
      clearReplyTimer();
    }
  }, [screen]);

  const showBoardTip = (text: string) => {
    if (tipTimerRef.current !== null) window.clearTimeout(tipTimerRef.current);
    setBoardTip(text);
    setTipKey((k) => k + 1);
    tipTimerRef.current = window.setTimeout(() => setBoardTip(null), 1150);
  };

  const getAnswerRule = (lvl: number): { answerQuota: number; answerEarnEvery: number } => {
    const m = manifest?.levels[String(lvl)];
    const fallbackQuota = lvl === HARD_LEVEL ? 2 : lvl <= 3 ? 5 : lvl <= 6 ? 3 : lvl <= 11 ? 2 : 0;
    const fallbackEarn = lvl >= 12 ? 0 : 3;
    return {
      answerQuota: typeof m?.answerQuota === 'number' && Number.isFinite(m.answerQuota) ? Math.max(0, Math.floor(m.answerQuota)) : fallbackQuota,
      answerEarnEvery: typeof m?.answerEarnEvery === 'number' && Number.isFinite(m.answerEarnEvery) ? Math.max(0, Math.floor(m.answerEarnEvery)) : fallbackEarn,
    };
  };

  const getLevelAnsQuota = (lvl: number): number => {
    const key = String(lvl);
    if (typeof ansQuotaByLvl[key] === 'number' && Number.isFinite(ansQuotaByLvl[key])) {
      return Math.max(0, Math.floor(ansQuotaByLvl[key]!));
    }
    return getAnswerRule(lvl).answerQuota;
  };

  const buildCurrentAnswerSteps = (): { steps: AnswerStep[]; rawLine: string[] } | null => {
    const rawLine = curPuzzle.line ?? [];
    const steps: AnswerStep[] = [];
    for (let i = 0; i < rawLine.length; i++) {
      const pt = parseCoordPoint(rawLine[i]!);
      if (!pt) continue;
      steps.push({
        ...pt,
        stone: i % 2 === 0 ? curPuzzle.side : otherStone(curPuzzle.side),
        step: i + 1,
        isEnd: i === rawLine.length - 1,
      });
    }
    if (steps.length === 0) return null;
    return { steps, rawLine };
  };

  const confirmShowAnswer = () => {
    setAnsConfirmOpen(false);
    const built = answerSteps.length > 0 ? { steps: answerSteps, rawLine: answerLine } : buildCurrentAnswerSteps();
    if (!built) {
      showBoardTip('本题暂无答案数据');
      return;
    }
    const alreadySeen = ansSeen.has(curPuzzle.id);
    if (!alreadySeen) {
      const lvlKey = String(curPuzzle.level);
      const nextQ = Math.max(0, getLevelAnsQuota(curPuzzle.level) - 1);
      const nextQuotaMap = { ...ansQuotaByLvl, [lvlKey]: nextQ };
      setAnsQuotaByLvl(nextQuotaMap);
      const nextSeen = new Set(ansSeen).add(curPuzzle.id);
      setAnsSeen(nextSeen);
      persistProgress((cur) => ({ ...cur, answerQuota: nextQuotaMap, answerSeen: [...nextSeen] }));
    }
    setAnswerSteps(built.steps);
    setAnswerLine(built.rawLine);
    setShowAnswer(true);
  };

  const togglePracticeAnswer = () => {
    const rule = getAnswerRule(curPuzzle.level);
    if (rule.answerQuota === 0 && rule.answerEarnEvery === 0) {
      showBoardTip('本等级不给你看，可以求助大佬哦');
      return;
    }
    if (showAnswer) {
      setShowAnswer(false);
      return;
    }
    const alreadySeen = ansSeen.has(curPuzzle.id);
    if (alreadySeen) {
      const built = answerSteps.length > 0 ? { steps: answerSteps, rawLine: answerLine } : buildCurrentAnswerSteps();
      if (!built) {
        showBoardTip('本题暂无答案数据');
        return;
      }
      setAnswerSteps(built.steps);
      setAnswerLine(built.rawLine);
      setShowAnswer(true);
      return;
    }
    const left = getLevelAnsQuota(curPuzzle.level);
    if (left <= 0) {
      const done = ansCorrectByLvl[String(curPuzzle.level)] ?? 0;
      const needMore = rule.answerEarnEvery > 0 ? rule.answerEarnEvery - (done % rule.answerEarnEvery) : 0;
      showBoardTip(rule.answerEarnEvery > 0 ? `次数已用完，再答对 ${needMore} 题可获 1 次` : '看答案次数已用完');
      return;
    }
    if (answerSteps.length === 0 && !buildCurrentAnswerSteps()) {
      showBoardTip('本题暂无答案数据');
      return;
    }
    setAnsConfirmOpen(true);
  };

  const advancePkQuestion = (ok: boolean, _note: string) => {
    setPkResults((prev) => [...prev, ok]);
    replyTimerRef.current = window.setTimeout(() => {
      const next = pkIdx + 1;
      if (next >= pkCount) {
        setScreen('pk_result');
      } else {
        setPkIdx(next);
        const np = activeChallengeList[next % activeChallengeList.length]!;
        setPuzzleIdx(next % activeChallengeList.length);
        loadBoardForPuzzle(np, 'pk_play', pkSec);
      }
    }, 950);
  };

  const loadBoardForPuzzle = (p: EndgamePuzzle, nextScreen: Screen, limitSec: number) => {
    clearTimer();
    clearReplyTimer();
    setActivePuzzle(p);
    const initStones: BoardStone[] = p.stones.map((s) => ({ ...s }));
    // 黑先 → 红三角标在白子上；白先 → 红三角标在黑子上（Board 总是标记数组最后一颗）
    const lastColor = otherStone(p.side);
    let lastIdx = -1;
    for (let i = initStones.length - 1; i >= 0; i--) {
      if (initStones[i]!.stone === lastColor) {
        lastIdx = i;
        break;
      }
    }
    if (lastIdx >= 0 && lastIdx !== initStones.length - 1) {
      const [picked] = initStones.splice(lastIdx, 1);
      initStones.push(picked!);
    }
    setStones(initStones);
    setHints([]);
    setSolvedCurrent(false);
    setShowAnswer(false);
    setAnswerSteps([]);
    setAnswerLine([]);
    setBoardResult(null);
    setBoardTip(null);
    setTimeLeft(limitSec);
    setTimeTotal(limitSec);
    setFlash({
      kind: 'info',
      text: p.level === HARD_LEVEL ? (p.side === 'black' ? '黑先' : '白先') : `${p.side === 'black' ? '黑先' : '白先'}，找出连续冲四取胜（VCF）`,
    });
    setScreen(nextScreen);
  };

  // 倒计时逻辑（只负责每秒递减，不在 state updater 里触发副作用）
  useEffect(() => {
    // 双方落子（对方自动应手）的时候停表，轮到自己想的时候才走
    if ((screen !== 'challenge' && screen !== 'pk_play') || timeTotal <= 0 || solvedCurrent || boardResult !== null || replyBusy) {
      clearTimer();
      return;
    }
    timerRef.current = window.setInterval(() => {
      setTimeLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return clearTimer;
  }, [screen, timeTotal, solvedCurrent, boardResult, replyBusy, puzzleIdx, pkIdx]);

  // 最后 10 秒复用下棋读秒音
  useEffect(() => {
    if ((screen !== 'challenge' && screen !== 'pk_play') || timeTotal <= 0 || solvedCurrent || boardResult !== null || replyBusy) {
      return;
    }
    if (timeLeft > 0 && timeLeft <= 10) {
      playCountdownTick(timeLeft <= 5);
    }
  }, [timeLeft, timeTotal, screen, solvedCurrent, boardResult, replyBusy]);

  // 时间归零时统一结算超时（避免 state updater 副作用与闭包陈旧）
  useEffect(() => {
    if ((screen !== 'challenge' && screen !== 'pk_play') || timeTotal <= 0 || timeLeft > 0 || solvedCurrent || boardResult !== null) {
      return;
    }
    clearTimer();
    setBoardResult('lose');
    if (screen === 'challenge') {
      handleChallengeMistake('超时未完成', timeTotal);
    } else if (screen === 'pk_play') {
      setFlash({ kind: 'err', text: '时间到，跳过进入下一题…' });
      advancePkQuestion(false, '超时');
    }
  }, [timeLeft, timeTotal, screen, solvedCurrent, boardResult]);

  /** 从某一级随机抽一道本轮没出过的题 */
  const drawChallenge = async (lvl: EndgameLevelMeta['level']): Promise<EndgamePuzzle | null> => {
    const shard = await loadVcfShard('challenge', lvl);
    const pool = (shard.length > 0 ? shard : SAMPLE_PUZZLES.filter((x) => x.level === lvl)).filter((x) => !usedRef.current.has(x.id));
    if (pool.length === 0) return null;
    const p = pool[Math.floor(Math.random() * pool.length)]!;
    usedRef.current.add(p.id);
    return p;
  };

  const challengeMaxLevel = manifest?.challengeMaxLevel ?? CHALLENGE_MAX_LEVEL;
  const displayLevels = useMemo(() => {
    const mapLevels = manifest?.levels;
    const nums = mapLevels
      ? Object.keys(mapLevels)
          .map(Number)
          .filter((n) => Number.isInteger(n) && n >= 1)
          .sort((a, b) => a - b)
      : ENDGAME_LEVELS.map((l) => l.level);
    return nums.map((lvl) => {
      const base = ENDGAME_LEVELS[lvl - 1];
      const info = mapLevels?.[String(lvl)];
      const isCatchAll = !!info?.isCatchAll;
      return {
        level: lvl,
        badge: isCatchAll ? '最高级' : `${lvl}级`,
        name: info?.displayName?.trim() || base?.name || (isCatchAll ? '出神入化' : `第${lvl}级`),
        movesLabel: info?.label?.trim() || base?.movesLabel || (isCatchAll ? '兜底合集' : `${lvl} 级`),
        desc: base?.desc ?? '',
        seconds: base?.seconds ?? 30,
        baseScore: base?.baseScore ?? lvl * 10,
        totalCount: info?.practice ?? base?.totalCount ?? 0,
        isCatchAll,
      };
    });
  }, [manifest]);
  const getLevelMeta = (lvl: number) =>
    displayLevels.find((l) => l.level === lvl) ?? {
      level: lvl,
      badge: `${lvl}级`,
      name: `第${lvl}级`,
      movesLabel: `${lvl} 级`,
      desc: '',
      seconds: 30,
      baseScore: lvl * 10,
      totalCount: 0,
      isCatchAll: false,
    };
  /** 下一题：每答对 CHALLENGE_UPGRADE_STEP 题升一级，最高 challengeMaxLevel 级；这一级题出完了往上一级找 */
  const advanceChallengeNext = async (answered: number, solvedCount: number) => {
    const run = runRef.current;
    for (let lvl = Math.min(challengeMaxLevel, 1 + Math.floor(solvedCount / CHALLENGE_UPGRADE_STEP)); lvl <= challengeMaxLevel; lvl++) {
      const p = await drawChallenge(lvl as EndgameLevelMeta['level']);
      if (run !== runRef.current) return; // 已经离开了
      if (!p) continue;
      setChallengeLevel(p.level);
      setPuzzleIdx(answered);
      recordChallengeProgress(p.level, score);
      if (p.level < challengeMaxLevel) preloadVcfShard('challenge', (p.level + 1) as EndgameLevelMeta['level']);
      loadBoardForPuzzle(p, 'challenge', getLevelMeta(p.level).seconds);
      return;
    }
    playResult('win');
    setScreen('result');
  };

  const handleChallengeMistake = (reason: string, usedSecOverride?: number) => {
    const p = curPuzzle;
    const lostIdx = Math.max(0, hearts - 1);
    const nextHearts = Math.max(0, hearts - 1);
    const usedSec = usedSecOverride ?? Math.max(0, timeTotal - timeLeft);
    setHearts(nextHearts);
    setBurnIdx(lostIdx);
    playHeartBurn();
    window.setTimeout(() => setBurnIdx((cur) => (cur === lostIdx ? null : cur)), 780);
    setBoardResult('lose');
    clearTimer();
    markWrong(p);
    setRunLog((log) => [...log, { puzzle: p, ok: false, usedSec, note: reason }]);
    setFlash({ kind: 'err', text: `${reason}，烧掉 1 颗心。` });
    replyTimerRef.current = window.setTimeout(
      () => {
        if (nextHearts <= 0) {
          playResult('lose');
          setScreen('result');
        } else {
          void advanceChallengeNext(runLog.length + 1, challengeCorrect);
        }
      },
      nextHearts <= 0 ? 780 : 820,
    );
  };

  const startChallenge = async () => {
    setHearts(3);
    setScore(0);
    setChallengeCorrect(0);
    setRunLog([]);
    setChallengeLevel(1);
    usedRef.current = new Set();
    runRef.current++;
    setPoolLoading(true);
    await advanceChallengeNext(0, 0);
    setPoolLoading(false);
  };

  const practiceReqRef = useRef(0);

  const openPracticeSelect = async (lvl: EndgameLevelMeta['level']) => {
    const reqId = ++practiceReqRef.current;
    setSelectedLevel(lvl);
    setPracticePage(0);
    setFilter('all');
    setScreen('select');
    setPoolLoading(true);
    const shard = await loadVcfShard('practice', lvl);
    if (reqId !== practiceReqRef.current) return;
    setPracticePool(shard);
    setPoolLoading(false);
  };

  const openHard = async () => {
    const reqId = ++practiceReqRef.current;
    setPoolLoading(true);
    const list = shuffleUnsolved(await loadHardPuzzles(), solvedIds);
    setPoolLoading(false);
    if (reqId !== practiceReqRef.current || list.length === 0) return;
    setFilter('all');
    setPracticePool(list);
    setPuzzleIdx(0);
    loadBoardForPuzzle(list[0]!, 'hard', 0);
  };

  const openPracticePuzzle = (idx: number) => {
    if (activePracticeList.length === 0) return;
    const safeIdx = idx % activePracticeList.length;
    setPuzzleIdx(safeIdx);
    loadBoardForPuzzle(activePracticeList[safeIdx]!, drillScreen(activePracticeList[safeIdx]!), 0);
  };

  const openNextPracticePuzzle = () => {
    const candidates = filter === 'all'
      ? activePracticeList.map((p, i) => ({ p, i }))
      : activePracticeList.map((p, i) => ({ p, i })).filter(({ p }) => p.kind === filter);
    if (candidates.length === 0) {
      openPracticePuzzle((puzzleIdx + 1) % activePracticeList.length);
      return;
    }
    const pos = candidates.findIndex(({ i }) => i === puzzleIdx);
    const next = candidates[(pos + 1) % candidates.length]!;
    openPracticePuzzle(next.i);
  };

  const onBoardPick = (pt: Point) => {
    if (replyBusy) return;
    if (stones.some((s) => s.x === pt.x && s.y === pt.y)) return;

    // 第 2 / 6 / 9 屏：VCF 判题（非冲四不落子、不扣心，棋盘居中闪「请形成四」）
    if (screen !== 'challenge' && screen !== 'practice' && screen !== 'hard' && screen !== 'pk_play') return;
    if (solvedCurrent || boardResult === 'lose') return;

    const vcf = new VcfJudge(curPuzzle.rule, stones);
    const fb = curPuzzle.side === 'black' ? vcf.rule.forbidden(vcf.board, pt.x, pt.y, 'black') : null;
    if (fb) {
      const fbText = FORBIDDEN_NAMES[fb] ? `${FORBIDDEN_NAMES[fb]}禁手` : '该点为禁手';
      showBoardTip(fbText);
      setFlash({ kind: 'warn', text: fbText });
      playBlocked();
      return;
    }
    if (!vcf.isFourMove(pt, curPuzzle.side)) {
      showBoardTip('请形成四');
      setFlash({ kind: 'warn', text: '请形成四' });
      playBlocked();
      return;
    }

    const reply = vcf.reply(pt, curPuzzle.side);
    const afterAtk: BoardStone[] = [...stones, { x: pt.x, y: pt.y, stone: curPuzzle.side }];
    setHints([]);
    setStones(afterAtk);
    playStone();

    // 进攻方已形成五连 / 活四 / 四四 / 抓禁胜：棋盘居中弹出「胜利」
    if (reply.attackerWon) {
      setSolvedCurrent(true);
      setBoardResult('win');
      clearTimer();
      markSolved(curPuzzle.id);
      const earnRule = getAnswerRule(curPuzzle.level);
      if (earnRule.answerEarnEvery > 0) {
        const lvlKey = String(curPuzzle.level);
        const nextCorrect = (ansCorrectByLvl[lvlKey] ?? 0) + 1;
        const nextCorrectMap = { ...ansCorrectByLvl, [lvlKey]: nextCorrect };
        setAnsCorrectByLvl(nextCorrectMap);
        let nextQuotaMap = ansQuotaByLvl;
        if (nextCorrect % earnRule.answerEarnEvery === 0) {
          const nextQ = getLevelAnsQuota(curPuzzle.level) + 1;
          nextQuotaMap = { ...ansQuotaByLvl, [lvlKey]: nextQ };
          setAnsQuotaByLvl(nextQuotaMap);
        }
        persistProgress((cur) => ({ ...cur, answerCorrect: nextCorrectMap, answerQuota: nextQuotaMap }));
      }
      const meta = getLevelMeta(curPuzzle.level);
      if (screen === 'challenge') {
        const gain = meta.baseScore + timeLeft;
        const nextScore = score + gain;
        const nextCorrect = challengeCorrect + 1;
        setScore(nextScore);
        setChallengeCorrect(nextCorrect);
        recordChallengeProgress(curPuzzle.level, nextScore);
        setRunLog((log) => [...log, { puzzle: curPuzzle, ok: true, usedSec: timeTotal - timeLeft, note: `+${gain} 分` }]);
        setFlash({ kind: 'ok', text: `${reply.reason ?? 'VCF 成功'}！+${gain} 分（基础 ${meta.baseScore} + 剩 ${timeLeft}s）` });
        replyTimerRef.current = window.setTimeout(() => {
          void advanceChallengeNext(runLog.length + 1, nextCorrect);
        }, 1250);
      } else if (screen === 'practice' || screen === 'hard') {
        setFlash({ kind: 'ok', text: `解开了！${reply.reason ?? '连续冲四胜'}${screen === 'hard' ? `，最短 ${curPuzzle.line!.length} 手` : ''}` });
      } else {
        setFlash({ kind: 'ok', text: `完成本题！用时 ${timeTotal - timeLeft}s` });
        advancePkQuestion(true, `✓ ${timeTotal - timeLeft}s`);
      }
      return;
    }

    // 停顿约 420ms 再由防守方自动应手（反杀或挡四），并播落子声
    if (reply.block) {
      const def = otherStone(curPuzzle.side);
      const blockPt = reply.block;
      setReplyBusy(true);
      replyTimerRef.current = window.setTimeout(() => {
        const afterDef: BoardStone[] = [...afterAtk, { x: blockPt.x, y: blockPt.y, stone: def }];
        setStones(afterDef);
        playStone();
        setReplyBusy(false);

        // 反杀：防守方原本就有成五点，直接落子反杀判负
        if (reply.defenderWon) {
          setBoardResult('lose');
          clearTimer();
          if (screen === 'challenge') {
            handleChallengeMistake(`被对方在 ${coordText(blockPt)} 成五反杀`);
          } else if (screen === 'pk_play') {
            markWrong(curPuzzle);
            setFlash({ kind: 'err', text: `被反杀，自动跳过进入下一题…` });
            advancePkQuestion(false, '被反杀');
          } else {
            markWrong(curPuzzle);
            setFlash({ kind: 'err', text: `对方在 ${coordText(blockPt)} 成五反杀，本题失败，点「重来」再试。` });
          }
          return;
        }

        // 允许继续走下去，只有完全没有合法冲四可走时才判失败
        const nextVcf = new VcfJudge(curPuzzle.rule, afterDef);
        const nextFours = nextVcf.fourMoves(curPuzzle.side);
        if (nextFours.length === 0) {
          setBoardResult('lose');
          clearTimer();
          if (screen === 'challenge') {
            handleChallengeMistake('已无冲四可走');
          } else if (screen === 'pk_play') {
            markWrong(curPuzzle);
            setFlash({ kind: 'err', text: '已无冲四可走，自动跳过进入下一题…' });
            advancePkQuestion(false, '无冲四');
          } else {
            markWrong(curPuzzle);
            setFlash({ kind: 'err', text: '被挡后已无冲四可走，点「重来」再试。' });
          }
        } else {
          setFlash({ kind: 'info', text: `对方挡在 ${coordText(blockPt)}，请继续冲四` });
        }
      }, 420);
    }
  };

  const shareHelp = () => {
    const url = `${window.location.origin}/endgame?puzzle=${encodeURIComponent(curPuzzle.id)}`;
    const text = `这道五子棋残局「${curPuzzle.title}」（${curPuzzle.side === 'black' ? '黑先' : '白先'} VCF）卡住了，快来帮我看看：`;
    if (navigator.share) {
      void navigator
        .share({ title: curPuzzle.title, text, url })
        .catch(() => {
          /* 用户取消分享，忽略 */
        });
      return;
    }
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(`${text}${url}`)
        .then(() => setFlash({ kind: 'ok', text: '求助链接已复制，发给朋友就能直接打开这一题' }))
        .catch(() => setFlash({ kind: 'info', text: `请复制链接发给朋友：${url}` }));
    } else {
      setFlash({ kind: 'info', text: `请复制链接发给朋友：${url}` });
    }
  };

  const shareResult = () => {
    const url = `${window.location.origin}/endgame`;
    const text = `我在 VCF 限时挑战拿了 ${score} 分，打到 ${challengeLevel} 级，来试试：`;
    if (navigator.share) {
      void navigator.share({ title: 'VCF 限时挑战', text, url }).catch(() => {
        /* 用户取消分享，忽略 */
      });
      return;
    }
    void navigator.clipboard
      ?.writeText(`${text}${url}`)
      .then(() => setFlash({ kind: 'ok', text: '已复制，发给朋友吧' }))
      .catch(() => setFlash({ kind: 'info', text: `请复制链接发给朋友：${url}` }));
  };

  /** 棋盘上方那一行：最后 10 秒换成大红字倒计时，不盖棋盘 */
  const flashRow = () =>
    timeTotal > 0 && timeLeft <= 10 && !solvedCurrent && boardResult === null ? (
      <div class="eg-flash eg-last10" aria-live="polite">还剩 {timeLeft} 秒</div>
    ) : flash ? (
      <div class={`eg-flash ${flash.kind}`}>{flash.text}</div>
    ) : null;

  const filteredNumbers = useMemo(() => {
    const list = activePracticeList.map((puzzle, idx) => ({
      idx,
      num: idx + 1,
      puzzle,
      solved: solvedIds.has(puzzle.id),
      isForbidden: puzzle.kind === 'white_forbidden',
    }));
    if (filter === 'black_five') return list.filter((x) => x.puzzle.kind === 'black_five');
    if (filter === 'white_five') return list.filter((x) => x.puzzle.kind === 'white_five');
    if (filter === 'white_forbidden') return list.filter((x) => x.puzzle.kind === 'white_forbidden');
    return list;
  }, [activePracticeList, filter, solvedIds]);

  const totalPracticePages = Math.max(1, Math.ceil(filteredNumbers.length / PAGE_SIZE));
  const pagedPracticeItems = useMemo(
    () => filteredNumbers.slice(practicePage * PAGE_SIZE, (practicePage + 1) * PAGE_SIZE),
    [filteredNumbers, practicePage],
  );

  const sortedPkPlayers = useMemo(
    () =>
      [...MOCK_PK_PLAYERS].sort((a, b) => {
        const ca = a.results.filter(Boolean).length;
        const cb = b.results.filter(Boolean).length;
        if (cb !== ca) return cb - ca;
        return a.time - b.time;
      }),
    [],
  );

  // ---------------- 顶栏标题 ----------------
  const titles: Record<Screen, string> = {
    home: '残局',
    vcf_practice: 'VCF 练习',
    sanshou: 'VCT 残局',
    challenge: `残局闯关 · 等级${challengeLevel}`,
    result: '挑战结算',
    select: `${getLevelMeta(selectedLevel).badge} · ${getLevelMeta(selectedLevel).name}`,
    practice: `残局闯关 · 等级${curPuzzle.level}`,
    hard: '困难模式',
    pk_lobby: 'VCF 多人PK',
    pk_room: pkActiveCode ? `PK 房间 · #${pkActiveCode}` : 'PK 房间',
    pk_play: `PK 做题 · 第 ${pkIdx + 1}/${pkCount} 题`,
    pk_result: 'PK 排名',
  };

  return (
    <div class="eg-page">
      <div class="topbar">
        <button class="icon-btn" type="button" onClick={() => up(() => parentUrl(pkCodeRef.current), '/practice')} aria-label="返回">
          <BackIcon />
        </button>
        <div class="grow bold" style={{ fontSize: '16px' }}>{titles[screen]}</div>
      </div>

      <div class="eg-view" key={screen}>
      {/* 第 1 屏：残局主页 */}
      {screen === 'home' && (
        <>
          <section class="eg-hero">
            <div class="eg-hero-top">
              <div>
                {CHALLENGE_COOLDOWN_MINUTES > 0 ? (
                  <div class="eg-hero-kicker">每 {CHALLENGE_COOLDOWN_MINUTES} 分钟可挑战</div>
                ) : null}
                <div class="eg-hero-title">VCF 限时挑战</div>
              </div>
              <div class="tiny" style={{ color: 'rgba(255,255,255,0.78)' }}>
                已收录 {manifest ? manifest.totalUnique : SAMPLE_PUZZLES.length} 道题
              </div>
            </div>
            <div class="eg-hero-stats">
              <div>
                <div class="eg-stat-val">{bestLevel} 级</div>
                <div class="eg-stat-lbl">最高关数</div>
              </div>
              <div>
                <div class="eg-stat-val">{bestScore}</div>
                <div class="eg-stat-lbl">历史最高</div>
              </div>
              <div>
                <div class="eg-stat-val">+{getLevelMeta(Math.min(challengeMaxLevel, bestLevel)).baseScore}</div>
                <div class="eg-stat-lbl">本级基础分</div>
              </div>
            </div>
            <div class="eg-bars" aria-label={`${challengeMaxLevel} 关进度`}>
              {displayLevels.slice(0, challengeMaxLevel).map((l) => (
                <div class="eg-bar-wrap" key={l.level}>
                  <div
                    class={`eg-bar${l.level < bestLevel ? ' done' : l.level === bestLevel ? ' cur' : ''}`}
                    style={{ height: `${10 + l.level * 4}px` }}
                  />
                  <span class="eg-bar-lbl">{l.badge}</span>
                </div>
              ))}
            </div>
            <div class="tiny" style={{ color: 'rgba(255,255,255,0.76)', marginBottom: '10px', textAlign: 'center' }}>
              计分规则：1–{challengeMaxLevel} 级基础分 {displayLevels.slice(0, challengeMaxLevel).map((l) => l.baseScore).join('/')} + 剩余秒数，每答对 {CHALLENGE_UPGRADE_STEP} 题升 1 级
            </div>
            <button class="eg-hero-btn" type="button" onClick={startChallenge} disabled={poolLoading}>
              {poolLoading
                ? '题库加载中…'
                : `开始挑战（烧心3次就嘎 · ${manifest ? `${manifest.challengeCount}题` : `${SAMPLE_PUZZLES.length}题`}）`}
            </button>
          </section>

          <button class="eg-pk-entry" type="button" onClick={() => setScreen('pk_lobby')}>
            <span class="eg-pk-icon" aria-hidden="true">⚔</span>
            <span class="grow">
              <span class="eg-pk-name">VCF 多人 PK</span>
              <span class="eg-pk-sub">同题竞速，2–8 人房间 · {PERSISTENT_PK_ROOMS.length} 房等待中</span>
            </span>
            <span class="eg-pk-go">进入</span>
          </button>

          <Link class="eg-pk-entry eg-fun-entry" href="/plaza?kind=vcf&style=fun">
            <span class="eg-pk-icon" aria-hidden="true">字</span>
            <span class="grow">
              <span class="eg-pk-name">趣味 VCF</span>
              <span class="eg-pk-sub">用棋子摆成字的冲四残局，也能自己出</span>
            </span>
            <span class="eg-pk-go">进入</span>
          </Link>

          <div class="eg-sec-head">
            <span class="eg-sec-title">练习题</span>
            <span class="tiny muted">不限时，慢慢做</span>
          </div>
          <div class="eg-rows">
            <button class="eg-row eg-row-vcf" type="button" onClick={() => setScreen('vcf_practice')}>
              <MiniBoard kind="vcf" />
              <span class="grow">
                <span class="eg-row-name">VCF 练习</span>
                <span class="eg-row-sub">连续冲四取胜 · 按手数分 {displayLevels.length} 级</span>
              </span>
              <span class="eg-row-count num">{manifest ? manifest.totalUnique : SAMPLE_PUZZLES.length}<small>题</small></span>
            </button>
            {manifest?.hardCount ? (
              <button class="eg-row eg-row-hard" type="button" disabled={poolLoading} onClick={() => void openHard()}>
                <MiniBoard kind="vcf" />
                <span class="grow">
                  <span class="eg-row-name">困难模式</span>
                  <span class="eg-row-sub">只告诉你谁先走 · 错路又深又多</span>
                </span>
                <span class="eg-row-count num">{manifest.hardCount}<small>题</small></span>
              </button>
            ) : null}
            <button class="eg-row eg-row-ss" type="button" onClick={() => setScreen('sanshou')}>
              <MiniBoard kind="sanshou" />
              <span class="grow">
                <span class="eg-row-name">VCT 残局</span>
                <span class="eg-row-sub">活三、四三抢先手 · 按题集分类</span>
              </span>
              {sanshouTotal ? <span class="eg-row-count num">{sanshouTotal}<small>题</small></span> : null}
            </button>
          </div>
        </>
      )}

      {screen === 'vcf_practice' && (
        <>
          <div class="eg-sec-head">
            <span class="eg-sec-title">分级练习</span>
            <span class="tiny muted">已收录 {manifest ? manifest.totalUnique : SAMPLE_PUZZLES.length} 道题</span>
          </div>

          <div class="eg-level-grid">
            {displayLevels.map((l) => {
              const total = manifest?.levels[String(l.level)]?.practice ?? l.totalCount;
              return (
                <button class="eg-level-card" type="button" key={l.level} onClick={() => openPracticeSelect(l.level)}>
                  <div class="eg-level-top">
                    <span class="eg-level-badge">{l.badge}</span>
                    <span class="eg-level-moves">{l.movesLabel}</span>
                  </div>
                  <div class="eg-level-bottom">
                    <span class="eg-level-name">{l.name}</span>
                    <span class="eg-level-count num">{total} 题</span>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {screen === 'sanshou' && <SanshouView seen={sanshouSeen} onSee={seeSanshouAnswer} />}

      {/* 第 2 屏：限时挑战 */}
      {screen === 'challenge' && (
        <>
          <div class="eg-hud">
            <CountdownRing left={timeLeft} total={timeTotal} />
            <div class="grow">
              <div class="bold small">残局闯关 · 等级{curPuzzle.level}</div>
              <div class="tiny muted">
                {curPuzzle.side === 'black' ? '黑先' : '白先'} ·{' '}
                {curPuzzle.level >= 12
                  ? '25手+'
                  : `${curPuzzle.kind === 'white_forbidden' ? '抓禁' : '连五'} ${curPuzzle.ply ?? curPuzzle.maxDepth * 2 - 1} 手`}
                {' · '}当前 {score} 分
              </div>
            </div>
            <div class="eg-hearts" aria-label={`剩余 ${hearts} 条命`}>
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  class={`eg-heart-icon${burnIdx === i ? ' burning' : ''}`}
                  style={{ color: i < hearts ? '#e11d48' : 'var(--line-strong)' }}
                >
                  ♥
                </span>
              ))}
            </div>
          </div>
          {flashRow()}
          <div class="board-wrap">
            <div class="eg-board-box">
              <Board stones={stones} onPick={onBoardPick} showCoords />
              {boardTip && <div class="eg-overlay-tip" key={tipKey}><span>{boardTip}</span></div>}
              {boardResult === 'win' && <div class="eg-overlay-win"><span>胜利</span></div>}
              {boardResult === 'lose' && <div class="eg-overlay-lose"><span>失败</span></div>}
            </div>
          </div>
          <div class="eg-actions">
            <button class="btn" type="button" disabled={boardResult !== null || replyBusy} onClick={() => handleChallengeMistake('跳过本题')}>
              跳过（烧1<span class="eg-heart-red">♥</span>）
            </button>
            <button class="btn btn-primary" type="button" onClick={() => leave('result')}>提前结算</button>
          </div>
        </>
      )}

      {/* 第 3 屏：挑战结算 */}
      {screen === 'result' && (
        <div class="pad stack eg-result-pop" style={{ paddingTop: '14px' }}>
          <div class="card" style={{ padding: '18px', textAlign: 'center' }}>
            <div class="tiny muted">本轮得分</div>
            <div style={{ fontSize: '42px', fontWeight: 800, color: '#1b2f52', lineHeight: 1.15 }} class="num">{score}</div>
            <div class="small muted" style={{ marginTop: '6px' }}>
              答对 {runLog.filter((r) => r.ok).length} / {runLog.length} 题 · 最高到达 {challengeLevel} 级 · 历史最高 {bestScore} 分
            </div>
          </div>

          <div class="stack">
            {runLog.map((item, idx) => (
              <div class={`eg-result-row${item.ok ? '' : ' err'}`} key={idx}>
                <div class="grow">
                  <div class="bold small">{item.puzzle.title}</div>
                  <div class="tiny muted">{item.ok ? `✓ ${item.note}` : `✗ ${item.note}`} · 用时 {item.usedSec}s</div>
                </div>
                <button
                  class="btn btn-sm"
                  type="button"
                  onClick={() => {
                    loadBoardForPuzzle(item.puzzle, drillScreen(item.puzzle), 0);
                  }}
                >
                  再练这题
                </button>
              </div>
            ))}
          </div>

          <div class="eg-actions" style={{ padding: '6px 0 0' }}>
            <button class="btn" type="button" onClick={() => setScreen('home')}>回主页</button>
            <button class="btn" type="button" onClick={shareResult}>分享</button>
            <button class="btn btn-primary" type="button" onClick={startChallenge}>再来一轮</button>
          </div>
          {flash && <div class={`eg-flash ${flash.kind}`} style={{ margin: 0 }}>{flash.text}</div>}
        </div>
      )}

      {/* 第 5 屏：练习选题 */}
      {screen === 'select' && (
        <>
          <div class="eg-filter-row">
            {([
              ['all', '全部'],
              ['black_five', '黑先VCF'],
              ['white_five', '白先VCF'],
              ['white_forbidden', '白先抓禁'],
            ] as const).map(([id, label]) => (
              <button key={id} class={`chip${filter === id ? ' on' : ''}`} type="button" onClick={() => { setFilter(id); setPracticePage(0); }}>
                {label}
              </button>
            ))}
          </div>
          {poolLoading ? (
            <div class="eg-preview-note" style={{ textAlign: 'center', padding: '24px' }}>正在加载第 {selectedLevel} 级练习题库…</div>
          ) : filteredNumbers.length === 0 ? (
            <div class="eg-preview-note" style={{ textAlign: 'center', padding: '28px 16px' }}>
              当前等级暂无练习题
            </div>
          ) : (
            <>
              <div class="eg-num-grid">
                {pagedPracticeItems.map((item) => (
                  <button
                    key={item.puzzle.id}
                    type="button"
                    class={`eg-num-cell${item.solved ? ' solved' : ''}${item.isForbidden ? ' forbidden' : ''}`}
                    onClick={() => openPracticePuzzle(item.idx)}
                  >
                    <span>{item.num}</span>
                    {item.isForbidden && <span style={{ fontSize: '9px', fontWeight: 600 }}>禁</span>}
                  </button>
                ))}
              </div>
              {totalPracticePages > 1 && (
                <div class="eg-actions" style={{ paddingTop: '8px', justifyContent: 'center', alignItems: 'center' }}>
                  <button class="btn btn-sm" type="button" disabled={practicePage <= 0} onClick={() => setPracticePage((p) => Math.max(0, p - 1))}>
                    上一页
                  </button>
                  <span class="tiny muted num" style={{ padding: '0 10px' }}>
                    {practicePage + 1} / {totalPracticePages}（共 {filteredNumbers.length} 题）
                  </span>
                  <button class="btn btn-sm" type="button" disabled={practicePage + 1 >= totalPracticePages} onClick={() => setPracticePage((p) => Math.min(totalPracticePages - 1, p + 1))}>
                    下一页
                  </button>
                </div>
              )}
              <div class="eg-preview-note">
                绿色表示已解，红字标「禁」为白先抓禁题。当前共 {filteredNumbers.length} 题。
              </div>
            </>
          )}
        </>
      )}

      {/* 第 6 屏：练习做题 */}
      {(screen === 'practice' || screen === 'hard') && (
        <>
          <div class="eg-hud">
            <div class="grow">
              <div class="bold small">{screen === 'hard' ? '困难模式' : `残局闯关 · 等级${curPuzzle.level}`}</div>
              <div class="tiny muted">
                {curPuzzle.side === 'black' ? '黑先' : '白先'}
                {screen === 'hard'
                  ? ''
                  : curPuzzle.level >= 12
                    ? ' · 25手+'
                    : ` · ${curPuzzle.kind === 'white_forbidden' ? '抓禁' : '连五'} ${curPuzzle.ply ?? curPuzzle.maxDepth * 2 - 1} 手`}
                {' · '}练习模式（不烧<span class="eg-heart-red">♥</span>）
              </div>
            </div>
            <button
              type="button"
              class={`chip${bookIds.has(curPuzzle.id) ? ' on' : ''}`}
              style={{ minHeight: '32px', padding: '0 10px', fontSize: '13px', flexShrink: 0 }}
              onClick={() => toggleBook(curPuzzle)}
              aria-label={bookIds.has(curPuzzle.id) ? '从错题本移出' : '加入错题本'}
            >
              {bookIds.has(curPuzzle.id) ? '✓ 错题本' : '＋ 错题本'}
            </button>
          </div>
          {flashRow()}
          <div class="board-wrap">
            <div class="eg-board-box">
              <Board stones={stones} onPick={onBoardPick} hints={hints} showCoords answerSteps={showAnswer ? answerSteps : undefined} />
              {boardTip && <div class="eg-overlay-tip" key={tipKey}><span>{boardTip}</span></div>}
              {boardResult === 'win' && <div class="eg-overlay-win"><span>胜利</span></div>}
              {boardResult === 'lose' && <div class="eg-overlay-lose"><span>失败</span></div>}
            </div>
          </div>
          {showAnswer && answerLine.length > 0 && (
            <div class="eg-answer-bar" aria-label="正确答案步骤">
              <span class="tiny muted">参考答案：</span>
              {answerLine.map((coord, i) => {
                const stone = i % 2 === 0 ? curPuzzle.side : otherStone(curPuzzle.side);
                const isEnd = i === answerLine.length - 1;
                return (
                  <span class="eg-answer-step" key={`${i}-${coord}`}>
                    <span class={`eg-answer-badge ${stone === 'black' ? 'bk' : 'wh'}${isEnd ? ' end' : ''}`}>{i + 1}</span>
                    <span>{coord}</span>
                  </span>
                );
              })}
            </div>
          )}
          <div class="eg-actions">
            {(() => {
              const rule = getAnswerRule(curPuzzle.level);
              const disabledLook = rule.answerQuota === 0 && rule.answerEarnEvery === 0;
              const left = getLevelAnsQuota(curPuzzle.level);
              return (
                <button class="btn eg-ans-btn" type="button" onClick={togglePracticeAnswer}>
                  {showAnswer ? '隐藏答案' : '看答案'}
                  {!disabledLook && !ansSeen.has(curPuzzle.id) ? (
                    <span class="eg-ans-badge">{left}</span>
                  ) : null}
                </button>
              );
            })()}
            <button class="btn" type="button" onClick={shareHelp}>求助</button>
            <button class="btn" type="button" onClick={() => loadBoardForPuzzle(curPuzzle, drillScreen(curPuzzle), 0)}>重来</button>
            <button
              class="btn btn-primary"
              type="button"
              onClick={openNextPracticePuzzle}
            >
              下一题
            </button>
          </div>
          {ansConfirmOpen && (() => {
            const rule = getAnswerRule(curPuzzle.level);
            const lvlKey = String(curPuzzle.level);
            const done = ansCorrectByLvl[lvlKey] ?? 0;
            const remain = getLevelAnsQuota(curPuzzle.level);
            const needMore = rule.answerEarnEvery > 0 ? rule.answerEarnEvery - (done % rule.answerEarnEvery) : 0;
            return (
              <div class="eg-ans-backdrop" onClick={() => setAnsConfirmOpen(false)}>
                <div
                  class="eg-ans-dialog"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="eg-ans-title"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div class="eg-ans-icon" aria-hidden="true">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M9 18h6" />
                      <path d="M10 22h4" />
                      <path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2v.3h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2z" />
                    </svg>
                  </div>
                  <h3 id="eg-ans-title" class="eg-ans-title">要消耗 1 次看答案吗？</h3>
                  <p class="eg-ans-sub">
                    当前剩余<span class="eg-ans-sub-num">{remain}</span>次，解锁后本题可随时展开/收起
                  </p>
                  {rule.answerEarnEvery > 0 ? (
                    <div class="eg-ans-earn">
                      <span>再答对</span>
                      <span class="eg-ans-num">{needMore}</span>
                      <span>题，就再送 1 次哦</span>
                    </div>
                  ) : null}
                  <div class="eg-ans-actions">
                    <button class="btn" type="button" onClick={() => setAnsConfirmOpen(false)}>再想想</button>
                    <button class="btn btn-primary" type="button" onClick={confirmShowAnswer}>看答案</button>
                  </div>
                </div>
              </div>
            );
          })()}
        </>
      )}

      {/* 第 7 屏：PK 入口 */}
      {screen === 'pk_lobby' && (
        <div class="pad stack" style={{ paddingTop: '14px' }}>
          <div class="row">
            <button class="btn btn-primary grow" type="button" onClick={createPkRoom}>+开个房间</button>
            <button class="btn grow" type="button" disabled>匹配对手 · 以后</button>
          </div>
          <div class="row">
            <input
              class="input grow"
              placeholder="输入 6 位房间号"
              value={pkRoomCode}
              onInput={(e) => {
                setPkRoomCode((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6));
                if (pkLobbyTip) setPkLobbyTip('');
              }}
              maxLength={6}
            />
            <button class="btn" type="button" onClick={joinPkRoom}>加入</button>
          </div>
          {pkLobbyTip && (
            <div class="tiny" style={{ color: '#b42318' }}>{pkLobbyTip}</div>
          )}
          <div class="bold small" style={{ marginTop: '6px' }}>等待中的房间</div>
          <div class="stack" style={{ gap: '8px' }}>
            {PERSISTENT_PK_ROOMS.map((r) => (
              <div class="eg-pk-room-item" key={r.code}>
                <div class="grow">
                  <div class="bold small">{r.title} <span class="tiny muted num">#{r.code}</span></div>
                  <div class="tiny muted" style={{ marginTop: '2px' }}>
                    房主 {r.hostName} · {r.count} 题 · 每题 {r.seconds} 秒 · {r.seated}/{r.maxSeats} 人
                  </div>
                </div>
                <div class="row" style={{ gap: '6px', flex: 'none' }}>
                  <button class="btn btn-sm" type="button" onClick={() => joinPersistentPkRoom(r, true)}>
                    观战
                  </button>
                  <button class="btn btn-sm btn-primary" type="button" onClick={() => joinPersistentPkRoom(r, false)}>
                    加入
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 第 8 屏：PK 房间 */}
      {screen === 'pk_room' && (() => {
        const isHost = pkRole === 'host';
        const seatedPlayers = pkSeatedPlayers;
        const allReady = pkAllReadyInRoom;
        return (
          <>
            <div class="pad" style={{ paddingBottom: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span class="bold small">房间号：{pkActiveCode || '------'}</span>
              <span class="tiny muted">{pkSeated ? (isHost ? '你是房主 · 已上座' : '已上座') : '观战席'}</span>
            </div>
            <div class="eg-seat-row">
              {Array.from({ length: pkSeats }, (_, i) => {
                const p = seatedPlayers[i] ?? null;
                return (
                  <div class={`eg-seat-box${p ? ' taken' : ''}`} key={i}>
                    {p ? (
                      <>
                        <div class="eg-avatar">{p.name[0]}</div>
                        <span class="bold">{p.name}</span>
                        <span class="tiny" style={{ color: p.ready ? 'var(--ok)' : 'var(--muted)' }}>
                          {p.isHost ? (p.ready ? '房主 · 已准备' : '房主') : p.ready ? '已准备' : '未准备'}
                        </span>
                      </>
                    ) : (
                      <>
                        <div style={{ width: '34px', height: '34px', borderRadius: '50%', border: '1px dashed #bdb5a4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+</div>
                        <span>空位</span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            <div class="pad stack">
              <div class="card" style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div class="row" style={{ justifyContent: 'space-between' }}>
                  <span class="small muted">人数上限（2–8 人真人）</span>
                  {isHost ? (
                    <div class="row" style={{ gap: '6px', alignItems: 'center' }}>
                      <button
                        type="button"
                        class="chip"
                        style={{ minHeight: '28px', minWidth: '30px', padding: '0 8px' }}
                        disabled={pkSeats <= Math.max(2, seatedPlayers.length)}
                        onClick={() => setPkSeats((n) => Math.max(2, seatedPlayers.length, n - 1))}
                      >
                        −
                      </button>
                      <span class="bold small num" style={{ minWidth: '36px', textAlign: 'center' }}>{pkSeats} 人</span>
                      <button
                        type="button"
                        class="chip"
                        style={{ minHeight: '28px', minWidth: '30px', padding: '0 8px' }}
                        disabled={pkSeats >= 8}
                        onClick={() => setPkSeats((n) => Math.min(8, n + 1))}
                      >
                        +
                      </button>
                    </div>
                  ) : (
                    <span class="bold small num">{pkSeats} 人</span>
                  )}
                </div>
                <div class="row" style={{ justifyContent: 'space-between' }}>
                  <span class="small muted">题数</span>
                  {isHost ? (
                    <div class="row" style={{ gap: '4px', flexWrap: 'wrap' }}>
                      {pkCountOptions.map((n) => (
                        <button key={n} type="button" class={`chip${pkCount === n ? ' on' : ''}`} style={{ minHeight: '28px', fontSize: '12px', padding: '0 10px' }} onClick={() => setPkCount(n)}>{n}题</button>
                      ))}
                    </div>
                  ) : (
                    <span class="bold small num">{pkCount}题</span>
                  )}
                </div>
                <div class="row" style={{ justifyContent: 'space-between' }}>
                  <span class="small muted">每题限时</span>
                  {isHost ? (
                    <div class="row" style={{ gap: '4px' }}>
                      {[30, 45, 60].map((s) => (
                        <button key={s} type="button" class={`chip${pkSec === s ? ' on' : ''}`} style={{ minHeight: '28px', fontSize: '12px', padding: '0 10px' }} onClick={() => setPkSec(s)}>{s}s</button>
                      ))}
                    </div>
                  ) : (
                    <span class="bold small num">{pkSec}s</span>
                  )}
                </div>
              </div>
              {pkCountdown !== null ? (
                <div class="eg-flash info" style={{ textAlign: 'center', fontWeight: 800 }}>
                  全员已准备，{pkCountdown} 秒后自动开始{pkSeated ? '（点「取消准备」可打断）' : '，你在观战席'}
                </div>
              ) : !allReady ? (
                <div class="tiny muted" style={{ textAlign: 'center' }}>
                  至少 2 人且全员准备后，等待 3 秒自动开始 PK
                </div>
              ) : null}
              <div class="row">
                {pkSeated ? (
                  <>
                    <button
                      class="btn grow"
                      type="button"
                      onClick={() => {
                        setPkReady(false);
                        setPkCountdown(null);
                        setPkSeated(false);
                      }}
                    >
                      下来观战
                    </button>
                    <button
                      class={`btn grow${pkReady ? ' btn-ok-soft' : ' btn-primary'}`}
                      type="button"
                      disabled={poolLoading}
                      onClick={() => setPkReady((r) => !r)}
                    >
                      {pkReady ? '取消准备' : '准备'}
                    </button>
                  </>
                ) : (
                  <button
                    class="btn btn-primary grow"
                    type="button"
                    onClick={() => setPkSeated(true)}
                  >
                    上去打PK
                  </button>
                )}
              </div>
            </div>
          </>
        );
      })()}

      {/* 第 9 屏：PK 做题 */}
      {screen === 'pk_play' && (() => {
        const watching = !pkSeated;
        // 观众不在选手里：列出其他选手，每人下面一个「切换」看他的进度
        const pkPlayers = watching ? MOCK_PK_PLAYERS.filter((p) => p.name !== '你') : MOCK_PK_PLAYERS;
        const watchedPlayer = pkPlayers[pkWatchIdx] ?? pkPlayers[0]!;
        return (
          <>
            <div class="eg-pk-strip">
              {pkPlayers.map((p, i) => (
                <div class={`eg-pk-pill${watching ? (i === pkWatchIdx ? ' me' : '') : i === 0 ? ' me' : ''}`} key={p.name}>
                  <span class="bold">{p.name}</span>
                  <span style={{ color: p.status.startsWith('✓') ? 'var(--ok)' : p.status.startsWith('✗') ? '#b42318' : 'var(--muted)' }}>
                    {i === 0 && !watching ? (solvedCurrent ? '✓ 完成' : '做题中') : p.status}
                  </span>
                  {watching ? (
                    <button
                      type="button"
                      class={`chip${i === pkWatchIdx ? ' on' : ''}`}
                      style={{ minHeight: '22px', fontSize: '11px', padding: '0 8px', marginTop: '2px' }}
                      onClick={() => setPkWatchIdx(i)}
                    >
                      {i === pkWatchIdx ? '查看中' : '切换'}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
            <div class="eg-hud">
              <CountdownRing left={timeLeft} total={timeTotal} />
              <div class="grow">
                <div class="bold small">残局闯关 · 等级{curPuzzle.level}</div>
                <div class="tiny muted">
                  {curPuzzle.side === 'black' ? '黑先' : '白先'} ·{' '}
                  {curPuzzle.level >= 12
                    ? '25手+'
                    : `${curPuzzle.kind === 'white_forbidden' ? '抓禁' : '连五'} ${curPuzzle.ply ?? curPuzzle.maxDepth * 2 - 1} 手`}
                  {' · '}
                  {watching ? `正在观看 ${watchedPlayer.name} 的进度` : '同题竞速 · 互不可见落子'}
                </div>
              </div>
            </div>
            {flashRow()}
            <div class="board-wrap">
              <div class="eg-board-box">
                <Board stones={stones} onPick={watching ? undefined : onBoardPick} showCoords />
                {boardTip && <div class="eg-overlay-tip" key={tipKey}><span>{boardTip}</span></div>}
                {boardResult === 'win' && <div class="eg-overlay-win"><span>胜利</span></div>}
                {boardResult === 'lose' && <div class="eg-overlay-lose"><span>失败</span></div>}
              </div>
            </div>
            <div class="eg-actions">
              <button class="btn btn-primary" type="button" onClick={() => leave('pk_result')}>查看排名</button>
            </div>
          </>
        );
      })()}

      {/* 第 10 屏：PK 排名 */}
      {screen === 'pk_result' && (
        <div class="pad stack" style={{ paddingTop: '14px' }}>
          {sortedPkPlayers.map((p, rank) => (
            <div class="eg-result-row" key={p.name}>
              <div class="bold" style={{ width: '24px', color: rank === 0 ? '#b4540a' : 'var(--muted)' }}>#{rank + 1}</div>
              <div class="grow">
                <div class="bold small">{p.name}</div>
                <div class="tiny muted">
                  答对 {p.results.filter(Boolean).length}/{pkCount} · 总用时 {p.time || 68}s
                </div>
              </div>
              <div class="row" style={{ gap: '3px', fontSize: '12px' }}>
                {p.results.map((ok, i) => (
                  <span key={i} style={{ color: ok ? 'var(--ok)' : '#b42318', fontWeight: 700 }}>
                    {ok ? '✓' : '✗'}
                  </span>
                ))}
              </div>
            </div>
          ))}
          <div class="eg-actions" style={{ padding: '6px 0 0' }}>
            <button class="btn" type="button" onClick={() => openPracticeSelect(1)}>看这 {pkCount} 题</button>
            <button class="btn" type="button" onClick={() => setScreen('pk_lobby')}>返回大厅</button>
            <button class="btn btn-primary" type="button" onClick={() => setScreen('pk_room')}>再来一局</button>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
