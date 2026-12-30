import { useEffect, useRef, useState } from 'preact/hooks';
import { SingleTip } from '../components/SingleTip.tsx';
import { go, up, useSearch } from '../nav.ts';
import { useDoing } from '../presence.ts';
import { Board as RuleBoard, BOARD_SIZE, FORBIDDEN_NAMES, getRule, otherStone, parseCoord, type Point, type RuleId, type SanshouQuiz, type Stone } from '@renju/core';
import { localMove } from '@renju/engine/browser';
import { Board, type BoardStone } from '../components/Board.tsx';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { engineCandidates, engineUsable, warmEngine, type AnalyzeProgress } from '../engine/analyze.ts';
import { playBlocked, playResult, playStone } from '../sound.ts';
import { loadSite } from '../site.ts';
import { track } from '../track.ts';
import { QuizPlay } from './QuizPlay.tsx';

/** 三手胜题（/sanshou/set-<key>.json 里的一道，字段同服务端 SanshouPuzzle） */
export interface SanshouPuzzle {
  id: string;
  set: string;
  no: number;
  source: string;
  book: string;
  author: string;
  goal: string;
  winIn: number | null;
  difficulty: string;
  stars: number | null;
  side: Stone;
  black: string[];
  white: string[];
  tags: string[];
  answer: string[];
  explain: string;
  note: string;
  link: string;
  alsoIn: string[];
  /** 做棋题才有：先判断再下一手 */
  quiz?: SanshouQuiz;
}

interface SanshouSet {
  name: string;
  key: string;
  count: number;
  black: number;
  white: number;
  goals: string[];
  /** 分类：玩家端按它分组 */
  group: string;
  difficulties: string[];
}

const cache = new Map<string, Promise<unknown>>();
/** 读 /sanshou/ 下的文件，同一个只读一次，失败了下次重读 */
function loadJson<T>(name: string): Promise<T> {
  let p = cache.get(name) as Promise<T> | undefined;
  if (!p) {
    p = fetch(`/sanshou/${name}`, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<T>;
    });
    p.catch(() => cache.delete(name));
    cache.set(name, p);
  }
  return p;
}

export function initialStones(p: SanshouPuzzle): BoardStone[] {
  const out: BoardStone[] = [];
  for (const [list, stone] of [[p.black, 'black'], [p.white, 'white']] as const) {
    for (const c of list) {
      const pt = parseCoord(c);
      if (pt) out.push({ ...pt, stone });
    }
  }
  return out;
}

export const sideName = (s: Stone) => (s === 'black' ? '黑先' : '白先');

/** 残局页的「三手胜」tab：题集 → 题目列表 → 做题 */
/** 三手胜题目总数（残局主页横条上显示） */
export function loadSanshouTotal(): Promise<number> {
  return loadJson<SanshouIndex>('index.json').then((d) => d.sets.reduce((n, x) => n + x.count, 0));
}

/** 三手胜里的三层（题集列表 → 题集 → 做题）记在网址里：?s=sanshou&set=题集&p=第几题 */
function sanshouUrl(set?: string | null, p?: number | null): string {
  return `/endgame?s=sanshou${set ? `&set=${set}` : ''}${set && p != null ? `&p=${p}` : ''}`;
}

/** 三手胜里的上一层：做题 → 题集 → 题集列表；已经在题集列表返回 null */
export function sanshouParent(search: string): string | null {
  const q = new URLSearchParams(search);
  const set = q.get('set');
  if (!set) return null;
  return q.has('p') ? sanshouUrl(set) : sanshouUrl();
}

interface SanshouIndex {
  sets: SanshouSet[];
  /** 每人每天能看几道题的答案 */
  answersPerDay: number;
  /** 防守方现场算的节点数和最长秒数 */
  defendNodes: number;
  defendSeconds: number;
}

/** seen：今天看过答案的题；onSee：记下看了这题的答案 */
export function SanshouView({ seen, onSee }: { seen: string[]; onSee: (id: string) => void }) {
  const [answersPerDay, setAnswersPerDay] = useState(0);
  const [defend, setDefend] = useState<{ nodes: number; seconds: number }>({ nodes: 1_700_000, seconds: 8 });
  const [sets, setSets] = useState<SanshouSet[] | null>(null);
  const [err, setErr] = useState(false);
  const [list, setList] = useState<SanshouPuzzle[] | null>(null);
  const q = new URLSearchParams(useSearch());
  const setKey = q.get('set');
  const pNo = q.get('p');
  const idx = pNo && /^\d+$/.test(pNo) ? Number(pNo) : null;
  const open = sets?.find((x) => x.key === setKey) ?? null;
  useDoing(open && `${open.name}${idx !== null ? ` 第 ${idx + 1} 题` : ''}`);

  useEffect(() => {
    loadJson<SanshouIndex>('index.json').then((d) => {
      setSets(d.sets);
      setAnswersPerDay(d.answersPerDay);
      setDefend({ nodes: d.defendNodes, seconds: d.defendSeconds });
    }, () => setErr(true));
  }, []);
  useEffect(() => {
    setList(null);
    if (setKey) loadJson<{ puzzles: SanshouPuzzle[] }>(`set-${setKey}.json`).then((d) => setList(d.puzzles), () => setErr(true));
  }, [setKey]);

  const openSet = (s: SanshouSet) => go(sanshouUrl(s.key));
  const setIdx = (i: number | null) => (i === null ? up(sanshouUrl(setKey)) : go(sanshouUrl(setKey, i)));

  if (err) return <p class="muted center" style={{ padding: '40px 16px' }}>题库读不到，稍后再试</p>;
  if (!sets) return <p class="muted center" style={{ padding: '40px 16px' }}>加载中…</p>;
  if (sets.length === 0) return <p class="muted center" style={{ padding: '40px 16px' }}>还没有题</p>;

  if (open && list && idx !== null && list[idx]?.quiz) {
    return <QuizPlay key={list[idx].id} puzzle={list[idx]} quiz={list[idx].quiz} index={idx} total={list.length} onBack={() => setIdx(null)} onGo={(i) => go(sanshouUrl(setKey, i), true)} />;
  }
  if (open && list && idx !== null && list[idx]) {
    return <SanshouPlay key={list[idx].id} puzzle={list[idx]} index={idx} total={list.length} answersLeft={Math.max(0, answersPerDay - seen.length)} defend={defend} seen={seen.includes(list[idx].id)} onSee={onSee} onBack={() => setIdx(null)} onGo={(i) => go(sanshouUrl(setKey, i), true)} />;
  }
  if (open) {
    return (
      <div class="ss-wrap">
        <button type="button" class="ss-back" onClick={() => up(sanshouUrl())}>‹ {open.name}</button>
        {!list ? (
          <p class="muted center" style={{ padding: '30px 0' }}>加载中…</p>
        ) : (
          <div class="ss-grid">
            {list.map((p, i) => (
              <button type="button" class="ss-cell" key={p.id} onClick={() => setIdx(i)}>
                <BoardThumb stones={initialStones(p)} />
                <span class="ss-cell-foot">
                  <span class="num bold">{p.no}</span>
                  <span class="tiny muted">{sideName(p.side)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }
  // 按分类分组：组的先后按组里第一个题集在后台排的位置，超难题总在最后
  const groups: { name: string; sets: SanshouSet[] }[] = [];
  for (const x of sets) {
    const g = groups.find((y) => y.name === x.group);
    if (g) g.sets.push(x);
    else groups.push({ name: x.group, sets: [x] });
  }
  groups.sort((a, b) => Number(a.name === '超难题') - Number(b.name === '超难题'));
  return (
    <div class="ss-wrap">
      {groups.map((g) => (
        <section class="ss-group" key={g.name}>
          <div class="ss-group-head">
            <span class="ss-group-name">{g.name}</span>
            <span class="tiny muted">{g.sets.length} 个题集 · {g.sets.reduce((n, x) => n + x.count, 0)} 题</span>
          </div>
          {g.sets.map((s) => (
            <button type="button" class="ss-set" key={s.key} onClick={() => openSet(s)}>
              <div class="ss-set-top">
                <span class="ss-set-name">{s.name}</span>
                <span class="ss-set-count num">{s.count} 题</span>
              </div>
              <div class="ss-chips">
                {[...s.goals, ...s.difficulties].map((t) => <span class="ss-chip" key={t}>{t}</span>)}
                {s.black ? <span class="ss-chip">黑先 {s.black}</span> : null}
                {s.white ? <span class="ss-chip">白先 {s.white}</span> : null}
              </div>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

/** 盘面上的子排成一串着法（黑白交替），给引擎用；子数不是正常对局的返回 null */
function asMoves(stones: BoardStone[]): Point[] | null {
  const b = stones.filter((s) => s.stone === 'black');
  const w = stones.filter((s) => s.stone === 'white');
  if (b.length !== w.length && b.length !== w.length + 1) return null;
  const out: Point[] = [];
  for (let i = 0; i < b.length; i++) {
    out.push({ x: b[i]!.x, y: b[i]!.y });
    if (w[i]) out.push({ x: w[i]!.x, y: w[i]!.y });
  }
  return out;
}

function ruleBoard(stones: BoardStone[]): RuleBoard {
  const b = new RuleBoard();
  for (const s of stones) b.place(s.x, s.y, s.stone);
  return b;
}

/** 一步就能连五的点 */
function fivePoints(stones: BoardStone[], stone: Stone, ruleId: RuleId): Point[] {
  const board = ruleBoard(stones);
  const rule = getRule(ruleId);
  const out: Point[] = [];
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      if (!board.isEmpty(x, y)) continue;
      board.place(x, y, stone);
      if (rule.isWin(board, x, y, stone)) out.push({ x, y });
      board.remove(x, y);
    }
  }
  return out;
}

/**
 * AI（防守方）走一步。自己能连五就连；对方冲四只有一个挡点就直接挡（黑棋挡点是禁手时交给引擎）；
 * 其余用 Rapfi 按后台三手胜防守的计算量和最长秒数找最佳点（反四、抓禁、挡哪头都由引擎算，要输时挑杀路最长的），用不了 Rapfi 就用简易算法。
 * usedMs：这道题这一轮里引擎已经用了多久，按「大师」的一盘总时间算剩余时间交给引擎分配。
 * escaped：引擎算出防守方不会输了（必胜，或胜率到 ESCAPED 以上），说明进攻方刚才那步走错了。
 */
async function defenderMove(stones: BoardStone[], ruleId: RuleId, defend: { nodes: number; seconds: number }, usedMs: number, onProgress: (p: AnalyzeProgress) => void): Promise<{ move: Point; escaped: boolean } | null> {
  const toMove: Stone = stones.filter((s) => s.stone === 'black').length > stones.filter((s) => s.stone === 'white').length ? 'white' : 'black';
  const win = fivePoints(stones, toMove, ruleId);
  if (win[0]) return { move: win[0], escaped: false };
  const block = fivePoints(stones, otherStone(toMove), ruleId);
  if (block.length === 1 && !(toMove === 'black' && getRule(ruleId).forbidden(ruleBoard(stones), block[0]!.x, block[0]!.y, 'black'))) return { move: block[0]!, escaped: false };
  const moves = asMoves(stones);
  if (!moves) return null;
  if (engineUsable(ruleId)) {
    // 一盘的时间按「大师」的一盘总时间，交给引擎分配每步；防守一律全力（棋力 100%）
    const matchSeconds = (await loadSite()).bots.strength[5].matchSeconds;
    const match = matchSeconds ? { totalMs: matchSeconds * 1000, leftMs: Math.max(1, matchSeconds * 1000 - usedMs) } : undefined;
    const cands = await engineCandidates(ruleId, moves, { nodes: defend.nodes, maxSeconds: defend.seconds, match, nbest: 1, stopWhen: 'win', tag: '三手胜·防守', source: 'room' }, onProgress);
    const c = cands[0];
    if (c) return { move: c.move, escaped: c.mate !== undefined ? c.mate > 0 : c.winrate >= ESCAPED };
  }
  const local = localMove({ rule: ruleId, stones: stones.map((s) => ({ ...s })), toMove }, 3);
  return local ? { move: local, escaped: false } : null;
}

/** 防守方胜率到这么多，就算进攻方走错了 */
const ESCAPED = 0.3;

type Result = 'win' | 'lose' | null;

function SanshouPlay({ puzzle, index, total, answersLeft, defend, seen, onSee, onBack, onGo }: { puzzle: SanshouPuzzle; index: number; total: number; answersLeft: number; defend: { nodes: number; seconds: number }; seen: boolean; onSee: (id: string) => void; onBack: () => void; onGo: (i: number) => void }) {
  const me = puzzle.side;
  // 题库里的题都按有禁手出
  const ruleId: RuleId = 'renju';
  // 对方的子排在最后：开局时对方的一颗子上带红色三角，一眼看出轮到谁下
  const base = initialStones(puzzle).sort((a, b) => Number(a.stone !== me) - Number(b.stone !== me));
  const [moves, setMoves] = useState<BoardStone[]>([]);
  const [thinking, setThinking] = useState<string | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [showAnswer, setShowAnswer] = useState(false);
  const [tip, setTip] = useState('');
  /** 棋盘正中闪一下的提示（和 VCF 一样） */
  const [boardTip, setBoardTip] = useState<{ text: string; key: number } | null>(null);
  const tipTimer = useRef<number | null>(null);
  const flashTip = (text: string) => {
    if (tipTimer.current !== null) window.clearTimeout(tipTimer.current);
    setBoardTip((t) => ({ text, key: (t?.key ?? 0) + 1 }));
    tipTimer.current = window.setTimeout(() => setBoardTip(null), 1150);
    playBlocked();
  };
  useEffect(() => () => void (tipTimer.current !== null && window.clearTimeout(tipTimer.current)), []);
  /** 悔棋、重来、换题时加一，正在算的那步作废 */
  const runRef = useRef(0);
  useEffect(() => () => void runRef.current++, []);
  /** 这一轮里 AI 已经想了多久（重来清零），一盘的剩余时间按它算 */
  const usedRef = useRef(0);
  // 玩家看题的时候就把引擎下好、启动好
  useEffect(() => warmEngine(ruleId), [ruleId]);

  const pick = async (p: Point) => {
    if (showAnswer || thinking || result) return;
    const before = [...base, ...moves];
    if (before.some((s) => s.x === p.x && s.y === p.y)) return;
    const board = ruleBoard(before);
    const rule = getRule(ruleId);
    const fb = me === 'black' ? rule.forbidden(board, p.x, p.y, 'black') : null;
    if (fb) {
      const text = FORBIDDEN_NAMES[fb] ? `${FORBIDDEN_NAMES[fb]}禁手` : '禁手';
      setTip(`${text}，不能下`);
      flashTip(text);
      return;
    }
    setTip('');
    playStone();
    const mine: BoardStone = { ...p, stone: me };
    const next = [...moves, mine];
    setMoves(next);
    board.place(p.x, p.y, me);
    if (rule.isWin(board, p.x, p.y, me)) {
      setResult('win');
      playResult('win');
      track('endgame_right', { kind: 'sanshou' });
      return;
    }
    const run = ++runRef.current;
    setThinking('AI 思考中…');
    // 从引擎开始算才计时，下载、启动引擎的时间不算
    let started = 0;
    try {
      const reply = await defenderMove([...base, ...next], ruleId, defend, usedRef.current, (pr) => {
        if (run !== runRef.current) return;
        if (pr.kind === 'download') setThinking(`AI 准备中 ${pr.total ? Math.round((pr.loaded / pr.total) * 100) : 0}%`);
        else if (pr.kind === 'init') setThinking('AI 准备中…');
        else {
          if (!started) started = pr.startedAt;
          setThinking('AI 思考中…');
        }
      });
      if (run !== runRef.current) return;
      if (started) usedRef.current += Date.now() - started;
      setThinking(null);
      if (!reply) {
        setTip('这道题 AI 应对不了，自己摆两边吧');
        return;
      }
      if (reply.escaped) {
        // 这步之后赢不下来了：退回去重下
        setMoves(moves);
        flashTip('不对，再想想');
        return;
      }
      const ai = otherStone(me);
      const theirs: BoardStone = { ...reply.move, stone: ai };
      board.place(reply.move.x, reply.move.y, ai);
      playStone();
      setMoves([...next, theirs]);
      if (rule.isWin(board, reply.move.x, reply.move.y, ai)) {
        setResult('lose');
        playResult('lose');
        track('endgame_wrong', { kind: 'sanshou' });
      }
    } catch {
      if (run !== runRef.current) return;
      setThinking(null);
      setTip('AI 出错了，悔棋再试一次');
    }
  };

  const undo = () => {
    runRef.current++;
    setThinking(null);
    setResult(null);
    setTip('');
    // 退到自己上一手之前
    const i = moves.map((m) => m.stone).lastIndexOf(me);
    setMoves(i < 0 ? [] : moves.slice(0, i));
  };
  const restart = () => {
    runRef.current++;
    usedRef.current = 0;
    setThinking(null);
    setResult(null);
    setTip('');
    setMoves([]);
  };

  const answerStones: BoardStone[] = puzzle.answer
    .map((c, i) => {
      const pt = parseCoord(c);
      return pt ? { ...pt, stone: i % 2 === 0 ? me : otherStone(me) } : null;
    })
    .filter((s): s is BoardStone => !!s);
  const shown = showAnswer ? [...base, ...answerStones] : [...base, ...moves];
  const status = showAnswer
    ? '答案'
    : result === 'win'
      ? '成功！'
      : result === 'lose'
        ? 'AI 赢了，悔棋或重来'
        : thinking ?? (tip || `${puzzle.side === 'black' ? '黑' : '白'}先${puzzle.goal ? ` · ${puzzle.goal}` : ''}`);

  return (
    <div class="ss-wrap">
      <div class="ss-play-head">
        <button type="button" class="ss-back" onClick={onBack}>‹ {puzzle.set}</button>
        <span class="tiny muted num">{index + 1} / {total}</span>
      </div>
      <div class="ss-chips">
        <span class={`ss-chip strong ${me}`}>{sideName(me)}{puzzle.goal || '胜'}</span>
        {puzzle.difficulty ? <span class="ss-chip">{puzzle.difficulty}</span> : null}
        {puzzle.stars ? <span class="ss-chip">{'★'.repeat(puzzle.stars)}</span> : null}
        <span class="ss-chip">第 {puzzle.no} 题</span>
      </div>
      <div class="ss-board">
        <Board stones={shown} onPick={(p) => void pick(p)} onBack={showAnswer || !moves.length ? undefined : undo} showNumbers numberFrom={base.length} />
        {boardTip && (
          <div class="eg-overlay-tip" key={boardTip.key}>
            <span>{boardTip.text}</span>
          </div>
        )}
      </div>
      <div class={`ss-turn${result ? ` ${result}` : ''}`}>{status}</div>
      {engineUsable(ruleId) ? <SingleTip /> : null}
      <div class="ss-bar">
        <button type="button" class="btn" disabled={index === 0} onClick={() => onGo(index - 1)}>上一题</button>
        <button type="button" class="btn" disabled={showAnswer || moves.length === 0} onClick={undo}>悔棋</button>
        <button type="button" class="btn" disabled={showAnswer || moves.length === 0} onClick={restart}>重来</button>
        <button type="button" class="btn" disabled={index >= total - 1} onClick={() => onGo(index + 1)}>下一题</button>
      </div>
      {answerStones.length > 0 ? (
        <button type="button" class="btn" disabled={!showAnswer && !seen && answersLeft === 0} onClick={() => { restart(); setShowAnswer(!showAnswer); if (!showAnswer) track('answer_view'); onSee(puzzle.id); }}>
          {showAnswer ? '收起答案' : seen ? '看答案' : answersLeft > 0 ? `看答案（今天还能看 ${answersLeft} 次）` : '今天看答案的次数用完了'}
        </button>
      ) : (
        <button type="button" class="btn" disabled>暂无答案</button>
      )}
      {showAnswer && puzzle.explain ? <p class="ss-explain">{puzzle.explain}</p> : null}
    </div>
  );
}
