import { useEffect, useRef, useState } from 'preact/hooks';
import { Board as Grid, getRule, gradeOf, isSoon, KIFU_ROOT, KifuFlag, labelTone, movesFromString, type KifuTree, rankText, splitComment, verdictOf, type LearnCard, type Point, type ShelfPoint, type Stone } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { forbiddenOf, IconAction } from '../components/Study.tsx';
import { analyzeHere, type LocalAnalysis } from '../engine/analyze.ts';
import { useDrill } from '../kifu/useDrill.ts';
import { up, useSearch } from '../nav.ts';
import { useSite } from '../site.ts';
import { learnProgress } from '../store/index.ts';
import { loadIndex, lockOf, openBook, opened, type OpeningBook } from './api.ts';
import { LockAsk, lockNamed, useShelf, VERDICT_TONE, type LockAt } from './ShelfPages.tsx';
import '../pages/kifu.css';

/** 有一方连成五了 */
function finished(tree: KifuTree, n: number): boolean {
  const moves = tree.moves(n).filter((m) => !m.virtual);
  const last = moves.at(-1);
  if (!last) return false;
  const board = new Grid();
  for (const m of moves) board.place(m.x, m.y, m.stone);
  return getRule('renju').isWin(board, last.x, last.y, last.stone);
}

/** 谱里没有下一手了（谱没算完、引擎判过的收尾没存、或者自己走到谱外），由本机引擎接着算 */
const beyondBook = (tree: KifuTree, n: number) => n !== KIFU_ROOT && !tree.moveChildren(n).some((c) => !tree.isUser(c)) && !isSoon(tree, n) && !finished(tree, n);

/** 开局（/learn/o/<开局>?at=<着法串>）：从目录点进来停在那个四或打点；点棋盘上的分支往里走，点「练」就从这里下，对方按谱应，谱外由本机 AI 应。黑 5 的打点标第几打 */
export function OpeningPage({ id }: { id: string }) {
  const site = useSite();
  const notesOn = site.web.features.learnNotes;
  const [card, setCard] = useState<LearnCard | null>(null);
  /** 从「新手必学」来的 */
  const [starter, setStarter] = useState(false);
  const [side, setSide] = useState<Stone | null>(null);
  const [book, setBook] = useState<OpeningBook | null>(null);
  const [cur, setCur] = useState(KIFU_ROOT);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  /** 点到了锁定的分支 */
  const [locked, setLocked] = useState<LockAt | null>(null);
  /** 从哪些局面开始练赢过 */
  const [won, setWon] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  const start0 = new URLSearchParams(useSearch()).get('at') ?? '';
  /** 目录里的打点：着法串 → 第几打 */
  const { shelf, keys, refresh } = useShelf();
  /** 这个开局里解开了的锁：变了就重新拿一份，停在原来的地方 */
  const mine = card ? opened(card, keys).join() : '';
  const here = useRef('');
  /** 拿的那一份用的是哪几把锁 */
  const used = useRef<string | null>(null);
  useEffect(() => {
    here.current = '';
    used.current = null;
  }, [id]);
  const grades = useSite().openingGrades;
  const ranks = new Map<string, ShelfPoint>((shelf?.find((o) => o.id === id)?.fours ?? []).flatMap((f) => f.points.flatMap((p) => (p.move ? [[p.move, p] as const] : []))));
  const tree = book?.tree ?? null;
  const practice = useDrill(tree, cur, setCur, site.bots.strength[4], ready);
  const { drill } = practice;
  const [ai, setAi] = useState<{ node: number; result: LocalAnalysis | null; error?: string } | null>(null);
  const beyond = !!tree && ready && !drill && beyondBook(tree, cur);
  useEffect(() => {
    if (!tree || !beyond) return setAi(null);
    const ctrl = new AbortController();
    const node = cur;
    setAi({ node, result: null });
    const moves = tree.moves(node).filter((m) => !m.virtual);
    analyzeHere('renju', moves, { nodes: site.bots.analysisNodes, maxSeconds: site.bots.analysisMaxSeconds }, () => undefined, ctrl.signal, site.bots.analysisNbest ?? 3)
      .then((result) => !ctrl.signal.aborted && setAi({ node, result }))
      .catch((e: unknown) => !ctrl.signal.aborted && setAi({ node, result: null, error: e instanceof Error ? e.message : 'AI 没有下载下来' }));
    return () => ctrl.abort();
  }, [tree, cur, beyond]);

  useEffect(() => {
    if (used.current === mine && card) return;
    let alive = true;
    void (async () => {
      const index = await loadIndex();
      const c = [...index.openings, ...(index.starters ?? [])].find((o) => o.id === id);
      if (!c) throw new Error('没有这个开局');
      setStarter(!index.openings.includes(c));
      const tag = opened(c, keys).join();
      if (used.current === tag) return setCard(c);
      used.current = tag;
      const { file, book: b } = await openBook(c, keys);
      await b.open();
      // 从目录点进来停在那里；直接打开的，前面只有一条路的不用点，直接到第一个岔口
      // 重新拿的时候停在刚才的地方；刚才是因为锁着退回来的，就还去原来要去的地方
      const go0 = here.current && !start0.startsWith(here.current) ? here.current : start0;
      let at = go0 ? KIFU_ROOT : -1;
      for (const p of go0 ? movesFromString(go0) : []) {
        if (b.pending(at)) await b.load(at);
        at = b.tree.moveAt(at, p);
        if (at < 0 || b.tree.isLocked(at)) break;
      }
      if (at < 0 || b.tree.isLocked(at)) {
        at = KIFU_ROOT;
        for (let kids = b.tree.moveChildren(at); kids.length === 1 && !b.tree.isLocked(kids[0]!); kids = b.tree.moveChildren(at)) at = kids[0]!;
      }
      const saved = await learnProgress.get(id);
      if (!alive) return;
      setCard(c);
      setSide(file.side);
      setWon(saved?.won ?? []);
      setCur(at);
      setBook(b);
    })().catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [id, mine]);
  useEffect(() => {
    if (tree) here.current = tree.moveKey(cur);
  }, [tree, cur]);

  // 走到还没下载的一段，先下载
  useEffect(() => {
    if (!book) return;
    setLocked(null);
    if (!book.pending(cur)) return setReady(true);
    let alive = true;
    setReady(false);
    book.load(cur).then(() => alive && setReady(true), (e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [book, cur]);

  useEffect(() => {
    if (!drill?.over || drill.tone !== 'good' || won.includes(from)) return;
    const next = [...won, from];
    setWon(next);
    void learnProgress.put({ id, updatedAt: Date.now(), at: 0, done: false, won: next }).catch(() => undefined);
  }, [drill?.over]);

  const top = (
    <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up(starter ? '/learn/starter' : '/learn/book')}>‹</button><b class="grow">{card?.title}</b></header>
  );
  if (!tree || error) return <div class="page ln">{top}<p class="ln-empty">{error}</p></div>;

  const stones = tree.moves(cur).filter((m) => !m.virtual);
  /** 停在只有结论的一支上 */
  const soon = isSoon(tree, cur);
  // 黑 5 的打点练的时候也标第几打
  const fifth = tree.moves(cur).filter((m) => !m.virtual).length === 4;
  const labels = (!drill || (drill.hint && practice.yours) || fifth ? tree.children(cur) : []).flatMap((c) => {
    const p = tree.point(c);
    if (!p || tree.isVirtual(c) || tree.isUser(c)) return [];
    if (tree.isLocked(c)) return [{ ...p, text: '🔒', tone: 'plain' as const }];
    const text = tree.boardText(c);
    if (tree.isLabel(c)) return text ? [{ ...p, text, tone: labelTone(text) }] : [];
    const verdict = verdictOf(tree, c);
    const rank = ranks.get(tree.moveKey(c));
    if (drill && !rank && !(drill.hint && practice.yours)) return [];
    if (rank) return [{ ...p, text: rankText(rank), tone: 'plain' as const, ...(drill ? {} : { fill: gradeOf(rank, grades).color }) }];
    if (!drill && won.includes(tree.moveKey(c))) return [{ ...p, text: '✓', tone: 'good' as const }];
    return [{ ...p, text: text || undefined, tone: verdict ? VERDICT_TONE[verdict] : text ? labelTone(text) : ('good' as const) }];
  });
  // 谱外：引擎算出的点，能赢写「胜」，要输写「负」，其余写胜率；只能挡的点只画点
  const aiHere = beyond && ai?.node === cur ? ai : null;
  for (const q of aiHere?.result?.points ?? []) {
    const text = q.mate !== undefined ? (q.mate > 0 ? '胜' : '负') : aiHere?.result?.note ? undefined : String(Math.round(q.winrate * 100));
    labels.push({ x: q.x, y: q.y, text, tone: q.mate === undefined ? 'plain' : q.mate > 0 ? 'good' : 'bad' });
  }
  const best = aiHere?.result?.points[0];
  const aiText = !aiHere
    ? ''
    : aiHere.error ?? (!aiHere.result ? '谱里没有了，引擎在算…' : (aiHere.result.note ? `谱里没有了，${aiHere.result.note}` : `谱里没有了，下面是引擎算的${best?.mate && best.mate > 0 ? `，第 ${stones.length + best.mate} 手赢` : ''}`));
  const walk = (p: Point) => {
    if (!ready) return;
    const c = tree.moveAt(cur, p);
    if (c < 0) {
      // 谱里没有的点：只有谱走完了才能自己往下摆，交给引擎接着算
      const taken = stones.some((m) => m.x === p.x && m.y === p.y);
      const banned = tree.nextStone(cur) === 'black' && forbiddenOf(stones.map((m) => ({ x: m.x, y: m.y }))).some((m) => m.x === p.x && m.y === p.y);
      if (beyond && !taken && !banned) setCur(tree.addMove(cur, p, KifuFlag.User));
      return;
    }
    if (tree.isLocked(c)) {
      const key = card && lockOf(card, tree.moveKey(c));
      const o = shelf?.find((x) => x.id === id);
      if (key && o) setLocked(lockNamed(o, key));
    }
    else setCur(c);
  };
  const start = (s: Stone) => {
    setFrom(tree.moveKey(cur));
    practice.start(s);
  };
  const sides: Stone[] = side ? [side] : ['black', 'white'];
  // 谱的作者写的批注：后台开了才显示，看谱时显示，练的时候不显示，免得说出答案
  const note = drill || !notesOn ? null : splitComment(tree.comment(cur));
  return (
    <div class="page ln">
      {top}
      <div class="ln-stage"><Board stones={stones} showNumbers labels={labels} onPick={drill ? practice.pick : walk} onBack={drill ? (drill.back.length ? practice.undo : undefined) : cur === KIFU_ROOT ? undefined : () => setCur(tree.parent(cur))} /></div>
      <div class="ln-status" aria-live="polite">
        {drill ? (
          <>
            <span class="muted">{drill.over ? '' : practice.failed ? '没算出来' : practice.yours ? '轮到你' : '对方在想…'}</span>
            <span class={`grow kifu-drill-text ${drill.tone}`}>{drill.text}</span>
            <span class="muted">✓ {drill.hit}　✗ {drill.miss}</span>
          </>
        ) : !ready ? <span>…</span> : soon ? <span>后面的变化敬请期待</span> : aiText ? <span class="grow">{aiText}</span> : null}
      </div>
      {note && (note.title || note.body) ? (
        <div class="card kifu-comment ln-note">
          {note.title ? <div class="bold">{note.title}</div> : null}
          {note.body ? <div class="kifu-comment-body">{note.body}</div> : null}
        </div>
      ) : null}
      {drill ? (
        <div class="study-acts ln-acts">
          <IconAction icon={<span class="kifu-num-icon">↶</span>} label="悔棋" disabled={!drill.back.length} onClick={practice.undo} />
          <IconAction icon={<span class="kifu-num-icon">💡</span>} label="提示" on={drill.hint} disabled={!practice.yours || drill.over} onClick={practice.toggleHint} />
          {practice.failed ? <IconAction icon={<span class="kifu-num-icon">⟳</span>} label="重试" onClick={practice.again} /> : null}
          <IconAction icon={<span class="kifu-num-icon">⏮</span>} label="重来" onClick={practice.restart} />
          <IconAction icon={<span class="kifu-num-icon">×</span>} label="结束" onClick={() => { practice.stop(); setCur(book!.find(from)); }} />
        </div>
      ) : (
        <footer class="ln-foot">
          <button type="button" class="btn ln-nav" aria-label="后退" disabled={cur === KIFU_ROOT} onClick={() => setCur(tree.parent(cur))}>‹</button>
          {sides.map((s) => <button key={s} type="button" class="btn btn-primary grow" disabled={!ready || soon} onClick={() => start(s)}><span class={`ln-turn ${s}`} />从这里练</button>)}
        </footer>
      )}
      <LockAsk at={locked} onClose={() => setLocked(null)} onRefresh={refresh} />
    </div>
  );
}
