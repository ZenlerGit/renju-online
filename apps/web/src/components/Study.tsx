import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import {
  Board as BoardModel,
  createReview,
  getRule,
  movesFromString,
  movesToString,
  reviewBack,
  reviewBranchPoint,
  reviewDepth,
  reviewEnd,
  reviewForward,
  reviewIsMain,
  reviewJump,
  reviewLeaves,
  reviewMoves,
  reviewPlay,
  reviewStart,
  toCoord,
  type AnalysisPoint,
  type AnalyzeJobView,
  type Point,
  type ReviewState,
  type RuleId,
  type Stone,
} from '@renju/core';
import { Board } from './Board.tsx';
import { shareGame, shareToast } from '../shareGame.ts';
import { useSite } from '../site.ts';
import { Presence } from './Presence.tsx';

/** 黑棋禁手点：复盘时照常标出，但不强制 */
export function forbiddenOf(moves: Point[]): Point[] {
  if (moves.length % 2 === 1) return [];
  const board = new BoardModel();
  moves.forEach((m, i) => board.place(m.x, m.y, i % 2 === 0 ? 'black' : 'white'));
  const rule = getRule('renju');
  const out: Point[] = [];
  for (let y = 0; y < board.size; y++) for (let x = 0; x < board.size; x++) if (board.isEmpty(x, y) && rule.forbidden(board, x, y, 'black')) out.push({ x, y });
  return out;
}

const stonesOf = (moves: Point[]) => moves.map((m, i) => ({ x: m.x, y: m.y, stone: (i % 2 === 0 ? 'black' : 'white') as Stone }));

interface Props {
  /** 初始的着法树（载入对局时原局就是实战） */
  initial: ReviewState;
  rule: RuleId;
  /** 有原局时叫“实战”，空棋盘摆谱叫“主线” */
  hasGame: boolean;
  /** 分享这盘用（来自房间的对局才有） */
  roomId?: string | null;
  /** 标题栏右边的额外按钮（如“换一局”） */
  extra?: ComponentChildren;
  /** 实战里哪几手是机器人托管下的（下标从 0 起） */
  autoAt?: readonly boolean[];
  /** 有这个时“复制局面代码”换成“局面代码”弹窗，点确定按代码刷新局面；返回错误提示，成功返回空 */
  onCode?: (text: string) => Promise<string | void>;
  /** 手序是随便排的（图片识谱只认出局面）：默认不显示手数 */
  fakeOrder?: boolean;
  /** 默认显示手数（棋谱页默认不显示） */
  numbers?: boolean;
  /** 显示“自动播放”（沿实战一手手往前走） */
  autoplay?: boolean;
  /** 叠在棋盘左下角的开局名 */
  badge?: ComponentChildren;
}

/** 分析结果：按节点缓存，翻回去还能看 */
type Result = { status: 'running' | 'queued'; job: AnalyzeJobView } | { status: 'done'; job: AnalyzeJobView } | { status: 'failed'; message: string };

/**
 * 独立复盘（自己看，不影响别人）：前进后退；在任意一手点一个和实战不同的点就进入推演（变化），
 * “回到实战”清掉自己摆的子；不管在不在推演，都能看局面代码、让 AI 分析。
 * 房间历史对局（浮层）、棋谱分享页、首页“复盘推演”共用这一个组件。
 */
export function StudyBoard({ initial, rule, hasGame, roomId, extra, autoAt, onCode, fakeOrder, numbers = true, autoplay, badge }: Props) {
  const site = useSite();
  const features = site.web.features;
  const [tree, setTree] = useState(initial);
  const [codeOpen, setCodeOpen] = useState(false);
  const [showNumbers, setShowNumbers] = useState(numbers);
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState('');
  const toast = (t: string) => {
    setNote(t);
    if (t) window.setTimeout(() => setNote(''), 2500);
  };
  const main = hasGame ? '实战' : '主线';

  const moves = useMemo(() => reviewMoves(tree), [tree]);
  const depth = reviewDepth(tree);
  const onMain = reviewIsMain(tree);
  const branchAt = onMain ? depth : reviewDepth(tree, reviewBranchPoint(tree));
  const leaves = reviewLeaves(tree);
  const marks = useMemo(() => (rule === 'renju' ? forbiddenOf(moves) : []), [moves, rule]);

  // ---------- AI 分析（个人分析接口：排队、轮询） ----------
  const analysisOn = site.bots.analysis;
  const [results, setResults] = useState<Record<number, Result>>({});
  // 换了一局：节点编号会重复，分析结果一起清掉
  useEffect(() => {
    setTree(initial);
    setResults({});
    setShowNumbers(numbers && !fakeOrder);
    setPlaying(false);
  }, [initial]);

  // 自动播放：沿实战每 0.8 秒往前一手，到头或进了推演就停
  useEffect(() => {
    if (!playing) return;
    const next = reviewForward(tree);
    if (!onMain || next.cursor === tree.cursor) return setPlaying(false);
    const t = window.setTimeout(() => setTree(next), 800);
    return () => window.clearTimeout(t);
  }, [playing, tree]);
  /** 手动操作棋盘时停掉自动播放 */
  const act = (next: ReviewState) => {
    setPlaying(false);
    setTree(next);
  };
  /** 回到实战：清掉自己摆的所有子，停在开始推演的那一手 */
  const backToMain = () => {
    const mainLine = reviewMoves(reviewJump(tree, leaves[0]!));
    const fresh = createReview(tree.gameId, mainLine);
    act(reviewBack(fresh, mainLine.length - branchAt));
  };
  /** 局面代码弹窗的“确定”（父组件没接管时）：从第一手起按代码摆，和实战一样的部分沿实战走，不同处自动成推演 */
  const applyCode = async (text: string): Promise<string | void> => {
    const rest = text.replace(/[a-o]\d{1,2}/gi, '').replace(/[\s,，;；、.。\-—>→]+/g, '');
    if (rest) return `有看不懂的内容：${rest.slice(0, 12)}。列是 a–o，行是 1–15`;
    let list: Point[];
    try {
      list = movesFromString(text);
    } catch {
      return '局面代码里有不认识的坐标，列是 a–o，行是 1–15';
    }
    let t: ReviewState | null = reviewStart(tree);
    for (const m of list) {
      t = t && reviewPlay(t, m);
      if (!t) return '局面代码里有重复的落点，检查一下';
    }
    act(t!);
  };
  const node = tree.cursor;
  const res = results[node];
  const polling = useRef<number | null>(null);
  useEffect(() => () => void (polling.current && window.clearTimeout(polling.current)), []);
  const analyze = async () => {
    const at = node;
    const put = (r: Result) => setResults((m) => ({ ...m, [at]: r }));
    try {
      const r = await fetch('/api/games/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rule, moves }) });
      const data = await r.json();
      if (!r.ok) return put({ status: 'failed', message: data.message ?? '分析失败，可以再点一次' });
      let job = data as AnalyzeJobView;
      put({ status: job.status === 'done' ? 'done' : 'queued', job });
      while (job.status === 'queued' || job.status === 'running') {
        await new Promise((ok) => (polling.current = window.setTimeout(ok, 1000)));
        const g = await fetch(`/api/games/analyze/${job.id}`);
        if (!g.ok) return put({ status: 'failed', message: '分析结果已过期，可以再点一次' });
        job = (await g.json()) as AnalyzeJobView;
        put(job.status === 'done' ? { status: 'done', job } : job.status === 'failed' ? { status: 'failed', message: job.error ?? '分析失败，可以再点一次' } : { status: job.status, job });
      }
    } catch {
      put({ status: 'failed', message: '网络不太好，可以再点一次' });
    }
  };
  const side = depth % 2 === 0 ? '黑' : '白';
  const pct = (w: number) => `${Math.round(w * 100)}%`;
  const verdict = (p: AnalysisPoint) => (p.mate !== undefined ? (p.mate > 0 ? `${side}必胜（${p.mate} 手内）` : `${side}必败`) : `${side}胜率 ${pct(p.winrate)}`);
  const done = res?.status === 'done' ? res.job : undefined;
  const [pvOn, setPvOn] = useState(false);
  const hints = done ? done.points.map((p, i) => ({ x: p.x, y: p.y, rank: i, text: p.mate !== undefined ? (p.mate > 0 ? '胜' : '负') : pct(p.winrate).replace('%', '') })) : undefined;
  const ghosts =
    done && pvOn && done.points[0]
      ? done.points[0].pv.slice(1, 9).map((p, i) => ({ x: p.x, y: p.y, stone: ((depth + 1 + i) % 2 === 0 ? 'black' : 'white') as Stone, label: String(i + 2) }))
      : undefined;
  const running = res && (res.status === 'queued' || res.status === 'running') ? res.job : null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setTick((x) => x + 1), 500);
    return () => window.clearInterval(t);
  }, [!!running]);
  const secsLeft = running?.status === 'running' && running.startedAt ? Math.max(0, Math.ceil(running.seconds - (running.now - running.startedAt) / 1000)) : 0;

  // ---------- 分享 ----------
  const share = async () => {
    if (!tree.gameId) return;
    const out = await shareGame(tree.gameId, roomId ?? null, '五子棋 · 棋谱');
    toast(shareToast[out]);
  };

  const atLast = reviewForward(tree).cursor === tree.cursor;
  return (
    <div class="stack study" style={{ gap: '8px' }}>

      <div style={{ position: 'relative' }}>
      {badge}
      <Board stones={stonesOf(moves)} showNumbers={showNumbers} marks={marks} hints={hints} ghosts={ghosts} altFrom={onMain ? undefined : branchAt} onPick={(p) => {
        const next = reviewPlay(tree, p);
        if (next) act(next);
      }} />
      </div>

      {/* 变化提示条放在棋盘下面：出现时棋盘不会往下跳，连续点不会点错位置 */}
      {!onMain ? (
        <div class="study-var" role="status">
          <span class="grow">
            <b>推演</b> · 第 {branchAt + 1} 手起 · 已摆 {depth - branchAt} 手
          </span>
          <button class="btn btn-sm btn-primary" onClick={backToMain}>
            回到{main}
          </button>
        </div>
      ) : null}
      <div class="row" style={{ gap: '6px' }}>
        <button class="btn btn-sm" disabled={depth === 0} aria-label="回到开头" onClick={() => act(reviewStart(tree))}>⏮</button>
        <button class="btn btn-sm" disabled={depth === 0} aria-label="后退" onClick={() => act(reviewBack(tree))}>◀</button>
        <span class="small num grow" style={{ textAlign: 'center' }}>
          第 {depth} 手{onMain ? '' : '（推演）'}
          {onMain && autoAt?.[depth - 1] ? <span class="auto-tag">托管</span> : null}
        </span>
        <button class="btn btn-sm" aria-label="前进" onClick={() => act(reviewForward(tree))}>▶</button>
        <button class="btn btn-sm" aria-label="跳到结尾" onClick={() => act(reviewEnd(tree))}>⏭</button>
      </div>

      {leaves.length > 1 ? (
        <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
          <span class="tiny muted">分支：</span>
          {leaves.map((id, i) => (
            <button key={id} class={`chip${tree.cursor === id ? ' on' : ''}`} style={{ minHeight: '30px', fontSize: '12px' }} onClick={() => act(reviewJump(tree, id))}>
              {i === 0 ? main : `推演 ${i}`}（{reviewDepth(tree, id)} 手）
            </button>
          ))}
        </div>
      ) : null}

      {/* 功能按钮一行：图标 + 小字 */}
      <div class="study-acts">
        {analysisOn ? (
          <IconAction
            label={done ? '已分析' : running ? '分析中' : 'AI 分析'}
            title={moves.length === 0 ? '摆几手棋后可以让 AI 分析' : 'AI 分析这个局面（约 10 秒）'}
            on={!!done}
            disabled={!!running || !!done || moves.length === 0}
            onClick={analyze}
            icon={<AiIcon spin={!!running} />}
          />
        ) : null}
        {autoplay && onMain ? (
          <IconAction
            label={playing ? '暂停' : atLast ? '从头播' : '播放'}
            title="沿实战自动往前播"
            on={playing}
            disabled={!playing && atLast && depth === 0}
            onClick={() => {
              if (playing) return setPlaying(false);
              if (atLast) setTree(reviewStart(tree)); // 在最后一手：从头播
              setPlaying(true);
            }}
            icon={playing ? <PauseIcon /> : <PlayIcon />}
          />
        ) : null}
        {onCode || features.copyCode ? <IconAction label="局面代码" title="查看、修改局面代码" onClick={() => setCodeOpen(true)} icon={<CodeIcon />} /> : null}
        {tree.gameId ? <IconAction label="分享" title="分享这盘棋" onClick={share} icon={<ShareIcon />} /> : null}
        {extra}
      </div>
      {analysisOn && res ? (
        <div class="stack" style={{ gap: '6px' }}>
          {running?.status === 'queued' ? <span class="small muted" aria-live="polite">排队中{running.ahead > 0 ? `，前面还有 ${running.ahead} 个` : '…'}</span> : null}
          {running?.status === 'running' ? <span class="small muted" aria-live="polite">AI 正在分析…{secsLeft > 0 ? ` 约 ${secsLeft} 秒` : ' 马上好'}</span> : null}
          {res?.status === 'failed' ? <span class="small" style={{ color: '#b42318' }}>{res.message}</span> : null}
          {done ? (
            <div class="stack" style={{ gap: '4px' }} aria-live="polite">
              {done.points.map((p, i) => (
                <div key={i} class="row small" style={{ gap: '8px' }}>
                  <span class="bold" style={{ width: '40px', color: i === 0 ? 'var(--ok)' : 'var(--muted)' }}>{i === 0 ? '最佳' : `候选 ${i}`}</span>
                  <span class="bold num" style={{ width: '36px' }}>{toCoord(p)}</span>
                  <span class="grow">{verdict(p)}</span>
                </div>
              ))}
              <div class="row" style={{ gap: '8px' }}>
                {done.points[0] && done.points[0].pv.length > 1 ? (
                  <button class={`chip btn-sm${pvOn ? ' on' : ''}`} style={{ minHeight: '30px' }} aria-pressed={pvOn} onClick={() => setPvOn(!pvOn)}>后续变化</button>
                ) : null}
                <span class="tiny muted grow">{done.strong ? `轮到${side}走 · 胜率是${side}方的` : 'AI 引擎暂时不可用，这是简易估算，仅供参考'}</span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <span class="tiny muted">在任意一手点棋盘就能接着摆（自动黑白交替）；和{main}不同就进入推演，自己摆的子手数用橙色圈标出，点“回到{main}”清掉。只在你自己这里，不影响别人。</span>
      {note ? <span class="tiny" style={{ color: 'var(--ok)' }} aria-live="polite">{note}</span> : null}
      <Presence show={codeOpen}>{() => <CodeDialog code={movesToString(moves)} onClose={() => setCodeOpen(false)} onOk={onCode ?? applyCode} />}</Presence>
    </div>
  );
}

/**
 * 局面代码弹窗：显示当前局面的代码（从第 1 手到现在这一手），可以改；
 * 全选、复制、粘贴、撤回（撤销上一次修改），确定后按代码刷新局面。
 */
function CodeDialog({ code, onClose, onOk }: { code: string; onClose: () => void; onOk: (text: string) => Promise<string | void> }) {
  const [text, setText] = useState(code);
  const [history, setHistory] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  // 连着打字算一次修改（停顿 1 秒以上、粘贴才另记一次），撤回时一次退一段
  const lastEdit = useRef(0);
  const change = (next: string, typing = false) => {
    if (next === text) return;
    const now = Date.now();
    if (!typing || now - lastEdit.current > 1000) setHistory((h) => [...h.slice(-50), text]);
    lastEdit.current = typing ? now : 0;
    setText(next);
    setMsg(null);
  };
  const selectAll = () => {
    area.current?.focus();
    area.current?.select();
  };
  const copy = async () => {
    if (!text.trim()) return setMsg({ text: '没有可复制的内容', bad: true });
    try {
      await navigator.clipboard.writeText(text);
      setMsg({ text: '已复制' });
    } catch {
      selectAll();
      setMsg({ text: '浏览器不让直接复制，已全选，长按或 Ctrl+C 复制', bad: true });
    }
  };
  const paste = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (!t) return setMsg({ text: '剪贴板是空的', bad: true });
      change(t);
    } catch {
      area.current?.focus();
      setMsg({ text: '浏览器不让直接读剪贴板，请长按输入框粘贴', bad: true });
    }
  };
  const undo = () => {
    const prev = history[history.length - 1];
    if (prev === undefined) return;
    setHistory((h) => h.slice(0, -1));
    lastEdit.current = 0;
    setText(prev);
    setMsg(null);
  };
  const ok = async () => {
    setBusy(true);
    const err = await onOk(text.trim());
    setBusy(false);
    if (err) setMsg({ text: err, bad: true });
    else onClose();
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog" style={{ gap: '10px', width: 'min(420px, 92vw)', textAlign: 'left' }} role="dialog" aria-modal="true" aria-label="局面代码" onClick={(e) => e.stopPropagation()}>
        <div class="row">
          <span class="bold grow">局面代码</span>
          <button class="btn btn-sm" aria-label="关闭" onClick={onClose}>✕</button>
        </div>
        <span class="tiny muted">按落子顺序写的坐标，比如 h8i9j10；也可以粘贴棋谱分享链接。改完点“确定”，棋盘按代码重新摆。留空点确定就是清空棋盘。</span>
        <textarea ref={area} class="input" rows={4} value={text} placeholder="h8i9j10…" style={{ fontFamily: 'var(--mono, monospace)' }} onInput={(e) => change((e.target as HTMLTextAreaElement).value, true)} />
        {msg ? <span class="small" style={{ color: msg.bad ? '#b42318' : 'var(--ok)' }} aria-live="polite">{msg.text}</span> : null}
        <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
          <button class="btn btn-sm" onClick={selectAll}>全选</button>
          <button class="btn btn-sm" onClick={copy}>复制</button>
          <button class="btn btn-sm" onClick={paste}>粘贴</button>
          <button class="btn btn-sm" disabled={!history.length} onClick={undo}>撤回</button>
          <span class="grow" />
          <button class="btn btn-sm btn-primary" disabled={busy} onClick={ok}>{busy ? '正在载入…' : '确定'}</button>
        </div>
      </div>
    </div>
  );
}

/** 房间里的复盘浮层：盖在房间上面，关掉回到房间，人还在房间里 */
export function StudyOverlay({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => void (document.body.style.overflow = prev);
  }, []);
  return (
    <div class="study-overlay" role="dialog" aria-modal="true" aria-label={title}>
      <div class="topbar">
        <button class="btn btn-sm" onClick={onClose}>‹ 返回房间</button>
        <span class="bold grow" style={{ textAlign: 'center', paddingRight: '64px' }}>{title}</span>
      </div>
      <div style={{ padding: '0 16px 24px' }}>{children}</div>
    </div>
  );
}

/** 复盘下面一行功能按钮里的一个：上面图标、下面小字 */
export function IconAction({ icon, label, title, onClick, disabled, on }: { icon: ComponentChildren; label: string; title?: string; onClick: () => void; disabled?: boolean; on?: boolean }) {
  return (
    <button class={`study-act${on ? ' on' : ''}`} title={title ?? label} aria-label={title ?? label} disabled={disabled} onClick={onClick}>
      <span class="study-act-icon" aria-hidden="true">{icon}</span>
      <span class="study-act-label">{label}</span>
    </button>
  );
}

const svg = (children: ComponentChildren) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    {children}
  </svg>
);
/** 圆圈里写 AI；分析中转圈 */
export const AiIcon = ({ spin }: { spin?: boolean }) =>
  svg(
    <>
      <circle cx="12" cy="12" r="10" stroke-dasharray={spin ? '40 23' : undefined} class={spin ? 'study-spin' : undefined} />
      <text x="12" y="16" text-anchor="middle" font-size="10" font-weight="800" fill="currentColor" stroke="none" font-family="system-ui, sans-serif">AI</text>
    </>,
  );
export const PlayIcon = () => svg(<><circle cx="12" cy="12" r="10" /><path d="M10 8.5v7l6-3.5z" fill="currentColor" /></>);
export const PauseIcon = () => svg(<><circle cx="12" cy="12" r="10" /><path d="M10 9v6M14 9v6" /></>);
export const CodeIcon = () => svg(<><path d="M8 7l-5 5 5 5" /><path d="M16 7l5 5-5 5" /><path d="M13.5 5l-3 14" /></>);
export const ShareIcon = () => svg(<><path d="M12 15V3" /><path d="M7 8l5-5 5 5" /><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></>);
export const CameraIcon = () => svg(<><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.5" r="3.5" /></>);
