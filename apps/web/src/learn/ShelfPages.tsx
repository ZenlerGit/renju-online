import { useEffect, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { canEnter, rankOrder, toCoord, type Point, type ShelfFour, type ShelfOpening, type ShelfPoint, type ShelfState } from '@renju/core';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { Presence } from '../components/Presence.tsx';
import { FeedbackDialog } from '../components/Settings.tsx';
import { go, up } from '../nav.ts';
import { getJson, unlocked, useLearnIndex } from './api.ts';

/** 结论的颜色（对黑棋说）：绿 = 必胜，蓝 = 平衡，红 = 必败 */
export const VERDICT_TONE = { win: 'good', balance: 'plain', lose: 'bad', unknown: 'plain' } as const;
const VERDICT_NAME = { win: '必胜', balance: '平衡', lose: '必败', unknown: '未定' } as const;
const RANK_NAME = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 解锁了的人看到的目录：锁定的都当开放 */
const openUp = (shelf: ShelfOpening[]): ShelfOpening[] => {
  const st = (s: ShelfState): ShelfState => (s === 'lock' ? 'open' : s);
  return shelf.map((o) => ({ ...o, state: st(o.state), fours: o.fours.map((f) => ({ ...f, state: st(f.state), points: f.points.map((p) => ({ ...p, state: st(p.state) })) })) }));
};

let cached: { file: string; shelf: ShelfOpening[] } | null = null;
/** 棋谱学习的目录（解锁了的人锁定的当开放） */
export function useShelf(): { shelf: ShelfOpening[] | null; error: string } {
  const { index, error } = useLearnIndex();
  const file = index?.shelf?.file;
  const [shelf, setShelf] = useState(cached?.shelf ?? null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (index && !file) return setShelf([]);
    if (!file) return;
    if (cached?.file === file) return setShelf(cached.shelf);
    Promise.all([getJson<ShelfOpening[]>(`/learndata/${file}`), unlocked(index?.openings ?? [])]).then(([s, open]) => {
      const shelf = open ? openUp(s) : s;
      cached = { file, shelf };
      setShelf(shelf);
    }, (e: Error) => setErr(e.message));
  }, [index, file]);
  return { shelf, error: error || err };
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
const thumb = (pts: readonly Point[]) => pts.map((p, i) => ({ x: p.x - 3, y: p.y - 3, stone: i % 2 ? ('white' as const) : ('black' as const) }));
const SMALL = { w: 9, h: 9 };

function Mark({ s }: { s: ShelfState }) {
  return s === 'lock' ? <i class="ln-mark" aria-label="要解锁">🔒</i> : null;
}

/** 点到锁着的：说怎么解锁，去提意见 */
export function LockAsk({ show, onClose }: { show: boolean; onClose: () => void }) {
  const [feedback, setFeedback] = useState(false);
  return (
    <>
      <Presence show={show}>
        {() => (
          <div class="overlay" onClick={onClose}>
            <div class="sheet" role="dialog" aria-modal="true" aria-label="怎么解锁" onClick={(e) => e.stopPropagation()}>
              <span class="bold" style={{ fontSize: '16px' }}>🔒 给我提个真实的反馈意见</span>
              <p class="small muted" style={{ margin: '6px 0 12px' }}>审核后即可解锁，不要敷衍哦</p>
              <div class="row" style={{ gap: '8px' }}>
                <button type="button" class="btn btn-primary grow" onClick={() => { onClose(); setFeedback(true); }}>去提意见</button>
                <button type="button" class="btn grow" onClick={onClose}>再说</button>
              </div>
            </div>
          </div>
        )}
      </Presence>
      {feedback ? <FeedbackDialog onClose={() => setFeedback(false)} /> : null}
    </>
  );
}

/** 里面全锁着（下面有单独放开的就不算） */
const fourLocked = (f: ShelfFour): ShelfState => (f.state === 'lock' && f.points.every((p) => p.state === 'lock') ? 'lock' : f.state);
const openingLocked = (o: ShelfOpening): ShelfState => (o.state === 'lock' && o.fours.every((f) => fourLocked(f) === 'lock') ? 'lock' : o.state);

/** 列表里的一项：锁着的点了弹解锁说明，不进去 */
function useLock() {
  const [show, setShow] = useState(false);
  const guard = (s: ShelfState) => (e: Event) => {
    if (s !== 'lock') return;
    e.preventDefault();
    setShow(true);
  };
  return { guard, ask: <LockAsk show={show} onClose={() => setShow(false)} /> };
}

function Shell({ title, back, children }: { title: string; back: string; children: preact.ComponentChildren }) {
  return (
    <div class="page ln">
      <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up(back)}>‹</button><b class="grow">{title}</b></header>
      <div class="ln-home">{children}</div>
    </div>
  );
}

/** 第一级：开局 */
export function ShelfPage() {
  const { shelf, error } = useShelf();
  const { guard, ask } = useLock();
  const last = recent();
  const list = shelf ? [...shelf].sort((a, b) => Number(b.key === last) - Number(a.key === last)) : null;
  return (
    <Shell title="棋谱学习" back="/learn">
      {error ? <p class="ln-empty">{error}</p> : !shelf ? <p class="ln-empty">加载中…</p> : !shelf.length ? <p class="ln-empty">还没有内容，敬请期待</p> : null}
      <div class="ln-grid">
        {list?.map((o) => (
          <Link key={o.key} class="ln-tile" href={`/learn/book/${o.key}`} onClick={guard(openingLocked(o))}>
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

/** 一个四的胜、平、负各几个点 */
function Counts({ f }: { f: ShelfFour }) {
  const n = (v: keyof typeof VERDICT_TONE) => f.points.filter((p) => p.verdict === v).length;
  return (
    <span class="ln-counts">
      {(['win', 'balance', 'lose'] as const).map((v) => (n(v) ? <i key={v} class={VERDICT_TONE[v]}>{n(v)}</i> : null))}
    </span>
  );
}

/** 第二级：一个开局的所有四 */
export function ShelfOpeningPage({ code }: { code: string }) {
  const { shelf, error } = useShelf();
  const o = shelf?.find((x) => x.key === code);
  const { guard, ask } = useLock();
  useEffect(() => {
    if (o) remember(o.key);
  }, [o?.key]);
  return (
    <Shell title={o?.title ?? ''} back="/learn/book">
      {error ? <p class="ln-empty">{error}</p> : shelf && !o ? <p class="ln-empty">这里没有内容</p> : null}
      <div class="ln-rows">
        {o?.fours.map((f) => (
          <Link key={f.key} class="card ln-row" href={`/learn/book/${o.key}/${encodeURIComponent(f.name)}`} onClick={guard(fourLocked(f))}>
            <span class="ln-thumb ln-thumb-sm"><BoardThumb stones={thumb([...o.stones, f.at])} size={SMALL} /></span>
            <b class="grow">{f.name}{f.extra ? <small class="ln-tag"> 谱里的</small> : null}</b>
            <Counts f={f} />
            <Mark s={fourLocked(f)} />
          </Link>
        ))}
      </div>
      {ask}
    </Shell>
  );
}

const VERDICT_COLOR = { win: '#1f9d55', balance: '#2563eb', lose: '#d92d20', unknown: '#8a8a8a' } as const;

/** 第三级：一个四的所有打点，一行一个，按第几打排，前面小图标出打点，颜色是结论 */
export function ShelfFourPage({ code, name }: { code: string; name: string }) {
  const { shelf, error } = useShelf();
  const o = shelf?.find((x) => x.key === code);
  const f = o?.fours.find((x) => x.name === name);
  const [soon, setSoon] = useState(false);
  const [lock, setLock] = useState(false);
  if (!o || !f) return <Shell title={name} back={`/learn/book/${code}`}>{error || (shelf ? <p class="ln-empty">这里没有内容</p> : null)}</Shell>;

  const open = (p: ShelfPoint) => {
    if (p.state === 'lock') return setLock(true);
    if (canEnter(p) && o.id) return go(`/learn/o/${o.id}?at=${p.move}`);
    setSoon(true);
  };
  const points = [...f.points].sort((a, b) => rankOrder(a) - rankOrder(b) || Number(a.prime) - Number(b.prime));
  const whole = !!o.id && !!f.move && f.points.some(canEnter);
  return (
    <Shell title={`${o.title} · ${f.name}`} back={`/learn/book/${code}`}>
      {soon ? <div class="ln-status" aria-live="polite"><span>后面的变化敬请期待</span></div> : null}
      <div class="ln-rows">
        {points.map((p) => (
          <button key={p.key} type="button" class="card ln-row" onClick={() => open(p)}>
            <span class="ln-thumb ln-thumb-sm"><BoardThumb stones={thumb([...o.stones, f.at])} size={SMALL} mark={{ x: p.at.x - 3, y: p.at.y - 3, color: VERDICT_COLOR[p.verdict] }} /></span>
            <span class="grow ln-pt">
              <b>{p.rank ? `${RANK_NAME[p.rank] ?? p.rank}打${p.prime ? '′' : ''}` : '谱里的'}</b>
              <span>{toCoord(p.at)} <i class={`ln-verdict ${VERDICT_TONE[p.verdict]}`}>{VERDICT_NAME[p.verdict]}</i></span>
            </span>
            {p.state === 'lock' ? <i class="ln-mark" aria-label="要解锁">🔒</i> : !canEnter(p) || !o.id ? <small class="ln-tag">敬请期待</small> : null}
          </button>
        ))}
      </div>
      {whole ? <button type="button" class="btn btn-primary btn-block ln-whole" onClick={() => go(`/learn/o/${o.id}?at=${f.move}`)}>整体练这个四</button> : null}
      <LockAsk show={lock} onClose={() => setLock(false)} />
    </Shell>
  );
}
