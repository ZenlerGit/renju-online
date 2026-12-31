import { useEffect, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { movesToString, canEnter, countGrades, gradeOf, lockKeyOf, rankOrder, shelfLabel, STARTER_NAME, starterSub, toCoord, unlockShelf, type Point, type ShelfFour, type ShelfOpening, type ShelfPoint, type ShelfState } from '@renju/core';
import { useSite } from '../site.ts';
import { inkOn } from '../components/Board.tsx';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { Presence } from '../components/Presence.tsx';
import { FeedbackDialog } from '../components/Settings.tsx';
import { go, up } from '../nav.ts';
import { getJson, myUnlocks, useLearnIndex } from './api.ts';

/** 结论的颜色（对黑棋说）：绿 = 必胜，蓝 = 平衡，红 = 必败 */
export const VERDICT_TONE = { win: 'good', balance: 'plain', lose: 'bad', unknown: 'plain' } as const;
export const RANK_NAME = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

let cached: { file: string; shelf: ShelfOpening[] } | null = null;
let known = new Set<string>();
/** 隔多久再问一次解开了哪些锁（页面在前台、目录里还有锁的时候） */
const RECHECK_MS = 15_000;

const hasLock = (shelf: readonly ShelfOpening[]) => shelf.some((o) => o.state === 'lock' || o.fours.some((f) => f.state === 'lock' || f.points.some((p) => p.state === 'lock')));

/** 棋谱学习的目录，解开了的锁当开放；keys 是解开了的锁，refresh 马上再问一次 */
export function useShelf(): { shelf: ShelfOpening[] | null; error: string; keys: ReadonlySet<string>; refresh: () => Promise<void> } {
  const { index, error } = useLearnIndex();
  const file = index?.shelf?.file;
  const [raw, setRaw] = useState(cached?.shelf ?? null);
  const [keys, setKeys] = useState<ReadonlySet<string>>(known);
  const [err, setErr] = useState('');
  const refresh = async () => {
    const got = await myUnlocks();
    if ([...got].sort().join() !== [...known].sort().join()) known = got;
    setKeys(known);
  };
  useEffect(() => {
    if (index && !file) return setRaw([]);
    if (!file) return;
    if (cached?.file === file) return setRaw(cached.shelf);
    getJson<ShelfOpening[]>(`/learndata/${file}`).then((s) => {
      cached = { file, shelf: s };
      setRaw(s);
    }, (e: Error) => setErr(e.message));
  }, [index, file]);
  const shelf = raw && unlockShelf(raw, keys);
  const locked = !!shelf && hasLock(shelf);
  useEffect(() => {
    void refresh();
    if (!locked) return;
    const tick = () => document.visibilityState === 'visible' && void refresh();
    const t = setInterval(tick, RECHECK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [locked]);
  return { shelf, error: error || err, keys, refresh };
}

/** 这台设备上次点开的开局，目录里排第一 */
const RECENT_KEY = 'renju.learnRecent';
const recent = () => {
  try {
    return localStorage.getItem(RECENT_KEY) ?? '';
  } catch {
    return '';
  }
};
const remember = (key: string) => {
  try {
    localStorage.setItem(RECENT_KEY, key);
  } catch {
    // 存不了就不记
  }
};

/** 小图只画中间 9×9 */
export const thumb = (pts: readonly Point[]) => pts.map((p, i) => ({ x: p.x - 3, y: p.y - 3, stone: i % 2 ? ('white' as const) : ('black' as const) }));
export const SMALL = { w: 9, h: 9 };

function Mark({ s }: { s: ShelfState }) {
  return s === 'lock' ? <i class="ln-mark" aria-label="要解锁">🔒</i> : null;
}

/** 点到锁着的：说怎么解锁，去提意见 */
/** 一把锁：键和给人看的名字 */
export interface LockAt {
  key: string;
  label: string;
}

/** 这一项锁在哪：四锁着就是这个四，只锁一个打点就是这个打点 */
export function lockAt(o: ShelfOpening, f?: ShelfFour, p?: ShelfPoint): LockAt | null {
  const key = lockKeyOf(o, f, p);
  return key ? lockNamed(o, key) : null;
}

/** 锁的键配上名字：「花月 · 花欲 · J10」 */
export const lockNamed = (o: ShelfOpening, key: string): LockAt => ({ key, label: shelfLabel([o], key) });

export function LockAsk({ at, onClose, onRefresh }: { at: LockAt | null; onClose: () => void; onRefresh: () => Promise<void> }) {
  const [feedback, setFeedback] = useState<LockAt | null>(null);
  const show = !!at;
  return (
    <>
      <Presence show={show}>
        {() => (
          <div class="overlay" onClick={onClose}>
            <div class="sheet" role="dialog" aria-modal="true" aria-label="怎么解锁" onClick={(e) => e.stopPropagation()}>
              <span class="bold" style={{ fontSize: '16px' }}>🔒 给我提个真实的反馈意见</span>
              <p class="small muted" style={{ margin: '6px 0 12px' }}>审核后即可解锁「{at?.label}」，不要敷衍哦</p>
              <div class="row" style={{ gap: '8px' }}>
                <button type="button" class="btn btn-primary grow" onClick={() => { onClose(); setFeedback(at); }}>去提意见</button>
                <button type="button" class="btn grow" onClick={() => void onRefresh().then(onClose)}>⟳ 刷新</button>
              </div>
            </div>
          </div>
        )}
      </Presence>
      {feedback ? <FeedbackDialog unlock={feedback} onClose={() => { setFeedback(null); void onRefresh(); }} /> : null}
    </>
  );
}

/** 里面全锁着（下面有单独放开的就不算） */
const fourLocked = (f: ShelfFour): ShelfState => (f.state === 'lock' && f.points.every((p) => p.state === 'lock') ? 'lock' : f.state);
const openingLocked = (o: ShelfOpening): ShelfState => (o.state === 'lock' && o.fours.every((f) => fourLocked(f) === 'lock') ? 'lock' : o.state);

/** 列表里的一项：锁着的点了弹解锁说明，不进去 */
function useLock(refresh: () => Promise<void>) {
  const [at, setAt] = useState<LockAt | null>(null);
  const guard = (s: ShelfState, lock: LockAt | null) => (e: Event) => {
    if (s !== 'lock' || !lock) return;
    e.preventDefault();
    setAt(lock);
  };
  return { guard, ask: <LockAsk at={at} onClose={() => setAt(null)} onRefresh={refresh} /> };
}

function Shell({ title, back, children, onRefresh }: { title: string; back: string; children: preact.ComponentChildren; onRefresh?: () => Promise<void> }) {
  return (
    <div class="page ln">
      <header class="ln-top">
        <button type="button" class="ln-icon" aria-label="返回" onClick={() => up(back)}>‹</button>
        <b class="grow">{title}</b>
        {onRefresh ? <button type="button" class="ln-icon" aria-label="刷新" onClick={() => void onRefresh()}>⟳</button> : null}
      </header>
      <div class="ln-home">{children}</div>
    </div>
  );
}

/** 谱里旋转、镜像的只记一个，玩家从 8 个方向摆都查得到；过了 10 亿就写「10 亿+」，不到的往下舍 */
const covered = (positions: number) => {
  const n = positions * 8;
  return n >= 1e9 ? '10 亿+' : n >= 1e8 ? `${Math.floor(n / 1e8)} 亿+` : `${Math.floor(n / 1e4)} 万+`;
};

/** 第一级：开局 */
export function ShelfPage() {
  const { shelf, error, refresh } = useShelf();
  const { index } = useLearnIndex();
  const starter = index?.starterSteps;
  const counts = index?.steps?.flatMap((s) => s.count ?? []) ?? [];
  const sum = (k: 'fives' | 'positions') => counts.reduce((n, c) => n + c[k], 0);
  const { guard, ask } = useLock(refresh);
  const last = recent();
  const list = shelf ? [...shelf].sort((a, b) => Number(b.key === last) - Number(a.key === last)) : null;
  return (
    <Shell title="棋谱学习" back="/learn" onRefresh={refresh}>
      {error ? <p class="ln-empty">{error}</p> : !shelf ? <p class="ln-empty">加载中…</p> : !shelf.length && !starter ? <p class="ln-empty">还没有内容，敬请期待</p> : null}
      {starter ? (
        <Link class="ln-now" href="/learn/starter">
          <span class="ln-thumb"><BoardThumb stones={thumb(starter[0]!.stones)} size={SMALL} /></span>
          <span class="grow"><b>{index?.starterText?.name || STARTER_NAME}</b><small>{index?.starterText?.sub || starterSub(starter.length)}</small></span>
          <span class="ln-play" aria-hidden="true">▶</span>
        </Link>
      ) : null}
      {starter && shelf?.length ? <h2>完整棋谱</h2> : null}
      {shelf?.length && counts.length ? <p class="ln-total">收录 <b>{shelf.length}</b> 个开局、<b>{shelf.reduce((n, o) => n + o.fours.length, 0)}</b> 个白 4、<b>{sum('fives')}</b> 种第五手变化，覆盖 <b>{covered(sum('positions'))}</b> 个局面</p> : null}
      <div class="ln-grid">
        {list?.map((o) => (
          <Link key={o.key} class="ln-tile" href={`/learn/book/${o.key}`} onClick={guard(openingLocked(o), lockAt(o))}>
            <span class="ln-thumb"><BoardThumb stones={thumb(o.stones)} size={SMALL} /><Mark s={openingLocked(o)} /></span>
            <b>{o.title}</b>
            <small>{o.key === last ? '上次看到这' : `${o.fours.length} 个四`}</small>
          </Link>
        ))}
      </div>
      {ask}
    </Shell>
  );
}

/** 一个四每种结论各几个点 */
function Counts({ f }: { f: ShelfFour }) {
  const grades = useSite().openingGrades;
  return (
    <span class="ln-counts">
      {countGrades(f.points, grades).map(({ grade, n }) => <i key={grade.key} title={grade.name} style={{ background: grade.color, color: inkOn(grade.color) }}>{n}</i>)}
    </span>
  );
}

/** 第二级：一个开局的所有四 */
export function ShelfOpeningPage({ code }: { code: string }) {
  const { shelf, error, refresh } = useShelf();
  const o = shelf?.find((x) => x.key === code);
  const step = useLearnIndex().index?.steps?.some((s) => s.key === code);
  const { guard, ask } = useLock(refresh);
  useEffect(() => {
    if (o) remember(o.key);
  }, [o?.key]);
  return (
    <Shell title={o?.title ?? ''} back="/learn/book" onRefresh={refresh}>
      {error ? <p class="ln-empty">{error}</p> : shelf && !o ? <p class="ln-empty">这里没有内容</p> : null}
      {o?.state === 'open' && step ? <button type="button" class="btn btn-primary btn-block ln-whole" onClick={() => go(`/learn/book/${o.key}/-/${movesToString(o.stones)}`)}>从白 4 开始走</button> : null}
      <div class="ln-rows">
        {o?.fours.map((f) => (
          <Link key={f.key} class="card ln-row" href={`/learn/book/${o.key}/${encodeURIComponent(f.name)}`} onClick={guard(fourLocked(f), lockAt(o, f))}>
            <span class="ln-thumb ln-thumb-sm"><BoardThumb stones={thumb([...o.stones, f.at])} size={SMALL} /></span>
            <b class="grow">{f.name}</b>
            <Counts f={f} />
            <Mark s={fourLocked(f)} />
          </Link>
        ))}
      </div>
      {ask}
    </Shell>
  );
}

/** 第三级：一个四的所有打点，一行一个，按第几打排，前面小图标出打点，颜色是结论 */
export function ShelfFourPage({ code, name }: { code: string; name: string }) {
  const { shelf, error, refresh } = useShelf();
  const o = shelf?.find((x) => x.key === code);
  const f = o?.fours.find((x) => x.name === name);
  const step = useLearnIndex().index?.steps?.find((s) => s.key === code);
  const grades = useSite().openingGrades;
  const [soon, setSoon] = useState(false);
  const [lock, setLock] = useState<LockAt | null>(null);
  if (!o || !f) return <Shell title={name} back={`/learn/book/${code}`}>{error || (shelf ? <p class="ln-empty">这里没有内容</p> : null)}</Shell>;

  const stepUrl = (moves: Point[]) => `/learn/book/${code}/${encodeURIComponent(name)}/${movesToString(moves)}`;
  /** 谱库里有的点进去一步一问，没有的看传上来的整份谱 */
  const ready = (p: ShelfPoint) => !!step?.points?.includes(p.key) || (canEnter(p) && !!o.id);
  const open = (p: ShelfPoint) => {
    if (p.state === 'lock') return setLock(lockAt(o, f, p));
    if (step?.points?.includes(p.key)) return go(stepUrl([...o.stones, f.at, p.at]));
    if (canEnter(p) && o.id) return go(`/learn/o/${o.id}?at=${p.move}`);
    setSoon(true);
  };
  const points = [...f.points].sort((a, b) => rankOrder(a) - rankOrder(b) || Number(a.prime) - Number(b.prime));
  const stepped = f.points.some((p) => step?.points?.includes(p.key));
  const whole = stepped ? stepUrl([...o.stones, f.at]) : o.id && f.move && f.points.some(canEnter) ? `/learn/o/${o.id}?at=${f.move}` : null;
  return (
    <Shell title={`${o.title} · ${f.name}`} back={`/learn/book/${code}`} onRefresh={refresh}>
      {soon ? <div class="ln-status" aria-live="polite"><span>后面的变化敬请期待</span></div> : null}
      <div class="ln-rows">
        {points.map((p) => {
          const g = gradeOf(p, grades);
          return (
          <button key={p.key} type="button" class="card ln-row" onClick={() => open(p)}>
            <span class="ln-thumb ln-thumb-sm"><BoardThumb stones={thumb([...o.stones, f.at])} size={SMALL} mark={{ x: p.at.x - 3, y: p.at.y - 3, color: g.color }} /></span>
            <span class="grow ln-pt">
              <b>{p.rank ? `${RANK_NAME[p.rank] ?? p.rank}打${p.prime ? '′' : ''}` : '谱里的'}</b>
              <span>{toCoord(p.at)} <i class="ln-verdict" style={{ background: g.color, color: inkOn(g.color) }}>{g.name}</i></span>
            </span>
            {p.state === 'lock' ? <i class="ln-mark" aria-label="要解锁">🔒</i> : !ready(p) ? <small class="ln-tag">敬请期待</small> : null}
          </button>
          );
        })}
      </div>
      {whole ? <button type="button" class="btn btn-primary btn-block ln-whole" onClick={() => go(whole)}>整体练这个四</button> : null}
      <LockAsk at={lock} onClose={() => setLock(null)} onRefresh={refresh} />
    </Shell>
  );
}
