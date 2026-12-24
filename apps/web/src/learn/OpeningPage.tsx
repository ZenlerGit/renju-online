import { useEffect, useState } from 'preact/hooks';
import { isSoon, KIFU_ROOT, labelTone, rankText, splitComment, verdictOf, type LearnCard, type Point, type ShelfPoint, type Stone } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { FeedbackDialog } from '../components/Settings.tsx';
import { IconAction } from '../components/Study.tsx';
import { useDrill } from '../kifu/useDrill.ts';
import { up, useSearch } from '../nav.ts';
import { useSite } from '../site.ts';
import { learnProgress } from '../store/index.ts';
import { loadIndex, openBook, type OpeningBook } from './api.ts';
import { useShelf, VERDICT_TONE } from './ShelfPages.tsx';
import '../pages/kifu.css';

/** 开局（/learn/o/<开局>?at=<着法串>）：从目录点进来停在那个四或打点；点棋盘上的分支往里走，点「练」就从这里下，对方按谱应，谱外由本机 AI 应。黑 5 的打点标第几打 */
export function OpeningPage({ id }: { id: string }) {
  const site = useSite();
  const notesOn = site.web.features.learnNotes;
  const [card, setCard] = useState<LearnCard | null>(null);
  const [side, setSide] = useState<Stone | null>(null);
  const [book, setBook] = useState<OpeningBook | null>(null);
  const [cur, setCur] = useState(KIFU_ROOT);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  /** 点到了锁定的分支 */
  const [locked, setLocked] = useState(false);
  const [feedback, setFeedback] = useState(false);
  /** 从哪些局面开始练赢过 */
  const [won, setWon] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  const start0 = new URLSearchParams(useSearch()).get('at') ?? '';
  /** 目录里的打点：着法串 → 第几打 */
  const { shelf } = useShelf();
  const ranks = new Map<string, ShelfPoint>((shelf?.find((o) => o.id === id)?.fours ?? []).flatMap((f) => f.points.flatMap((p) => (p.move ? [[p.move, p] as const] : []))));
  const tree = book?.tree ?? null;
  const practice = useDrill(tree, cur, setCur, site.bots.strength[4], ready);
  const { drill } = practice;

  useEffect(() => {
    let alive = true;
    void (async () => {
      const c = (await loadIndex()).openings.find((o) => o.id === id);
      if (!c) throw new Error('没有这个开局');
      const { file, book: b } = await openBook(c);
      await b.open();
      // 从目录点进来停在那里；直接打开的，前面只有一条路的不用点，直接到第一个岔口
      let at = start0 ? b.find(start0) : -1;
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
  }, [id]);

  // 走到还没下载的一段，先下载
  useEffect(() => {
    if (!book) return;
    setLocked(false);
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
    <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn/book')}>‹</button><b class="grow">{card?.title}</b></header>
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
    if (rank) return [{ ...p, text: rankText(rank), tone: drill ? ('plain' as const) : VERDICT_TONE[rank.verdict] }];
    if (!drill && won.includes(tree.moveKey(c))) return [{ ...p, text: '✓', tone: 'good' as const }];
    return [{ ...p, text: text || undefined, tone: verdict ? VERDICT_TONE[verdict] : text ? labelTone(text) : ('good' as const) }];
  });
  const walk = (p: Point) => {
    const c = tree.moveAt(cur, p);
    if (c < 0 || !ready) return;
    if (tree.isLocked(c)) setLocked(true);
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
      <div class="ln-stage"><Board stones={stones} showNumbers labels={labels} onPick={drill ? practice.pick : walk} /></div>
      <div class="ln-status" aria-live="polite">
        {drill ? (
          <>
            <span class="muted">{drill.over ? '' : practice.failed ? '没算出来' : practice.yours ? '轮到你' : '对方在想…'}</span>
            <span class={`grow kifu-drill-text ${drill.tone}`}>{drill.text}</span>
            <span class="muted">✓ {drill.hit}　✗ {drill.miss}</span>
          </>
        ) : !ready ? <span>…</span> : locked ? (
          <>
            <span class="grow">🔒 提一条有用的意见，被采纳就能解锁</span>
            <button type="button" class="btn btn-sm" onClick={() => setFeedback(true)}>去提</button>
          </>
        ) : soon ? <span>后面的变化敬请期待</span> : null}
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
      {feedback ? <FeedbackDialog onClose={() => setFeedback(false)} /> : null}
    </div>
  );
}
