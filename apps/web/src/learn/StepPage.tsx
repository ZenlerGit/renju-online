import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { isSoon, KifuFlag, lockKeyOf, movesFromString, splitComment, STEP_SHOW, StepFlag, type Point } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { forbiddenOf, IconAction } from '../components/Study.tsx';
import { analyzeHere, engineUsable, type AnalyzeProgress } from '../engine/analyze.ts';
import { engineBytes, engineReady } from '../engine/files.ts';
import { useDrill } from '../kifu/useDrill.ts';
import { up } from '../nav.ts';
import { useSite } from '../site.ts';
import { playStone } from '../sound.ts';
import { learnProgress } from '../store/index.ts';
import { useLearnIndex } from './api.ts';
import { onlyBlock, sureMove } from './finish.ts';
import { finished } from './OpeningPage.tsx';
import { LockAsk, lockNamed, useShelf, type LockAt } from './ShelfPages.tsx';
import { StepBook } from './stepBook.ts';
import '../pages/kifu.css';

/** 白子落下以后，黑棋隔多久应；自己走给人看的时候慢一点 */
const REPLY_MS = 350;
const SHOW_MS = 800;

type Label = Point & { text?: string; tone: 'plain' | 'good' | 'bad' };

/**
 * 一步一问的谱：玩家点白的防点，黑棋照谱应。每一步临时问服务器，先标最强的几个防点，点「更多」全标出来，没标的也能直接点。
 * 从新手必学来（/learn/starter/<开局>）只走后台挑的分支；从棋谱学习来（/learn/book/<键>/<四>/<着法串>）从点的打点开始。
 * 谱停笔以后、走到谱外，黑棋照样应：先在手机里算冲四，算不出来用引擎；手机里没有引擎先问玩家要不要下载。
 */
export function StepPage({ title, code, starter = false, at: start0 = '' }: { title?: string; code?: string; starter?: boolean; at?: string }) {
  const site = useSite();
  const { index, error: indexError } = useLearnIndex();
  const info = (starter ? index?.starterSteps?.find((s) => s.title === title) : index?.steps?.find((s) => s.key === code));
  const { shelf, keys, refresh } = useShelf();
  const id = `step-${info?.title ?? ''}`;

  const [book, setBook] = useState<StepBook | null>(null);
  const [cur, setCur] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [more, setMore] = useState(false);
  const [locked, setLocked] = useState<LockAt | null>(null);
  /** 能不能直接用引擎：手机里有，或者玩家点了下载 */
  const [engine, setEngine] = useState(false);
  const [progress, setProgress] = useState('');
  /** 引擎没算出来 */
  const [failed, setFailed] = useState('');
  /** 看黑怎么赢：白也自己走 */
  const [show, setShow] = useState(false);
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
        if (b.pending(at)) await b.load(at).catch(() => undefined);
        const next = b.tree.moveAt(at, p);
        if (next < 0 || b.tree.isLocked(next)) break;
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
  useEffect(() => void engineReady('renju').then(setEngine), []);

  const tree = book?.tree ?? null;
  const over = !!tree && finished(tree, cur);
  const soon = !!tree && isSoon(tree, cur);
  const asking = !!book && !over && !soon && book.pending(cur);

  // 停在没问过的局面就问；白子刚落下、黑棋还没应的时候，先替下一步问好
  useEffect(() => {
    if (!book) return;
    setError('');
    if (!asking) {
      setReady(true);
      const reply = book.tree.nextStone(cur) === 'black' ? book.tree.moveChildren(cur).find((c) => !book.tree.isUser(c)) : undefined;
      if (reply !== undefined && book.pending(reply) && !finished(book.tree, reply) && !isSoon(book.tree, reply)) book.load(reply).catch(() => undefined);
      return;
    }
    let alive = true;
    setReady(false);
    book.load(cur).then(() => alive && setReady(true), (e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [book, cur, retry]);
  useEffect(() => setMore(false), [cur]);

  const practice = useDrill(tree, cur, setCur, site.bots.strength[4], ready && !asking, engine, sureMove);
  const { drill } = practice;
  const kids = tree && ready && !asking ? tree.moveChildren(cur).filter((c) => !tree.isUser(c)) : [];
  const white = !!tree && tree.nextStone(cur) === 'white';
  /** 谱里没有了：停笔了，或者走到了谱外 */
  const beyond = !!tree && ready && !asking && !over && !soon && !kids.length;

  const tail = beyond ? book!.tailOf(cur) : undefined;

  // 看谱时，点了防点黑棋马上应；同一个四有几个打点时让玩家挑
  const reply = !drill && !white && kids.length === 1 ? kids[0] : undefined;
  useEffect(() => {
    if (reply === undefined) return;
    const t = setTimeout(() => {
      playStone();
      setCur(reply);
    }, REPLY_MS);
    return () => clearTimeout(t);
  }, [reply]);

  // 谱里没有了还要接着下：黑棋总是应，「看黑怎么赢」时白也自己走
  const auto = beyond && !drill && (!white || show);
  const sure = useMemo(() => (auto || (beyond && drill && !practice.yours && !drill.over) ? sureMove(tree!.moves(cur)) : null), [tree, cur, auto, !!drill, practice.yours]);
  const thinking = auto && !sure && engine;
  useEffect(() => {
    setFailed('');
    if (!tree || !auto || (!sure && !engine)) return;
    const ctrl = new AbortController();
    const place = (p: Point) => {
      const c = tree.moveAt(cur, p);
      playStone();
      setCur(c >= 0 ? c : tree.addMove(cur, p, KifuFlag.User));
    };
    if (sure) {
      const t = setTimeout(() => place(sure), show ? SHOW_MS : REPLY_MS);
      return () => clearTimeout(t);
    }
    const onProgress = (p: AnalyzeProgress) => setProgress(p.kind === 'download' ? `在下载引擎 ${Math.round((p.loaded / p.total) * 100)}%` : '');
    analyzeHere('renju', tree.moves(cur), { nodes: site.bots.analysisNodes, maxSeconds: site.bots.analysisMaxSeconds }, onProgress, ctrl.signal, 1)
      .then((r) => {
        if (ctrl.signal.aborted) return;
        if (r.points[0]) place(r.points[0]);
        else setFailed('引擎没算出来');
      })
      .catch((e: unknown) => !ctrl.signal.aborted && setFailed(e instanceof Error ? e.message : '引擎没有下载下来'))
      .finally(() => setProgress(''));
    return () => ctrl.abort();
  }, [tree, cur, auto, sure, engine, show, retry]);

  useEffect(() => {
    if (!drill?.over || drill.tone !== 'good' || won.includes(from.current)) return;
    const next = [...won, from.current];
    setWon(next);
    void learnProgress.put({ id, updatedAt: Date.now(), at: 0, done: false, won: next }).catch(() => undefined);
  }, [drill?.over]);

  const top = <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn/book')}>‹</button><b class="grow">{info?.title}</b></header>;
  if (!tree || !book) return <div class="page ln">{top}<p class="ln-empty">{indexError || (index && !info ? '这里没有内容' : '加载中…')}</p></div>;

  const stones = tree.moves(cur);
  const shown = info?.show ?? STEP_SHOW;
  const listed = drill ? (drill.hint && practice.yours ? kids : []) : white ? (more ? kids : kids.slice(0, shown)) : reply === undefined ? kids : [];
  const labels = listed.flatMap((c, i): Label[] => {
    const p = tree.point(c);
    if (!p) return [];
    if (tree.isLocked(c)) return [{ ...p, text: '🔒', tone: 'plain' }];
    return [{ ...p, text: drill ? undefined : String(i + 1), tone: 'good' }];
  });
  // 谱停笔了，黑已经冲四：白只有一处能挡
  const block = beyond && !drill && white ? onlyBlock(stones) : null;
  if (block) labels.push({ ...block, text: '1', tone: 'good' });

  const walk = (p: Point) => {
    if (!ready || asking || over || soon || auto) return;
    const c = tree.moveAt(cur, p);
    if (c >= 0 && tree.isLocked(c)) {
      const o = shelf?.find((x) => x.key === code);
      const f = o?.fours.find((x) => x.at.x === p.x && x.at.y === p.y);
      const key = o && lockKeyOf(o, f, f?.points.find((x) => x.state === 'lock'));
      if (o && key) setLocked(lockNamed(o, key));
      return;
    }
    if (c < 0 && (stones.some((m) => m.x === p.x && m.y === p.y) || (!white && (reply !== undefined || forbiddenOf(stones).some((m) => m.x === p.x && m.y === p.y))))) return;
    playStone();
    setCur(c >= 0 ? c : tree.addMove(cur, p, KifuFlag.User));
  };
  /** 退一步：退到上一个轮到白下的局面 */
  const back = () => {
    setShow(false);
    let n = tree.parent(cur);
    if (tree.nextStone(n) === 'black') n = tree.parent(n);
    setCur(n);
  };
  const start = () => {
    setShow(false);
    from.current = tree.moveKey(cur);
    practice.start('black');
  };
  /** 谱外要用引擎，手机里没有 */
  const wantEngine = beyond && !engine && !sure && (auto || (!!drill && !practice.yours && !drill.over));
  const flags = book.flagsOf(cur);
  const most = Math.max(0, ...kids.map((c) => book.leftOf(c)));
  const text = error
    ? error
    : over
      ? '黑棋连成五了'
      : asking || !ready
        ? '在问这一步…'
        : soon
          ? '后面的变化敬请期待'
          : failed
            ? failed
            : thinking
              ? progress || '电脑在算…'
              : beyond
                ? tail === undefined
                  ? white ? '谱里没有这手，可以接着下' : '谱里没有这手'
                  : tail & StepFlag.Gap ? '谱写到这里，结论没有算出来' : tail & StepFlag.Unproven ? '谱写到这里，作者标黑必胜（没有验证完）' : '谱写到这里，黑已必胜'
                : white
                  ? `白有 ${kids.length} 个防点${most ? `，黑最晚第 ${stones.length + 1 + most} 手连五` : ''}${flags & StepFlag.Unproven ? '（作者标的，没有验证完）' : flags & StepFlag.Gap ? '（黑的结论没有算出来）' : ''}`
                  : kids.length > 1 ? `黑有 ${kids.length} 个打点，挑一个` : '';
  const note = drill || !site.web.features.learnNotes || !book.note(cur) ? null : splitComment(book.note(cur));
  return (
    <div class="page ln">
      {top}
      <div class="ln-stage"><Board stones={stones} showNumbers labels={labels} onPick={drill ? practice.pick : walk} /></div>
      <div class="ln-status" aria-live="polite">
        {drill && !error ? (
          <>
            <span class="muted">{drill.over ? '' : practice.failed ? '没算出来' : wantEngine ? '谱里没有这手' : practice.yours ? '轮到你' : '对方在想…'}</span>
            <span class={`grow kifu-drill-text ${drill.tone}`}>{drill.text}</span>
            <span class="muted">✓ {drill.hit}　✗ {drill.miss}</span>
          </>
        ) : <span class="grow">{text}</span>}
        {!drill && beyond && white && !show && !thinking ? <button type="button" class="btn btn-sm" onClick={() => setShow(true)}>看黑怎么赢</button> : null}
        {error || failed ? <button type="button" class="btn btn-sm" onClick={() => setRetry((n) => n + 1)}>重试</button> : null}
        {!drill && white && !more && kids.length > shown ? <button type="button" class="btn btn-sm" onClick={() => setMore(true)}>更多</button> : null}
      </div>
      {wantEngine && !error ? (
        <div class="row ln-ask">
          <button type="button" class="btn grow" onClick={drill ? practice.undo : back}>退回</button>
          <button type="button" class="btn btn-primary grow" onClick={() => setEngine(true)}>{engineUsable('renju') ? `下载引擎接着算（约 ${Math.round(engineBytes('renju') / 1e6)} MB）` : '让电脑接着下'}</button>
        </div>
      ) : null}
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
          <button type="button" class="btn ln-nav" aria-label="后退" disabled={cur === book.top} onClick={back}>‹</button>
          <button type="button" class="btn btn-primary grow" disabled={!ready || asking || over || soon || !white || beyond} onClick={start}><span class="ln-turn black" />从这里练</button>
        </footer>
      )}
      <LockAsk at={locked} onClose={() => setLocked(null)} onRefresh={refresh} />
    </div>
  );
}
