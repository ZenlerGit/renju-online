import { useEffect, useRef, useState } from 'preact/hooks';
import { SingleTip } from '../components/SingleTip.tsx';
import { go, up, useSearch } from '../nav.ts';
import { useDoing } from '../presence.ts';
import { Board as RuleBoard, BOARD_SIZE, FORBIDDEN_NAMES, getRule, otherStone, parseCoord, type Point, type RuleId, type SanshouQuiz, type Stone } from '@renju/core';
import { localMove } from '@renju/engine/browser';
import { Board, type BoardStone } from '../components/Board.tsx';
import { engineCandidates, engineUsable, warmEngine, type AnalyzeProgress } from '../engine/analyze.ts';
import { playBlocked, playResult, playStone } from '../sound.ts';
import { loadSite } from '../site.ts';
import { track } from '../track.ts';
import { useTip } from '../custom/Tip.tsx';
import { usePuzzleGate } from '../economy/gate.ts';
import { lockedTip, mustDoFirst, rememberPuzzle } from './map/trail.ts';
import { QuizPlay } from './QuizPlay.tsx';
import { loadVctIndex, loadVctSet, vctUrl, type VctIndex } from './vct.ts';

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

/** VCT 做题，题集和第几题在网址里。solved：做对过的题；seen：今天看过答案的题；onSee：记下看了这题的答案；onSolved：做对了 */
export function SanshouView({ solved, seen, onSee, onSolved }: { solved: ReadonlySet<string>; seen: string[]; onSee: (id: string) => void; onSolved: (id: string) => void }) {
  const [index, setIndex] = useState<VctIndex | null>(null);
  const [err, setErr] = useState(false);
  const [tip, showTip] = useTip();
  const [list, setList] = useState<SanshouPuzzle[] | null>(null);
  const q = new URLSearchParams(useSearch());
  const setKey = q.get('set') ?? '';
  const idx = Number(q.get('p'));
  const open = index?.sets.find((x) => x.key === setKey);
  const puzzle = list?.[idx];
  useDoing(open && `${open.name} 第 ${idx + 1} 题`);

  useEffect(() => void loadVctIndex().then(setIndex, () => setErr(true)), []);
  useEffect(() => {
    setList(null);
    void loadVctSet(setKey).then(setList, () => setErr(true));
  }, [setKey]);
  useEffect(() => {
    if (open && puzzle) rememberPuzzle('vct', open.group, puzzle.id);
  }, [open, puzzle]);

  const may = usePuzzleGate(puzzle?.id, !!puzzle && solved.has(puzzle.id), () => up(vctUrl(setKey)));

  if (err) return <p class="muted center" style={{ padding: '40px 16px' }}>题库读不到，稍后再试</p>;
  if (!index || !list) return <p class="muted center" style={{ padding: '40px 16px' }}>加载中…</p>;
  if (!puzzle) return <p class="muted center" style={{ padding: '40px 16px' }}>没有这道题</p>;

  if (!may) return null;

  const onGo = (i: number) => {
    const first = i > idx ? mustDoFirst(list.map((p) => p.id), solved, i) : null;
    if (first) showTip(lockedTip(first, idx + 1));
    else go(vctUrl(setKey, i), true);
  };
  const common = { puzzle, index: idx, total: list.length, onBack: () => up(vctUrl(setKey)), onGo, onSolved: () => onSolved(puzzle.id) };
  return (
    <>
      {tip}
      {puzzle.quiz ? (
        <QuizPlay key={puzzle.id} {...common} quiz={puzzle.quiz} />
      ) : (
        <SanshouPlay key={puzzle.id} {...common} answersLeft={Math.max(0, index.answersPerDay - seen.length)} defend={{ nodes: index.defendNodes, seconds: index.defendSeconds }} seen={seen.includes(puzzle.id)} onSee={onSee} />
      )}
    </>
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
 */
async function defenderMove(stones: BoardStone[], ruleId: RuleId, defend: { nodes: number; seconds: number }, usedMs: number, onProgress: (p: AnalyzeProgress) => void): Promise<Point | null> {
  const toMove: Stone = stones.filter((s) => s.stone === 'black').length > stones.filter((s) => s.stone === 'white').length ? 'white' : 'black';
  const win = fivePoints(stones, toMove, ruleId);
  if (win[0]) return win[0];
  const block = fivePoints(stones, otherStone(toMove), ruleId);
  if (block.length === 1 && !(toMove === 'black' && getRule(ruleId).forbidden(ruleBoard(stones), block[0]!.x, block[0]!.y, 'black'))) return block[0]!;
  const moves = asMoves(stones);
  if (!moves) return null;
  if (engineUsable(ruleId)) {
    // 一盘的时间按「大师」的一盘总时间，交给引擎分配每步；防守一律全力（棋力 100%）
    const matchSeconds = (await loadSite()).bots.strength[5].matchSeconds;
    const match = matchSeconds ? { totalMs: matchSeconds * 1000, leftMs: Math.max(1, matchSeconds * 1000 - usedMs) } : undefined;
    const cands = await engineCandidates(ruleId, moves, { nodes: defend.nodes, maxSeconds: defend.seconds, match, nbest: 1, stopWhen: 'win', tag: '三手胜·防守', source: 'room' }, onProgress);
    const c = cands[0];
    if (c) return c.move;
  }
  const local = localMove({ rule: ruleId, stones: stones.map((s) => ({ ...s })), toMove }, 3);
  return local ?? null;
}

type Result = 'win' | 'lose' | null;

function SanshouPlay({ puzzle, index, total, answersLeft, defend, seen, onSee, onSolved, onBack, onGo }: { puzzle: SanshouPuzzle; index: number; total: number; answersLeft: number; defend: { nodes: number; seconds: number }; seen: boolean; onSee: (id: string) => void; onSolved: () => void; onBack: () => void; onGo: (i: number) => void }) {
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
      onSolved();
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
      const ai = otherStone(me);
      const theirs: BoardStone = { ...reply, stone: ai };
      board.place(reply.x, reply.y, ai);
      playStone();
      setMoves([...next, theirs]);
      if (rule.isWin(board, reply.x, reply.y, ai)) {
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
