import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  KIFU_ROOT,
  KifuFlag,
  labelTone,
  movesFromString,
  splitComment,
  type KifuTree,
  type Point,
  type Stone,
} from '@renju/core';
import { Board } from '../components/Board.tsx';
import { AiIcon, IconAction, forbiddenOf } from '../components/Study.tsx';
import { analyzeHere, type AnalyzeProgress, type LocalAnalysis } from '../engine/analyze.ts';
import { useSite } from '../site.ts';
import { go, up } from '../nav.ts';
import { kifuStore, type KifuSummary } from '../kifu/store.ts';
import { parseKifu } from '../kifu/parse.ts';
import { useDrill } from '../kifu/useDrill.ts';
import '../gamepage.css';
import './kifu.css';

/**
 * 打谱学习：导入 .lib / SGF，点着看分支，看谱里的标记和注释，自己写备注；AI 随时分析当前局面。
 * 「跟谱练」从当前局面开始，玩家下一方、机器人应另一方（kifu/useDrill.ts）。
 * /learn/kifu 是谱的列表，/learn/kifu/:id 是看谱。
 */
export function KifuPage({ id }: { id?: string }) {
  return id ? <KifuViewer id={id} /> : <KifuList />;
}

/** 刚导入的谱已经解析过，打开时直接用，不再解析一遍 */
const parsed = new Map<string, KifuTree>();

function sizeText(nodes: number): string {
  return nodes >= 10000 ? `${(nodes / 10000).toFixed(1)} 万手` : `${nodes} 手`;
}

function KifuList() {
  const [list, setList] = useState<KifuSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = () => void kifuStore.list().then(setList).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(reload, []);

  const onFile = async (file: File) => {
    setBusy(true);
    setError('');
    try {
      const bytes = await file.arrayBuffer();
      const r = await parseKifu(bytes, file.name);
      const id = `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const now = Date.now();
      parsed.set(id, r.tree);
      await kifuStore.put({ id, title: r.title || file.name.replace(/\.[^.]+$/, ''), format: r.format, bytes, nodes: r.tree.size - 1, addedAt: now, openedAt: now });
      go(`/learn/kifu/${id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (k: KifuSummary) => {
    if (!confirm(`删掉「${k.title}」和它的备注？`)) return;
    await kifuStore.remove(k.id);
    reload();
  };

  return (
    <div class="page gp-page">
      <div class="topbar gp-topbar">
        <button type="button" class="gp-brand bold" onClick={() => up('/learn')}>‹ 返回</button>
        <span class="grow bold gp-topbar-title">我的谱</span>
        <span class="gp-topbar-actions" />
      </div>
      <div class="gp-controls kifu-list">
        <input
          ref={fileRef}
          type="file"
          accept=".lib,.sgf,.txt"
          hidden
          onChange={(e) => {
            const f = (e.currentTarget as HTMLInputElement).files?.[0];
            (e.currentTarget as HTMLInputElement).value = '';
            if (f) void onFile(f);
          }}
        />
        <button type="button" class="btn btn-primary kifu-import" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? '正在读谱…' : '＋ 导入棋谱'}
        </button>
        <span class="small muted kifu-hint">.lib · SGF · 坐标串</span>
        {error ? <div class="kifu-error">{error}</div> : null}
        {list?.map((k) => (
          <div key={k.id} class="card kifu-item">
            <button type="button" class="kifu-item-main" onClick={() => go(`/learn/kifu/${k.id}`)}>
              <span class="bold kifu-item-title">{k.title}</span>
              <span class="tiny muted">{k.format.toUpperCase()} · {sizeText(k.nodes)}</span>
            </button>
            <button type="button" class="kifu-item-del" aria-label="删除" title="删除" onClick={() => void remove(k)}>×</button>
          </div>
        ))}
      </div>
    </div>
  );
}

type Ai = { node: number; progress: AnalyzeProgress | null; result: LocalAnalysis | null; error?: string };

function KifuViewer({ id }: { id: string }) {
  const site = useSite();
  const [tree, setTree] = useState<KifuTree | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [cur, setCur] = useState(KIFU_ROOT);
  /** 试下加了子节点时树本身不换，用它让页面重画 */
  const [, setTick] = useState(0);
  const [numbers, setNumbers] = useState(true);
  const [notes, setNotes] = useState<Map<string, string>>(new Map());
  const [draft, setDraft] = useState('');
  const [aiOn, setAiOn] = useState(false);
  const [ai, setAi] = useState<Ai | null>(null);
  const [sideAsk, setSideAsk] = useState(false);
  const practice = useDrill(tree, cur, setCur, site.bots.strength[4]);
  const { drill } = practice;

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const f = await kifuStore.get(id);
        if (!f) throw new Error('这份谱已经删掉了');
        const t = parsed.get(id) ?? (await parseKifu(f.bytes, `${f.title}.${f.format}`)).tree;
        parsed.delete(id);
        const ns = await kifuStore.notes(id);
        if (!alive) return;
        setTitle(f.title);
        setNotes(new Map(ns.map((n) => [n.key, n.text])));
        setTree(t);
        if (f.lastKey) {
          const at = t.find(movesFromString(f.lastKey));
          if (at >= 0) setCur(at);
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  const key = tree ? tree.moveKey(cur) : '';
  useEffect(() => setDraft(notes.get(key) ?? ''), [key, notes]);

  // 记住看到哪里，下次接着看（试下的局面不记）
  useEffect(() => {
    if (!tree || drill || tree.isUser(cur)) return;
    const t = setTimeout(() => void kifuStore.touch(id, key).catch(() => undefined), 800);
    return () => clearTimeout(t);
  }, [tree, cur, !!drill]);

  const saveNote = (text: string) => {
    setNotes((m) => {
      const next = new Map(m);
      if (text.trim()) next.set(key, text);
      else next.delete(key);
      return next;
    });
    void kifuStore.setNote(id, key, text).catch(() => undefined);
  };
  useEffect(() => {
    if (draft === (notes.get(key) ?? '')) return;
    const t = setTimeout(() => saveNote(draft), 600);
    return () => clearTimeout(t);
  }, [draft]);

  const moves = useMemo(() => (tree ? tree.moves(cur) : []), [tree, cur]);
  const toMove: Stone = tree ? tree.nextStone(cur) : 'black';

  // AI 打开时，停在哪个局面就分析哪个局面
  useEffect(() => {
    if (!aiOn || !tree) return;
    const ctrl = new AbortController();
    const node = cur;
    setAi({ node, progress: null, result: null });
    analyzeHere(
      'renju',
      moves,
      { nodes: site.bots.analysisNodes, maxSeconds: site.bots.analysisMaxSeconds },
      (progress) => setAi((a) => (a && a.node === node ? { ...a, progress } : a)),
      ctrl.signal,
      site.bots.analysisNbest ?? 3,
    )
      .then((result) => !ctrl.signal.aborted && setAi({ node, progress: null, result }))
      .catch((e: unknown) => !ctrl.signal.aborted && setAi({ node, progress: null, result: null, error: e instanceof Error ? e.message : 'AI 没有下载下来' }));
    return () => ctrl.abort();
  }, [aiOn, tree, cur]);

  if (error) {
    return (
      <div class="page gp-page">
        <div class="topbar gp-topbar">
          <button type="button" class="gp-brand bold" onClick={() => up('/learn/kifu')}>‹ 返回</button>
          <span class="grow bold gp-topbar-title">我的谱</span>
          <span class="gp-topbar-actions" />
        </div>
        <div class="gp-controls kifu-error">{error}</div>
      </div>
    );
  }
  if (!tree) {
    return (
      <div class="page gp-page">
        <div class="topbar gp-topbar">
          <button type="button" class="gp-brand bold" onClick={() => up('/learn/kifu')}>‹ 返回</button>
          <span class="grow bold gp-topbar-title">正在读谱…</span>
          <span class="gp-topbar-actions" />
        </div>
      </div>
    );
  }

  const real = moves.filter((m) => !m.virtual);
  const userFrom = (() => {
    let n = 0;
    for (const c of tree.path(cur)) {
      if (tree.isUser(c)) return n;
      if (tree.isMove(c) && !tree.isVirtual(c)) n++;
    }
    return undefined;
  })();
  const stones = real.map((m) => ({ x: m.x, y: m.y, stone: m.stone }));

  // 下一步：谱里的着法画小点（带字就写字），谱里的棋盘文字直接写在点上
  const labels = new Map<string, Point & { text?: string; tone?: 'good' | 'bad' | 'plain' }>();
  for (const c of !drill || (drill.hint && practice.yours) ? tree.children(cur) : []) {
    const p = tree.point(c);
    if (!p || tree.isVirtual(c) || (drill && tree.isUser(c))) continue;
    const text = tree.boardText(c);
    const k = `${p.x},${p.y}`;
    if (tree.isLabel(c) && !text) continue;
    if (labels.get(k)?.text && !text) continue;
    labels.set(k, { ...p, text: text || undefined, tone: tree.isUser(c) ? 'plain' : text ? labelTone(text) : 'good' });
  }

  const labelsHere = tree.children(cur).some((c) => !tree.isVirtual(c) && !tree.isUser(c));

  const aiHere = ai && ai.node === cur ? ai : null;
  const pct = (w: number) => `${Math.round(w * 100)}`;
  const hints = aiOn && aiHere?.result
    ? aiHere.result.points.map((p, i) => ({ x: p.x, y: p.y, rank: i, text: p.mate !== undefined ? (p.mate > 0 ? '胜' : '负') : pct(p.winrate) }))
    : undefined;
  const marks = toMove === 'black' ? forbiddenOf(moves.map((m) => ({ x: m.x, y: m.y }))) : [];

  const pick = (p: Point) => {
    if (moves.some((m) => m.x === p.x && m.y === p.y)) return;
    const hit = tree.moveAt(cur, p);
    if (hit >= 0) {
      setCur(hit);
      return;
    }
    setCur(tree.addMove(cur, p, KifuFlag.User));
    setTick((t) => t + 1);
  };

  const parentMove = (n: number) => {
    let c = tree.parent(n);
    while (c > 0 && (tree.isVirtual(c) || !tree.isMove(c))) c = tree.parent(c);
    return Math.max(c, KIFU_ROOT);
  };
  const forward = (n: number) => {
    let c = tree.moveChildren(n)[0];
    while (c !== undefined && tree.isVirtual(c)) {
      const after = tree.moveChildren(c)[0];
      if (after === undefined) break;
      c = after;
    }
    return c;
  };
  const next = forward(cur);
  const backToKifu = () => {
    let c = cur;
    while (c > 0 && tree.isUser(c)) c = tree.parent(c);
    setCur(c);
  };

  const comment = splitComment(tree.comment(cur));
  const startDrill = (side: Stone) => {
    setSideAsk(false);
    setAiOn(false);
    practice.start(side);
  };
  const branches = tree.moveChildren(cur).filter((c) => !tree.isUser(c)).length;
  const status = aiOn
    ? aiHere?.error ?? (aiHere?.result ? (aiHere.result.note ?? `${toMove === 'black' ? '黑' : '白'}走：AI 推荐的点标了胜率`) : 'AI 正在算…')
    : branches > 1
      ? `这里谱里有 ${branches} 种下法`
      : branches === 0 && !tree.isUser(cur)
        ? '谱到这里结束'
        : '';

  return (
    <div class="page gp-page">
      <div class="topbar gp-topbar">
        <button type="button" class="gp-brand bold" onClick={() => up('/learn/kifu')}>‹ 返回</button>
        <span class="grow bold gp-topbar-title kifu-title">{title}</span>
        <span class="gp-topbar-actions" />
      </div>
      <div class="gp-controls">
        <Board stones={stones} showNumbers={numbers} labels={labels.size ? [...labels.values()] : undefined} hints={hints} marks={marks} altFrom={userFrom} onPick={drill ? practice.pick : pick} onBack={drill ? (drill.back.length ? practice.undo : undefined) : cur === KIFU_ROOT ? undefined : () => setCur(parentMove(cur))} />
        <div class="kifu-status small">
          <span class="bold">{real.length ? `第 ${real.length} 手` : '开局'}</span>
          {drill ? (
            <>
              <span class="muted">{drill.over ? '' : practice.failed ? '没算出来' : practice.yours ? '轮到你' : '对方在想…'}</span>
              <span class={`grow kifu-drill-text ${drill.tone}`}>{drill.text}</span>
              <span class="muted">✓ {drill.hit}　✗ {drill.miss}</span>
            </>
          ) : (
            <span class="muted">{status}</span>
          )}
        </div>
        {drill ? (
          <div class="study-acts">
            <IconAction icon={<span class="kifu-num-icon">↶</span>} label="悔棋" disabled={!drill.back.length} onClick={practice.undo} />
            <IconAction icon={<span class="kifu-num-icon">?</span>} label="提示" on={drill.hint} disabled={!practice.yours || drill.over || !labelsHere} onClick={practice.toggleHint} />
            {practice.failed ? <IconAction icon={<span class="kifu-num-icon">⟳</span>} label="重试" onClick={practice.again} /> : null}
            <IconAction icon={<span class="kifu-num-icon">⏮</span>} label="重来" onClick={practice.restart} />
            <IconAction icon={<span class="kifu-num-icon">×</span>} label="结束" onClick={practice.stop} />
          </div>
        ) : null}
        {drill ? null : <>
        <div class="study-nav">
          <button class="btn" disabled={cur === KIFU_ROOT} aria-label="回到开头" onClick={() => setCur(KIFU_ROOT)}>⏮</button>
          <button class="btn big" disabled={cur === KIFU_ROOT} aria-label="后退" onClick={() => setCur(parentMove(cur))}>◀</button>
          <button class="btn big" disabled={next === undefined} aria-label="前进" onClick={() => next !== undefined && setCur(next)}>▶</button>
          <button class="btn" disabled={next === undefined} aria-label="走到这条变化的最后" onClick={() => setCur(tree.lineEnd(cur))}>⏭</button>
        </div>
        <div class="study-acts">
          <IconAction icon={<AiIcon spin={aiOn && !!aiHere && !aiHere.result && !aiHere.error} />} label="AI 分析" on={aiOn} onClick={() => setAiOn((v) => !v)} />
          <IconAction icon={<span class="kifu-num-icon">12</span>} label="手数" on={numbers} onClick={() => setNumbers((v) => !v)} />
          <IconAction icon={<span class="kifu-num-icon">↩</span>} label="回到谱" disabled={!tree.isUser(cur)} onClick={backToKifu} />
          <IconAction icon={<span class="kifu-num-icon">练</span>} label="跟谱练" on={sideAsk} onClick={() => setSideAsk((v) => !v)} />
        </div>
        {sideAsk ? (
          <div class="kifu-drill-acts">
            <button type="button" class="btn btn-primary" onClick={() => startDrill('black')}>● 执黑</button>
            <button type="button" class="btn btn-primary" onClick={() => startDrill('white')}>○ 执白</button>
          </div>
        ) : null}
        {comment.title || comment.body ? (
          <div class="card kifu-comment">
            {comment.title ? <div class="bold">{comment.title}</div> : null}
            {comment.body ? <div class="kifu-comment-body">{comment.body}</div> : null}
          </div>
        ) : null}
        <label class="card kifu-note">
          <span class="kifu-note-icon" aria-hidden="true">✎</span>
          <textarea
            rows={2}
            placeholder="写备注（存在这台设备上）"
            value={draft}
            onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
            onBlur={() => draft !== (notes.get(key) ?? '') && saveNote(draft)}
          />
        </label>
        </>}
      </div>
    </div>
  );
}
