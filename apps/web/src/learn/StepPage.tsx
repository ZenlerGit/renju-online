import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cellToPoint, gradeOf, isSoon, KifuFlag, lockKeyOf, movesFromString, pointToCell, rankText, splitComment, stepKey, StepMark, type AnalysisPoint, type Point, type ShelfFour, type ShelfPoint } from '@renju/core';
import { Board, inkOn } from '../components/Board.tsx';
import { forbiddenOf, IconAction } from '../components/Study.tsx';
import { analyzeHere, warmEngine } from '../engine/analyze.ts';
import { useDrill } from '../kifu/useDrill.ts';
import { up } from '../nav.ts';
import { useDoing } from '../presence.ts';
import { useSite } from '../site.ts';
import { playStone } from '../sound.ts';
import { learnProgress } from '../store/index.ts';
import { useLearnIndex } from './api.ts';
import { finished } from './OpeningPage.tsx';
import { LockAsk, lockNamed, RANK_NAME, useShelf, type LockAt } from './ShelfPages.tsx';
import { StepBook } from './stepBook.ts';
import '../pages/kifu.css';

/** 胜率到多少就标胜，反过来标败 */
const SURE = 0.9;
/** 一次标几个点 */
const POINTS = 5;

/**
 * 一步一问的谱：每走一步问服务器，标出这一步能走的点；黑白都由玩家点着走；「从这里练」让玩家下谱里说会赢的那一边，没说的下黑棋。
 * 谱里没有的、没标胜败的局面由本机引擎算，标法和谱里的一样，页面上不提是算出来的。引擎打开页面就在后台下好。
 * 从新手必学来（/learn/starter/<开局>）只走后台挑的分支；从棋谱学习来（/learn/book/<键>/<四>/<着法串>）从点的打点开始。
 */
export function StepPage({ title, code, starter = false, at: start0 = '' }: { title?: string; code?: string; starter?: boolean; at?: string }) {
  const site = useSite();
  const { index, error: indexError } = useLearnIndex();
  const info = starter ? index?.starterSteps?.find((s) => s.title === title) : index?.steps?.find((s) => s.key === code);
  const { shelf, keys, refresh } = useShelf();
  const id = `step-${info?.title ?? ''}`;

  const [book, setBook] = useState<StepBook | null>(null);
  const [cur, setCur] = useState(0);
  /** 问过、算过的局面 */
  const [ready, setReady] = useState(-1);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [locked, setLocked] = useState<LockAt | null>(null);
  /** 算出来的点标上以后重画 */
  const [, setTick] = useState(0);
  const [won, setWon] = useState<string[]>([]);
  const from = useRef('');

  const mine = [...keys].filter((k) => k === code || k.startsWith(`${code}/`)).sort().join();
  useEffect(() => {
    if (!info) return;
    const b = new StepBook(info.title, starter, start0 ? movesFromString(start0).slice(0, 3) : info.stones);
    let alive = true;
    void (async () => {
      // 从目录点进来的：顺着着法一步一步问过去
      let at = b.top;
      for (const p of movesFromString(start0).slice(3)) {
        await b.load(at).catch(() => undefined);
        const had = b.tree.moveAt(at, p);
        if (had >= 0 && b.tree.isLocked(had)) break;
        // 目录里有、谱里没写的打点照样走过去，后面算
        const next = had >= 0 ? had : b.tree.addMove(at, p, KifuFlag.User);
        at = next;
      }
      if (!alive) return;
      setCur(at);
      setBook(b);
    })();
    return () => {
      alive = false;
    };
  }, [info?.title, mine]);
  useEffect(() => void (info && learnProgress.get(id).then((p) => setWon(p?.won ?? []))), [id]);
  useEffect(() => warmEngine('renju'), []);

  const tree = book?.tree ?? null;
  const over = !!tree && finished(tree, cur);
  const soon = !!tree && isSoon(tree, cur);
  const known = !!book && (over || soon || !book.pending(cur));
  useEffect(() => {
    setError('');
    if (!book) return;
    if (known) return setReady(cur);
    let alive = true;
    book.load(cur).then(() => alive && setReady(cur), (e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [book, cur, retry]);
  const here = known || ready === cur;

  const practice = useDrill(tree, cur, setCur, site.bots.strength[4], here, true);
  const { drill } = practice;
  const beyond = !!book && here && !over && !soon && book.blank(cur);
  const compute = beyond && (!drill || (drill.hint && practice.yours));
  useEffect(() => {
    if (!book || !compute) return;
    const ctrl = new AbortController();
    const moves = book.tree.moves(cur);
    // 对方刚下的是胜着，这边怎么走都是败
    const lost = book.wins(cur);
    const mark = (q: AnalysisPoint) => (lost || (q.mate ?? 0) < 0 || q.winrate <= 1 - SURE ? StepMark.Lose : (q.mate ?? 0) > 0 || q.winrate >= SURE ? StepMark.Win : StepMark.None);
    analyzeHere('renju', moves, { nodes: site.bots.analysisNodes, maxSeconds: site.bots.analysisMaxSeconds }, () => undefined, ctrl.signal, POINTS)
      .then((r) => {
        if (ctrl.signal.aborted) return;
        book.put(cur, r.points.map((q) => ({ at: pointToCell(q), mark: mark(q) })), true);
        setTick((n) => n + 1);
      })
      .catch(() => !ctrl.signal.aborted && setError('网络不通，再试一次'));
    return () => ctrl.abort();
  }, [book, cur, compute, retry]);

  useEffect(() => {
    if (!drill?.over || drill.tone !== 'good' || won.includes(from.current)) return;
    const next = [...won, from.current];
    setWon(next);
    void learnProgress.put({ id, updatedAt: Date.now(), at: 0, done: false, won: next }).catch(() => undefined);
  }, [drill?.over]);

  /** 目录里的白 4 和打点，按局面找：转过、对称的都认 */
  const guide = useMemo(() => {
    const at = new Map<bigint, { four: ShelfFour; point?: ShelfPoint }>();
    const o = shelf?.find((x) => x.title === info?.title);
    for (const four of o?.fours ?? []) {
      const c = [...o!.stones, four.at].map(pointToCell);
      at.set(stepKey(c).key, { four });
      for (const point of four.points) at.set(stepKey([...c, pointToCell(point.at)]).key, { four, point });
    }
    return at;
  }, [shelf, info?.title]);

  useDoing(info?.title);
  const top = (rest?: preact.ComponentChildren) => <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn/book')}>‹</button><b class="grow">{info?.title}{rest}</b></header>;
  if (!tree || !book) return <div class="page ln">{top()}<p class="ln-empty">{indexError || (index && !info ? '这里没有内容' : '加载中…')}</p></div>;

  const stones = tree.moves(cur);
  const black = tree.nextStone(cur) === 'black';
  const side = (here && book.winner(cur)) || 'black';
  // 开局指南里这个白 4 的打点：选黑 5 时按指南标第几打，颜色是指南的结论；下了黑 5 写在标题上
  const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
  const cells = stones.slice(0, 5).map(pointToCell);
  const found = (n: number) => (cells.length >= n ? guide.get(stepKey(cells.slice(0, n)).key) : undefined);
  const four = found(5)?.four ?? found(4)?.four;
  const five = found(5)?.point;
  const ranked = stones.length === 4 && here && !drill
    ? Array.from({ length: 225 }, (_, c) => c).filter((c) => !cells.includes(c)).flatMap((c) => {
        const p = guide.get(stepKey([...cells, c]).key)?.point;
        return p?.state === 'open' && p.rank && !p.extra ? [{ ...cellToPoint(c), text: rankText(p), tone: 'plain' as const, fill: gradeOf(p, site.openingGrades).color }] : [];
      })
    : [];
  const grade = five && gradeOf(five, site.openingGrades);
  const marks = here && (!drill || (drill.hint && practice.yours)) ? book.labels(cur) : [];
  const labels = [...marks.filter((m) => !ranked.some((p) => same(p, m))), ...ranked];
  const walk = (p: Point) => {
    if (!here || over || soon) return;
    const c = tree.moveAt(cur, p);
    if (c >= 0 && tree.isLocked(c)) {
      const o = shelf?.find((x) => x.key === code);
      const four = tree.point(stones.length > 3 ? cur : c)!;
      const f = o?.fours.find((x) => x.at.x === four.x && x.at.y === four.y);
      const key = o && lockKeyOf(o, f, f?.points.find((x) => x.state === 'lock' && (stones.length < 4 || (x.at.x === p.x && x.at.y === p.y))));
      if (o && key) setLocked(lockNamed(o, key));
      return;
    }
    if (c < 0 && (stones.some((m) => same(m, p)) || (black && forbiddenOf(stones).some((m) => same(m, p))))) return;
    playStone();
    setCur(c >= 0 ? c : tree.addMove(cur, p, KifuFlag.User));
  };
  const start = () => {
    from.current = tree.moveKey(cur);
    practice.start(side);
  };
  const note = drill || !site.web.features.learnNotes || !book.note(cur) ? null : splitComment(book.note(cur));
  return (
    <div class="page ln">
      {top(four ? <> · {four.name}{five && grade ? <> {five.rank ? `${RANK_NAME[five.rank] ?? five.rank}打${five.prime ? '′' : ''} ` : ''}<i class="ln-verdict" style={{ background: grade.color, color: inkOn(grade.color) }}>{grade.name}</i></> : null}</> : null)}
      <div class="ln-stage"><Board stones={stones} showNumbers labels={labels} onPick={drill ? practice.pick : walk} /></div>
      <div class="ln-status" aria-live="polite">
        {error ? <span class="grow">{error}</span> : drill ? (
          <>
            <span class="muted">{drill.over ? '' : practice.failed ? '网络不通，再试一次' : practice.yours ? '轮到你' : '对方在想…'}</span>
            <span class={`grow kifu-drill-text ${drill.tone}`}>{drill.text}</span>
            <span class="muted">✓ {drill.hit}　✗ {drill.miss}</span>
          </>
        ) : <span class="grow">{soon ? '后面的变化敬请期待' : !here || compute ? '…' : ranked.length ? '数字是第几打，点一个看结论' : book.hint(cur)}</span>}
        {error ? <button type="button" class="btn btn-sm" onClick={() => setRetry((n) => n + 1)}>重试</button> : null}
      </div>
      {note && (note.title || note.body) ? <div class="card kifu-comment ln-note">{note.title ? <div class="bold">{note.title}</div> : null}{note.body ? <div class="kifu-comment-body">{note.body}</div> : null}</div> : null}
      {drill ? (
        <div class="study-acts ln-acts">
          <IconAction icon={<span class="kifu-num-icon">↶</span>} label="悔棋" disabled={!drill.back.length} onClick={practice.undo} />
          <IconAction icon={<span class="kifu-num-icon">💡</span>} label="提示" on={drill.hint} disabled={!practice.yours || drill.over} onClick={practice.toggleHint} />
          {practice.failed ? <IconAction icon={<span class="kifu-num-icon">⟳</span>} label="重试" onClick={practice.again} /> : null}
          <IconAction icon={<span class="kifu-num-icon">⏮</span>} label="重来" onClick={practice.restart} />
          <IconAction icon={<span class="kifu-num-icon">×</span>} label="结束" onClick={() => { practice.stop(); setCur(tree.find(movesFromString(from.current))); }} />
        </div>
      ) : (
        <footer class="ln-foot">
          <button type="button" class="btn ln-nav" aria-label="后退" disabled={cur === book.top} onClick={() => setCur(tree.parent(cur))}>‹</button>
          <button type="button" class="btn btn-primary grow" disabled={!here || over || soon} onClick={start}><span class={`ln-turn ${side}`} />从这里练</button>
        </footer>
      )}
      <LockAsk at={locked} onClose={() => setLocked(null)} onRefresh={refresh} />
    </div>
  );
}
