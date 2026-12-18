import { useEffect, useRef, useState } from 'preact/hooks';
import { createReview, movesFromString, movesToString, reviewPlay, type Point, type ReviewState, type RuleId } from '@renju/core';
import { CameraIcon, IconAction, StudyBoard } from '../components/Study.tsx';
import { Board } from '../components/Board.tsx';
import type { ImageReadResult } from '../recognize/index.ts';
import { useSite } from '../site.ts';
import '../gamepage.css';
import { Presence } from '../components/Presence.tsx';
import { HomeSettings } from '../components/Settings.tsx';
import { copyText, inWeChat } from '../components/Invite.tsx';
import { popIn } from '../flip.ts';

type Loaded = { tree: ReviewState; rule: RuleId; hasGame: boolean; roomId: string | null; title: string; fakeOrder?: boolean };

/** 一串着法能不能连成一盘：不重复、不出界 */
function treeFromMoves(gameId: string | null, moves: Point[]): ReviewState | null {
  let t: ReviewState | null = createReview(gameId, []);
  for (const m of moves) {
    t = t && reviewPlay(t, m);
    if (!t) return null;
  }
  return gameId ? createReview(gameId, moves) : t;
}

const EMPTY = (rule: RuleId): Loaded => ({ tree: createReview(null, []), rule, hasGame: false, roomId: null, title: '' });

/**
 * 复盘推演（首页入口）：进来就是空棋盘，自己摆变化、让 AI 分析。
 * 棋盘下面“局面代码”弹窗：看 / 改当前局面的代码（也能粘贴棋谱分享链接），确定后按代码重新摆。
 * “图片识谱”：选一张棋盘截图或照片，认出子和手数，核对后导入（识别代码按需加载）。
 */
export function StudyPage() {
  const site = useSite();
  const f = site.web.features;
  const [loaded, setLoaded] = useState<Loaded>(() => EMPTY('renju'));
  const rule = loaded.rule;
  const [image, setImage] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  /** 局面代码弹窗点确定：成功返回空，失败返回提示 */
  const applyCode = async (text: string): Promise<string | void> => {
    if (!text) {
      setLoaded(EMPTY(rule));
      return;
    }
    // 棋谱分享链接：直接载入那一局（实战 + 原规则）
    const link = /\/g\/([\w-]{8,64})/.exec(text);
    if (link) {
      try {
        const r = await fetch(`/api/games/${encodeURIComponent(link[1]!)}`);
        const data = (await r.json()) as { game?: { id: string; moves: Point[]; rule: RuleId; roomId: string; number: number } };
        if (!r.ok || !data.game) throw new Error();
        const g = data.game;
        setLoaded({ tree: createReview(g.id, g.moves), rule: g.rule, hasGame: true, roomId: g.roomId, title: `房间 ${g.roomId} 第 ${g.number} 局` });
        return;
      } catch {
        return '这个棋谱链接打不开，检查一下是否完整';
      }
    }
    // 坐标之间可以有空格、逗号等分隔；除此之外还剩字就是写错了
    const rest = text.replace(/[a-o]\d{1,2}/gi, '').replace(/[\s,，;；、.。\-—>→]+/g, '');
    if (rest) return `有看不懂的内容：${rest.slice(0, 12)}。列是 a–o，行是 1–15`;
    let moves: Point[];
    try {
      moves = movesFromString(text);
    } catch {
      return '局面代码里有不认识的坐标，列是 a–o，行是 1–15';
    }
    if (!moves.length) return '没读到坐标，局面代码长这样：h8i9j10';
    if (!treeFromMoves(null, moves)) return '局面代码里有重复的落点，检查一下';
    // 按代码摆好，停在最后一手；代码这一串当作主线
    setLoaded({ tree: createReview(null, moves), rule, hasGame: false, roomId: null, title: `${moves.length} 手` });
  };

  // 从房间“历史对局”点“去复盘”进来：/study?game=对局id&room=房间号，直接载入那一局，左上角回房间
  const [fromRoom] = useState(() => {
    const q = new URLSearchParams(location.search);
    const room = q.get('room');
    return room && /^\d{6}$/.test(room) ? room : null;
  });
  const [loadErr, setLoadErr] = useState('');
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    // 分享的局面链接：/study?code=h8i9j10&rule=renju，打开就是那个局面
    const code = q.get('code');
    const r = q.get('rule');
    if (code && /^[a-o0-9]{2,700}$/i.test(code)) {
      try {
        const moves = movesFromString(code);
        const rr: RuleId = r === 'freestyle' ? 'freestyle' : 'renju';
        if (treeFromMoves(null, moves)) setLoaded({ tree: createReview(null, moves), rule: rr, hasGame: false, roomId: null, title: '' });
      } catch {
        setLoadErr('这个局面链接不完整，打不开');
      }
    }
    const game = q.get('game');
    if (!game || !/^[\w-]{8,64}$/.test(game)) return;
    void applyCode(`/g/${game}`).then((err) => setLoadErr(err ? '这局棋打不开，可以回房间再试一次' : ''));
  }, []);

  // 从首页点“复盘推演”进来：整页淡入（只变透明度，不移动不缩放）
  const titleEl = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    try {
      if (sessionStorage.getItem('renju.studyArrive')) {
        sessionStorage.removeItem('renju.studyArrive');
        const page = titleEl.current?.closest('.page') ?? document.querySelector('main') ?? document.body.firstElementChild;
        popIn(page, { dy: 0, scale: 1, ms: 320 });
      }
    } catch {}
  }, []);

  /** 分享：链接里带当前局面的代码，打开直接进复盘推演 */
  const moves = useRef<Point[]>([]);
  const [note, setNote] = useState('');
  const share = async () => {
    const url = `${location.origin}/study?code=${movesToString(moves.current).replace(/[^a-o0-9]/gi, '')}&rule=${rule}`;
    const title = `五子棋 · 复盘推演（${moves.current.length} 手）`;
    if (!inWeChat() && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text: title, url });
        return;
      } catch (e) {
        if ((e as DOMException)?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(`${title}\n${url}`);
    setNote(ok ? '局面链接已复制，去粘贴给朋友吧' : '复制失败，请稍后再试');
    window.setTimeout(() => setNote(''), 2500);
  };

  return (
    <div class="page gp-page">
      <div class="topbar gp-topbar">
        <a class="gp-brand bold" href={fromRoom ? `/r/${fromRoom}` : '/'}>{fromRoom ? '‹ 返回房间' : '‹ 首页'}</a>
        <span ref={titleEl} class="grow bold gp-topbar-title">复盘推演</span>
        <button class="btn btn-sm study-share" onClick={() => void share()}>分享</button>
        <HomeSettings />
      </div>
      {note ? <div class="toast" role="status">{note}</div> : null}

      {!f.study ? (
        <div class="gp-empty stack">
          <span class="bold">复盘推演暂未开放</span>
          <a class="btn btn-primary" href="/">回到首页</a>
        </div>
      ) : (
        <div class="gp-controls">
          {loadErr ? <div class="small" style={{ color: '#b42318', marginBottom: '8px' }}>{loadErr}</div> : null}
          <StudyBoard
            initial={loaded.tree}
            rule={rule}
            hasGame={loaded.hasGame}
            roomId={loaded.roomId}
            onCode={f.studyCode ? applyCode : undefined}
            fakeOrder={loaded.fakeOrder}
            onMoves={(m) => (moves.current = m)}
            lead={
              <>
                {(['freestyle', 'renju'] as const).map((r) => (
                  <button key={r} class={`chip btn-sm${rule === r ? ' on' : ''}`} aria-pressed={rule === r} disabled={!!loaded.tree.gameId && rule !== r} onClick={() => setLoaded((l) => ({ ...l, rule: r }))}>
                    {r === 'renju' ? '有禁手' : '无禁手'}
                  </button>
                ))}
                {loaded.title ? <span class="tiny muted study-title">{loaded.title}</span> : null}
              </>
            }
            extra={
              f.studyImage ? (
                <>
                  <IconAction label="图片识谱" title="从截图或照片导入棋局" onClick={() => fileInput.current?.click()} icon={<CameraIcon />} />
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      const el = e.target as HTMLInputElement;
                      const file = el.files?.[0];
                      el.value = ''; // 同一张图再选一次也能触发
                      if (file) setImage(file);
                    }}
                  />
                </>
              ) : null
            }
          />
          <Presence show={!!image}>{() => image && (
            <ImageDialog
              file={image}
              onRetry={() => fileInput.current?.click()}
              onClose={() => setImage(null)}
              onImport={(moves, title, fakeOrder) => {
                // 识谱导入的局面当作“实战”：在别处接着摆后能“回实战”
                setLoaded({ tree: createReview(null, moves), rule, hasGame: true, roomId: null, title, fakeOrder });
                setImage(null);
              }}
            />
          )}</Presence>
        </div>
      )}
    </div>
  );
}

/** 图片识谱弹窗：识别中 → 原图和认出的棋盘并排给人核对 → 导入 */
function ImageDialog({ file, onRetry, onClose, onImport }: { file: File; onRetry: () => void; onClose: () => void; onImport: (moves: Point[], title: string, fakeOrder?: boolean) => void }) {
  const [res, setRes] = useState<ImageReadResult | null>(null);
  const [err, setErr] = useState('');
  const [url, setUrl] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    setRes(null);
    setErr('');
    let alive = true;
    // 识别在主线程跑几秒、页面会卡住：先让“识别中”画出来再开始
    const t = window.setTimeout(async () => {
      try {
        const m = await import('../recognize/index.ts');
        const r = await m.readBoardImage(file);
        if (!alive) return;
        if (r.stones.length < 2) setErr('没在图里找到棋子。请用包含整个棋盘的截图或照片，尽量拍正、拍清楚。');
        else setRes(r);
      } catch (e) {
        if (alive) setErr(e instanceof Error && e.message ? `识别失败：${e.message}` : '识别失败，换一张图试试');
      }
    }, 60);
    return () => {
      alive = false;
      window.clearTimeout(t);
      URL.revokeObjectURL(u);
    };
  }, [file]);

  const fake = res && !res.moves && res.balanced ? fakeOrder(res) : null;
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog" style={{ gap: '10px', width: 'min(520px, 94vw)', textAlign: 'left', maxHeight: '92dvh', overflowY: 'auto' }} role="dialog" aria-modal="true" aria-label="图片识谱" onClick={(e) => e.stopPropagation()}>
        <div class="row">
          <span class="bold grow">图片识谱</span>
          <button class="btn btn-sm" aria-label="关闭" onClick={onClose}>✕</button>
        </div>
        {!res && !err ? (
          <div class="stack" style={{ gap: '8px', alignItems: 'center', padding: '12px 0' }} aria-live="polite">
            {url ? <img src={url} alt="" style={{ maxWidth: '100%', maxHeight: '220px', borderRadius: '8px', opacity: 0.6 }} /> : null}
            <span class="bold">正在识别…</span>
            <span class="tiny muted">一般要几秒，期间页面可能会卡一下</span>
          </div>
        ) : null}
        {err ? (
          <>
            <span class="small" style={{ color: '#b42318' }}>{err}</span>
            <div class="row" style={{ gap: '6px' }}>
              <span class="grow" />
              <button class="btn btn-sm" onClick={onClose}>取消</button>
              <button class="btn btn-sm btn-primary" onClick={onRetry}>换一张图</button>
            </div>
          </>
        ) : null}
        {res ? (
          <>
            <span class="tiny muted">左边是原图，右边是认出来的棋盘。对照一下，没问题再导入；导入后可以在棋盘上接着摆。</span>
            <div class="row" style={{ gap: '8px', alignItems: 'flex-start' }}>
              <img src={url} alt="原图" style={{ width: '50%', minWidth: 0, borderRadius: '6px', objectFit: 'contain' }} />
              <div style={{ width: '50%', minWidth: 0 }}>
                <Board stones={res.moves ? res.moves.map((m, i) => ({ ...m, stone: i % 2 === 0 ? 'black' : 'white' })) : res.stones} showNumbers={!!res.moves} />
              </div>
            </div>
            <span class="small">{res.note}</span>
            {!res.moves && !res.balanced ? (
              <span class="small" style={{ color: '#b42318' }}>黑白子数对不上，摆不成黑白轮流下出来的局面。可能有子认错了，换一张更清楚的图试试。</span>
            ) : null}
            {fake ? <span class="tiny muted">没有手序，会按“黑白轮流”随便排一个顺序摆出这个局面：局面是对的，手数不是真的。</span> : null}
            <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
              <button class="btn btn-sm" onClick={onRetry}>换一张图</button>
              <span class="grow" />
              <button class="btn btn-sm" onClick={onClose}>取消</button>
              {res.moves ? (
                <button class="btn btn-sm btn-primary" onClick={() => onImport(res.moves!, `图片识谱 · ${res.moves!.length} 手`)}>按手序导入</button>
              ) : fake ? (
                <button class="btn btn-sm btn-primary" onClick={() => onImport(fake, `图片识谱 · 局面 ${fake.length} 子`, true)}>按局面导入</button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** 读不出手序：黑白交替排一个顺序（和 recognize/index.ts 的 movesFromPosition 一样，免得为它提前加载识别代码） */
function fakeOrder(r: ImageReadResult): Point[] | null {
  const b = r.stones.filter((s) => s.stone === 'black');
  const w = r.stones.filter((s) => s.stone === 'white');
  if (!(b.length === w.length || b.length === w.length + 1)) return null;
  const out: Point[] = [];
  b.forEach((s, i) => {
    out.push({ x: s.x, y: s.y });
    const o = w[i];
    if (o) out.push({ x: o.x, y: o.y });
  });
  return out;
}
