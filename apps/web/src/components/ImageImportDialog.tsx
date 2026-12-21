import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Point, Stone } from '@renju/core';
import type { StoneRead } from '../recognize/index.ts';

interface Cell {
  x: number;
  y: number;
  stone: Stone;
  n: number | null;
}

type Reading = null | { stage: 1 | 2; since: number };

/** 估计每遍读号要花的秒数，进度条只是按它推进的参考，读完才到头 */
const SECONDS_PER_PASS = 25;

/** 等浏览器把“识别中”画出来再开始会卡住主线程的识别 */
const afterPaint = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

function fakeOrder(cells: Cell[]): Point[] | null {
  const b = cells.filter((s) => s.stone === 'black');
  const w = cells.filter((s) => s.stone === 'white');
  if (!(b.length === w.length || b.length === w.length + 1)) return null;
  const out: Point[] = [];
  b.forEach((s, i) => {
    out.push({ x: s.x, y: s.y });
    const o = w[i];
    if (o) out.push({ x: o.x, y: o.y });
  });
  return out;
}

export function ImageImportDialog({
  file,
  onRetry,
  onClose,
  onImport,
}: {
  file: File;
  onRetry: () => void;
  onClose: () => void;
  onImport: (moves: Point[], title: string, fakeOrder?: boolean) => void;
}) {
  const [url, setUrl] = useState('');
  const [first, setFirst] = useState<StoneRead | null>(null);
  const [cells, setCells] = useState<Cell[]>([]);
  const [err, setErr] = useState('');
  const [reading, setReading] = useState<Reading>(null);
  const [tick, setTick] = useState(0);
  const [numbered, setNumbered] = useState(false);
  const [sel, setSel] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [peek, setPeek] = useState(false);
  const [baseW, setBaseW] = useState(300);
  const alive = useRef(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ z0: number; d0: number; fx: number; fy: number; moved: boolean } | null>(null);

  const applyZoom = (z: number, cx?: number, cy?: number, fx?: number, fy?: number) => {
    const sc = scrollRef.current;
    const wr = wrapRef.current;
    if (!sc || !wr) return;
    const nz = Math.min(4, Math.max(1, z));
    const r = sc.getBoundingClientRect();
    const px = cx ?? r.left + r.width / 2;
    const py = cy ?? r.top + r.height / 2;
    const ax = fx ?? (sc.scrollLeft + px - r.left) / wr.offsetWidth;
    const ay = fy ?? (sc.scrollTop + py - r.top) / wr.offsetHeight;
    wr.style.width = `${nz * 100}%`;
    sc.scrollLeft = ax * wr.offsetWidth - (px - r.left);
    sc.scrollTop = ay * wr.offsetHeight - (py - r.top);
    setZoom(nz);
  };
  const dist = () => {
    const [a, b] = [...pts.current.values()];
    return Math.hypot(a!.x - b!.x, a!.y - b!.y);
  };
  const onDown = (e: PointerEvent) => {
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2) {
      const sc = scrollRef.current!;
      const wr = wrapRef.current!;
      const r = sc.getBoundingClientRect();
      const [a, b] = [...pts.current.values()];
      const mx = (a!.x + b!.x) / 2;
      const my = (a!.y + b!.y) / 2;
      gesture.current = { z0: zoom, d0: dist(), fx: (sc.scrollLeft + mx - r.left) / wr.offsetWidth, fy: (sc.scrollTop + my - r.top) / wr.offsetHeight, moved: true };
    } else gesture.current = { z0: zoom, d0: 0, fx: 0, fy: 0, moved: false };
  };
  const onMove = (e: PointerEvent) => {
    const prev = pts.current.get(e.pointerId);
    if (!prev) return;
    const g = gesture.current;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 2 && g && g.d0 > 0) {
      const [a, b] = [...pts.current.values()];
      applyZoom(g.z0 * (dist() / g.d0), (a!.x + b!.x) / 2, (a!.y + b!.y) / 2, g.fx, g.fy);
    } else if (pts.current.size === 1 && g) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (!g.moved && Math.hypot(dx, dy) < 4) return;
      g.moved = true;
      scrollRef.current!.scrollLeft -= dx;
      scrollRef.current!.scrollTop -= dy;
    }
  };
  const onUp = (e: PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size === 0) window.setTimeout(() => (gesture.current = null), 0);
  };
  const dragged = () => !!gesture.current?.moved;

  useEffect(() => {
    alive.current = true;
    const u = URL.createObjectURL(file);
    setUrl(u);
    setFirst(null);
    setCells([]);
    setErr('');
    setNumbered(false);
    setSel(null);
    const t = window.setTimeout(async () => {
      try {
        await afterPaint();
        const m = await import('../recognize/index.ts');
        const r = await m.readStones(file);
        if (!alive.current) return;
        if (r.stones.length < 2) setErr('没在图里找到棋子。请用包含整个棋盘的截图或照片，尽量拍正、拍清楚。');
        else if (!r.geom) setErr('没找到棋盘网格，没法对照。请换一张拍得更正、整个棋盘都在里面的图。');
        else {
          setFirst(r);
          setCells(r.stones.map((s) => ({ ...s, n: null })));
        }
      } catch (e) {
        if (alive.current) setErr(e instanceof Error && e.message ? `识别失败：${e.message}` : '识别失败，换一张图试试');
      }
    }, 60);
    return () => {
      alive.current = false;
      window.clearTimeout(t);
      URL.revokeObjectURL(u);
    };
  }, [file]);

  useEffect(() => {
    if (first && scrollRef.current) setBaseW(scrollRef.current.clientWidth || 300);
  }, [first]);

  useEffect(() => {
    if (!reading) return;
    const id = window.setInterval(() => setTick((v) => v + 1), 300);
    return () => window.clearInterval(id);
  }, [reading]);

  const readNumbers = () => {
    if (!first) return;
    setSel(null);
    setReading({ stage: 1, since: Date.now() });
    window.setTimeout(async () => {
      try {
        await afterPaint();
        const m = await import('../recognize/index.ts');
        const got = await m.readNumbers(file, first, (stage) => alive.current && setReading({ stage, since: Date.now() }));
        if (!alive.current) return;
        setCells((cur) =>
          cur.map((c) => {
            const g = got.find((e) => e.x === c.x && e.y === c.y);
            return { ...c, n: g ? g.n : null };
          }),
        );
        setNumbered(true);
      } catch (e) {
        if (alive.current) setErr(e instanceof Error && e.message ? `读手数失败：${e.message}` : '读手数失败');
      } finally {
        if (alive.current) setReading(null);
      }
    }, 60);
  };

  const total = cells.length;
  const count = useMemo(() => {
    const m = new Map<number, number>();
    for (const c of cells) if (c.n != null) m.set(c.n, (m.get(c.n) ?? 0) + 1);
    return m;
  }, [cells]);
  const missing = useMemo(() => {
    const out: number[] = [];
    for (let i = 1; i <= total; i++) if (!count.has(i)) out.push(i);
    return out;
  }, [count, total]);
  const bad = (c: Cell) =>
    numbered && (c.n == null || c.n > total || (count.get(c.n) ?? 0) > 1 || (c.n % 2 === 1) !== (c.stone === 'black'));
  const badCount = numbered ? cells.filter(bad).length : 0;
  const canOrder = numbered && badCount === 0 && missing.length === 0 && total > 0;
  const fake = !canOrder ? fakeOrder(cells) : null;

  const edit = (i: number, patch: Partial<Cell>) => setCells((cur) => cur.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const remove = (i: number) => {
    setCells((cur) => cur.filter((_, k) => k !== i));
    setSel(null);
  };

  const g = first?.geom;
  /** 只显示棋盘那一块：网格外各留半格多一点（单位：识别用画布的像素） */
  const box = g
    ? (() => {
        const { originX, originY, spacingX: sx, spacingY: sy } = g.grid;
        const x0 = Math.max(0, originX - sx * 0.6);
        const y0 = Math.max(0, originY - sy * 0.6);
        const x1 = Math.min(g.canvas.width, originX + 14 * sx + sx * 0.6);
        const y1 = Math.min(g.canvas.height, originY + 14 * sy + sy * 0.6);
        return { x0, y0, w: x1 - x0, h: y1 - y0 };
      })()
    : null;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const selCell = sel != null ? cells[sel] : null;
  const choices = selCell ? [...new Set([...missing, ...(selCell.n != null ? [selCell.n] : [])])].sort((a, b) => a - b) : [];

  const bar = (() => {
    if (!reading) return 0;
    const done = (reading.stage - 1) / 2;
    const el = (Date.now() - reading.since) / 1000;
    return Math.min(0.97, done + (1 - Math.exp(-el / SECONDS_PER_PASS)) / 2);
  })();
  void tick;

  return (
    <div class="overlay" onClick={onClose}>
      <div
        class="dialog ir-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="图片识谱"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="row">
          <span class="bold grow">图片识谱</span>
          <button class="btn btn-sm" aria-label="关闭" onClick={onClose}>✕</button>
        </div>

        {!first && !err ? (
          <div class="stack" style={{ gap: '8px', alignItems: 'center', padding: '12px 0' }} aria-live="polite">
            {url ? <img src={url} alt="" style={{ maxWidth: '100%', maxHeight: '220px', borderRadius: '8px', opacity: 0.6 }} /> : null}
            <span class="bold">正在认棋子…</span>
            <span class="tiny muted">一般要几秒，期间页面可能会卡一下</span>
          </div>
        ) : null}

        {err ? (
          <>
            <span class="small" style={{ color: '#b42318' }}>{err}</span>
            <div class="row" style={{ gap: '6px' }}>
              <span class="grow" />
              <button class="btn btn-sm btn-primary" onClick={onRetry}>换一张图</button>
            </div>
          </>
        ) : null}

        {first && g && box ? (
          <>
            <div class="row tiny muted" style={{ gap: '6px' }}>
              <span class="grow">
                {numbered
                  ? '子上的小数字是读到的手数，红圈是没读到或有问题的。点子可以改。'
                  : '半透明圈是认出的子，和原图对一下；双指缩放、单指拖动，点子可以改颜色或删掉。'}
              </span>
              {[1, 2, 3].map((z) => (
                <button key={z} class={`btn btn-sm${zoom === z ? ' btn-primary' : ''}`} style={{ minHeight: '28px', padding: '0 8px' }} onClick={() => applyZoom(z)}>
                  {z}×
                </button>
              ))}
              <button class="btn btn-sm" style={{ minHeight: '28px', padding: '0 8px' }} onPointerDown={() => setPeek(true)} onPointerUp={() => setPeek(false)} onPointerLeave={() => setPeek(false)} onPointerCancel={() => setPeek(false)}>按住看原图</button>
            </div>
            <div class="ir-scroll" ref={scrollRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
              <div class={`ir-wrap${peek ? ' peek' : ''}`} ref={wrapRef} style={{ width: `${zoom * 100}%`, aspectRatio: `${box.w} / ${box.h}` }}>
                <img
                  src={url}
                  alt="原图"
                  draggable={false}
                  style={{ position: 'absolute', maxWidth: 'none', width: `${(g.canvas.width / box.w) * 100}%`, left: `${(-box.x0 / box.w) * 100}%`, top: `${(-box.y0 / box.h) * 100}%` }}
                />
                {cells.map((c, i) => (
                  <button
                    key={`${c.x},${c.y}`}
                    class={`ir-stone ${c.stone}${bad(c) ? ' bad' : ''}${sel === i ? ' sel' : ''}`}
                    style={{
                      left: pct(g.grid.originX + c.x * g.grid.spacingX - box.x0, box.w),
                      top: pct(g.grid.originY + c.y * g.grid.spacingY - box.y0, box.h),
                      width: pct(g.grid.spacingX * 0.92, box.w),
                      aspectRatio: '1',
                      fontSize: `${Math.round((g.grid.spacingX / box.w) * baseW * zoom * 0.62)}px`,
                    }}
                    aria-label={`第 ${c.x + 1} 列第 ${c.y + 1} 行${c.stone === 'black' ? '黑' : '白'}子`}
                    onClick={() => !dragged() && setSel(sel === i ? null : i)}
                  >
                    {c.n != null ? <span class="ir-n">{c.n}</span> : null}
                  </button>
                ))}
              </div>
            </div>

            {reading ? (
              <div class="stack" style={{ gap: '6px' }} aria-live="polite">
                <div class="row small">
                  <span class="bold grow">{reading.stage === 1 ? '正在读手数…' : '读不全的，正在补读缺的号…'}</span>
                  <span class="muted">第 {reading.stage} / 2 遍</span>
                </div>
                <div class="ir-bar"><i style={{ width: `${Math.round(bar * 100)}%` }} /></div>
                <span class="tiny muted">这一步要慢一点才准，手机上可能要半分钟到一分多钟，期间页面可能卡顿，请别关闭。</span>
              </div>
            ) : null}

            {!reading && selCell ? (
              <div class="ir-picker">
                <div class="row small" style={{ gap: '6px' }}>
                  <span class="bold">这颗子</span>
                  <button class={`btn btn-sm${selCell.stone === 'black' ? ' btn-primary' : ''}`} onClick={() => edit(sel!, { stone: 'black' })}>黑</button>
                  <button class={`btn btn-sm${selCell.stone === 'white' ? ' btn-primary' : ''}`} onClick={() => edit(sel!, { stone: 'white' })}>白</button>
                  <span class="grow" />
                  <button class="btn btn-sm" onClick={() => remove(sel!)}>删除这颗子</button>
                </div>
                {numbered ? (
                  <>
                    <span class="tiny muted">
                      选它的手数{selCell.n != null ? `（现在是 ${selCell.n}）` : ''}：奇数手是黑、偶数手是白。
                    </span>
                    <div class="ir-nums">
                      {choices.map((n) => (
                        <button
                          key={n}
                          class={`btn btn-sm${selCell.n === n ? ' btn-primary' : ''}`}
                          onClick={() => {
                            edit(sel!, { n });
                            setSel(null);
                          }}
                        >
                          {n}
                        </button>
                      ))}
                      {selCell.n != null ? (
                        <button class="btn btn-sm" onClick={() => edit(sel!, { n: null })}>清除号</button>
                      ) : null}
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}

            {numbered && !reading ? (
              <span class="small" style={{ color: canOrder ? undefined : '#b42318' }}>
                {canOrder
                  ? `手数 1–${total} 都对上了，可以按手序导入。`
                  : missing.length
                    ? `还缺 ${missing.length} 个号：${missing.slice(0, 20).join('、')}${missing.length > 20 ? '…' : ''}。点红圈的子，从缺的号里选。`
                    : '有号重复，或单双数和子的黑白对不上（红圈），点红圈的子改一改。'}
              </span>
            ) : null}
            {!numbered && !reading ? (
              <span class="tiny muted">
                认出 {total} 颗子（黑 {cells.filter((c) => c.stone === 'black').length}、白 {cells.filter((c) => c.stone === 'white').length}）
                {first.gridFallback ? '；没找到清楚的网格，位置可能整体错开，请对照原图。' : '。'}
              </span>
            ) : null}
            {!numbered && !reading && !fake ? (
              <span class="small" style={{ color: '#b42318' }}>黑白子数对不上（黑应等于白或多一颗），点子改颜色或删掉认错的。</span>
            ) : null}

            {!reading ? (
              <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
                <button class="btn btn-sm" onClick={onRetry}>换一张图</button>
                <span class="grow" />
                {!numbered ? (
                  <button class="btn btn-sm" onClick={readNumbers}>继续识别手数</button>
                ) : (
                  <button class="btn btn-sm" onClick={readNumbers}>重新读手数</button>
                )}
                {canOrder ? (
                  <button
                    class="btn btn-sm btn-primary"
                    onClick={() =>
                      onImport(
                        [...cells].sort((a, b) => a.n! - b.n!).map((c) => ({ x: c.x, y: c.y })),
                        `图片识谱 · ${total} 手`,
                      )
                    }
                  >
                    按手序导入
                  </button>
                ) : fake ? (
                  <button class="btn btn-sm btn-primary" onClick={() => onImport(fake, `图片识谱 · 局面 ${fake.length} 子`, true)}>
                    按局面导入
                  </button>
                ) : null}
              </div>
            ) : null}
            {!reading && numbered && !canOrder && fake ? (
              <span class="tiny muted">按局面导入：没有真手序，会按“黑白轮流”随便排一个顺序，局面是对的，手数不是真的。</span>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
