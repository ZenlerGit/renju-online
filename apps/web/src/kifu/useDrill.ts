import { useEffect, useRef, useState } from 'preact/hooks';
import {
  Board,
  bookMoves,
  bookReply,
  DEFAULT_HUMAN_PROFILE,
  FORBIDDEN_NAMES,
  getRule,
  KIFU_ROOT,
  KifuFlag,
  labelTone,
  landOn,
  skipVirtual,
  type HumanProfile,
  type KifuTree,
  type Point,
  type Stone,
} from '@renju/core';
import { decideHuman, humanThinkMs } from '@renju/engine/browser';
import { deviceAnalyze } from '../engine/bot.ts';
import { engineUsable } from '../engine/analyze.ts';
import { playStone } from '../sound.ts';

/**
 * 跟谱练：玩家下 side 一方，机器人应另一方。
 * 谱外先问 sure（不用引擎就能定的一手）；engine 为假时引擎不算，停在那里等页面问玩家要不要下载。
 * 局面在谱里就按谱应，不在谱里用本机 Rapfi 算着应（按后台「困难」的计算量走最好的点，让谱外的错着吃到苦头）。
 */

const RULE = 'renju';
/** 按谱应的手当作很显然 */
const BOOK_EASE = 0.7;

export interface DrillState {
  side: Stone;
  /** 玩家每次落子前停的节点，悔棋按它退 */
  back: number[];
  text: string;
  tone: 'good' | 'bad' | 'plain';
  /** 显示谱里的下一步 */
  hint: boolean;
  over: boolean;
  /** 谱里的手、谱外的手各下了几手 */
  hit: number;
  miss: number;
}

export function useDrill(tree: KifuTree | null, cur: number, setCur: (n: number) => void, strength: { nodes: number; maxSeconds: number }, ready = true, engine = true, sure?: (moves: ReturnType<KifuTree['moves']>) => Point | null) {
  const [drill, setDrill] = useState<DrillState | null>(null);
  /** 重算同一个节点（引擎出错后重试） */
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const from = useRef(KIFU_ROOT);
  const seen = useRef(new Set<number>());

  const yours = !!drill && !!tree && tree.nextStone(cur) === drill.side;

  /** 在 at 下 p：有这手就走过去，没有就作为试下接上。返回新节点（换次序走回谱里时是谱里的节点） */
  const place = (at: number, p: Point): number => {
    const hit = tree!.moveAt(at, p);
    return landOn(tree!, hit >= 0 ? hit : tree!.addMove(at, p, KifuFlag.User));
  };

  const outcome = (node: number): 'black' | 'white' | 'draw' | null => {
    const board = new Board();
    const moves = tree!.moves(node);
    for (const m of moves) board.place(m.x, m.y, m.stone);
    const last = moves.at(-1);
    if (last && getRule(RULE).isWin(board, last.x, last.y, last.stone)) return last.stone;
    return moves.length >= board.size * board.size ? 'draw' : null;
  };

  /** 走到 node，下完了就停 */
  const arrive = (node: number, patch: (d: DrillState) => Partial<DrillState>) => {
    playStone();
    const end = outcome(node);
    setDrill((d) => {
      if (!d) return d;
      const next = { ...d, hint: false, ...patch(d) };
      if (!end) return next;
      return { ...next, over: true, tone: end === d.side ? 'good' : 'bad', text: end === 'draw' ? '下满了，和棋' : end === d.side ? '你赢了' : '机器人赢了' };
    });
    setCur(node);
  };

  const start = (side: Stone) => {
    from.current = skipVirtual(tree!, cur);
    seen.current = new Set();
    setFailed(false);
    setCur(from.current);
    setDrill({ side, back: [], text: '', tone: 'plain', hint: false, over: false, hit: 0, miss: 0 });
  };

  const restart = () => {
    setFailed(false);
    setCur(from.current);
    setDrill((d) => d && { ...d, back: [], text: '', tone: 'plain', hint: false, over: false, hit: 0, miss: 0 });
  };

  const undo = () => {
    const at = drill?.back.at(-1);
    if (at === undefined) return;
    setFailed(false);
    setCur(at);
    setDrill((d) => d && { ...d, back: d.back.slice(0, -1), text: '', tone: 'plain', over: false });
  };

  const pick = (p: Point) => {
    if (!drill || !tree || !ready || drill.over || !yours) return;
    const moves = tree.moves(cur);
    if (moves.some((m) => m.x === p.x && m.y === p.y)) return;
    const board = new Board();
    for (const m of moves) board.place(m.x, m.y, m.stone);
    const kind = getRule(RULE).forbidden(board, p.x, p.y, drill.side);
    if (kind) {
      setDrill({ ...drill, text: `${FORBIDDEN_NAMES[kind]}禁手`, tone: 'bad' });
      return;
    }
    const at = tree.moveAt(cur, p);
    if (at >= 0 && tree.isLocked(at)) {
      setDrill({ ...drill, text: '🔒 这个变化还没开放', tone: 'plain' });
      return;
    }
    const known = bookMoves(tree, cur).length;
    const node = place(cur, p);
    const inBook = !tree.isUser(node);
    const label = inBook ? tree.boardText(node) : '';
    const bad = !!label && labelTone(label) === 'bad';
    arrive(node, (d) => ({
      back: [...d.back, cur],
      hit: d.hit + (inBook && !bad ? 1 : 0),
      miss: d.miss + ((!inBook && known) || bad ? 1 : 0),
      tone: bad ? 'bad' : inBook ? 'good' : known ? 'bad' : 'plain',
      text: bad ? `✗ 谱里标「${label.trim()}」` : inBook ? '✓' : known ? '✗ 谱里没有' : '谱到头了',
    }));
  };

  // 轮到机器人：谱里有就按谱应，没有就让本机 Rapfi 算
  useEffect(() => {
    if (!drill || !tree || !ready || drill.over || yours) return;
    const ctrl = new AbortController();
    const started = Date.now();
    const pace: HumanProfile = { ...DEFAULT_HUMAN_PROFILE, ...strength, nbest: 1, looseness: 0, paceSeconds: 2, paceMaxSeconds: 5 };
    void (async () => {
      const reply = bookReply(tree, cur, seen.current);
      const near = reply < 0 ? (sure?.(tree.moves(cur)) ?? null) : null;
      if (reply < 0 && !near && !engine) return;
      const d = reply >= 0 ? { move: tree.point(reply)!, ease: BOOK_EASE } : near ? { move: near, ease: BOOK_EASE } : await decideHuman({ rule: RULE, moves: tree.moves(cur), profile: pace }, engineUsable(RULE) ? deviceAnalyze('跟谱练', ctrl.signal) : null);
      if (ctrl.signal.aborted || !d) return;
      const wait = Math.max(500, humanThinkMs(d.ease, pace)) - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (ctrl.signal.aborted) return;
      if (reply >= 0) seen.current.add(reply);
      arrive(reply >= 0 ? landOn(tree, reply) : place(cur, d.move), () => ({}));
    })().catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [tree, cur, drill?.side, drill?.over, !!drill, yours, retry, ready, engine]);

  return {
    drill,
    yours,
    failed,
    start,
    restart,
    undo,
    pick,
    stop: () => setDrill(null),
    toggleHint: () => setDrill((d) => d && { ...d, hint: !d.hint }),
    again: () => {
      setFailed(false);
      setRetry((n) => n + 1);
    },
  };
}
