import { useEffect, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { canEnter, rankText, toCoord, type Point, type ShelfFour, type ShelfOpening, type ShelfPoint, type ShelfState } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { FeedbackDialog } from '../components/Settings.tsx';
import { go, up } from '../nav.ts';
import { getJson, useLearnIndex } from './api.ts';

/** 结论的颜色（对黑棋说）：绿 = 必胜，蓝 = 平衡，红 = 必败 */
export const VERDICT_TONE = { win: 'good', balance: 'plain', lose: 'bad', unknown: 'plain' } as const;
const VERDICT_NAME = { win: '必胜', balance: '平衡', lose: '必败', unknown: '未定' } as const;
const RANK_NAME = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

let cached: { file: string; shelf: ShelfOpening[] } | null = null;
/** 棋谱学习的目录 */
export function useShelf(): { shelf: ShelfOpening[] | null; error: string } {
  const { index, error } = useLearnIndex();
  const file = index?.shelf?.file;
  const [shelf, setShelf] = useState(cached?.shelf ?? null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (index && !file) return setShelf([]);
    if (!file) return;
    if (cached?.file === file) return setShelf(cached.shelf);
    getJson<ShelfOpening[]>(`/learndata/${file}`).then((s) => {
      cached = { file, shelf: s };
      setShelf(s);
    }, (e: Error) => setErr(e.message));
  }, [index, file]);
  return { shelf, error: error || err };
}

/** 小图只画中间 9×9 */
const thumb = (pts: readonly Point[]) => pts.map((p, i) => ({ x: p.x - 3, y: p.y - 3, stone: i % 2 ? ('white' as const) : ('black' as const) }));
const SMALL = { w: 9, h: 9 };

function Mark({ s }: { s: ShelfState }) {
  return s === 'lock' ? <i class="ln-mark" aria-label="要解锁">🔒</i> : null;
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
  return (
    <Shell title="棋谱学习" back="/learn">
      {error ? <p class="ln-empty">{error}</p> : !shelf ? <p class="ln-empty">加载中…</p> : !shelf.length ? <p class="ln-empty">还没有内容，敬请期待</p> : null}
      <div class="ln-grid">
        {shelf?.map((o) => (
          <Link key={o.key} class="ln-tile" href={`/learn/book/${o.key}`}>
            <span class="ln-thumb"><BoardThumb stones={thumb(o.stones)} size={SMALL} /><Mark s={o.state} /></span>
            <b>{o.title}</b>
            <small>{o.fours.length} 个四</small>
          </Link>
        ))}
      </div>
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
  return (
    <Shell title={o?.title ?? ''} back="/learn/book">
      {error ? <p class="ln-empty">{error}</p> : shelf && !o ? <p class="ln-empty">这里没有内容</p> : null}
      <div class="ln-rows">
        {o?.fours.map((f) => (
          <Link key={f.key} class="card ln-row" href={`/learn/book/${o.key}/${encodeURIComponent(f.name)}`}>
            <span class="ln-thumb ln-thumb-sm"><BoardThumb stones={thumb([...o.stones, f.at])} size={SMALL} /></span>
            <b class="grow">{f.name}</b>
            <Counts f={f} />
            <Mark s={f.state} />
          </Link>
        ))}
      </div>
    </Shell>
  );
}

/** 第三级：一个四的所有打点，按第几打分组，颜色是结论 */
export function ShelfFourPage({ code, name }: { code: string; name: string }) {
  const { shelf, error } = useShelf();
  const o = shelf?.find((x) => x.key === code);
  const f = o?.fours.find((x) => x.name === name);
  const [msg, setMsg] = useState<'lock' | 'soon' | null>(null);
  const [feedback, setFeedback] = useState(false);
  if (!o || !f) return <Shell title={name} back={`/learn/book/${code}`}>{error || (shelf ? <p class="ln-empty">这里没有内容</p> : null)}</Shell>;

  const open = (p: ShelfPoint) => {
    if (canEnter(p) && o.id) return go(`/learn/o/${o.id}?at=${p.move}`);
    setMsg(p.state === 'lock' ? 'lock' : 'soon');
  };
  const stones = [...o.stones, f.at].map((p, i) => ({ ...p, stone: i % 2 ? ('white' as const) : ('black' as const) }));
  const ranks = [...new Set(f.points.map((p) => p.rank))].sort((a, b) => a - b);
  const whole = !!o.id && !!f.move && f.points.some(canEnter);
  return (
    <Shell title={`${o.title} · ${f.name}`} back={`/learn/book/${code}`}>
      <div class="ln-stage ln-stage-flat">
        <Board
          stones={stones}
          showNumbers
          labels={f.points.map((p) => ({ ...p.at, text: p.state === 'lock' ? '🔒' : rankText(p), tone: VERDICT_TONE[p.verdict] }))}
          onPick={(q) => {
            const p = f.points.find((x) => x.at.x === q.x && x.at.y === q.y);
            if (p) open(p);
          }}
        />
      </div>
      <div class="ln-status" aria-live="polite">
        {msg === 'lock' ? (
          <>
            <span class="grow">🔒 提一条有用的意见，被采纳就能解锁</span>
            <button type="button" class="btn btn-sm" onClick={() => setFeedback(true)}>去提</button>
          </>
        ) : msg === 'soon' ? <span>后面的变化敬请期待</span> : (
          <span class="ln-legend"><i class="good">必胜</i><i class="plain">平衡</i><i class="bad">必败</i></span>
        )}
      </div>
      {ranks.map((r) => (
        <section key={r} class="ln-rank">
          <h2>{RANK_NAME[r] ?? r} 打</h2>
          <div class="ln-chips">
            {f.points.filter((p) => p.rank === r).map((p) => (
              <button key={p.key} type="button" class={`ln-chip ${VERDICT_TONE[p.verdict]}`} onClick={() => open(p)} aria-label={`${toCoord(p.at)} ${VERDICT_NAME[p.verdict]}`}>
                {toCoord(p.at)}{p.prime ? '′' : ''} <small>{p.state === 'lock' ? '🔒' : VERDICT_NAME[p.verdict]}</small>
              </button>
            ))}
          </div>
        </section>
      ))}
      {whole ? <button type="button" class="btn btn-primary btn-block ln-whole" onClick={() => go(`/learn/o/${o.id}?at=${f.move}`)}>整体练这个四</button> : null}
      {feedback ? <FeedbackDialog onClose={() => setFeedback(false)} /> : null}
    </Shell>
  );
}
