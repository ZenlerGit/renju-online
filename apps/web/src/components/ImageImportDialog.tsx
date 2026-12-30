import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { PLAYER_REASONS, RECOGNIZE_REASONS, type Point, type PuzzlePosition, type RecognizeReason, type RecognizeStone, type Stone } from '@renju/core';
import type { StoneRead } from '../recognize/index.ts';
import { debugNote } from '../engine/debug.ts';
import { onAppDrop } from '../appDrop.ts';
import { reportRecognize } from '../recognize/report.ts';
import { useTip } from '../custom/Tip.tsx';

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

/** 拖进来或粘贴的东西里的第一张图；有的手机不写文件类型，也当图片试着认 */
const imageIn = (d: DataTransfer | null): File | undefined => [...(d?.files ?? [])].find((f) => !f.type || f.type.startsWith('image/'));

/** 图片识谱：先选图（点加号、拖进来、电脑上 Ctrl+V 粘贴），再认棋子；认完也能直接拖或粘贴下一张 */
export function ImageImportDialog({
  onClose,
  onImport,
  onPosition,
}: {
  onClose: () => void;
  onImport?: (moves: Point[], title: string, fakeOrder?: boolean, size?: number) => void;
  /** 只要黑白子、不要手序（出题用）：给了就只显示一个「导入」 */
  onPosition?: (pos: PuzzlePosition) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const [tip, setTip] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [first, setFirst] = useState<StoneRead | null>(null);
  const [cells, setCells] = useState<Cell[]>([]);
  const [err, setErr] = useState('');
  /** 认出来的路数（默认 15） */
  const [size, setSize] = useState(15);
  /** 15 路认不上：这里是建议的路数，玩家选好再认 */
  const [pick, setPick] = useState<number | null>(null);
  const [sizePick, setSizePick] = useState(15);
  /** 玩家选的路数，只对这张图有效 */
  const [chosen, setChosen] = useState<{ file: File; n: number } | null>(null);
  const [reading, setReading] = useState<Reading>(null);
  const [tick, setTick] = useState(0);
  const [numbered, setNumbered] = useState(false);
  const [sel, setSel] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [peek, setPeek] = useState(false);
  const [show, setShow] = useState({ black: true, white: true });
  const [baseW, setBaseW] = useState(300);
  /** 读出来的手数（玩家改之前的），上报时和改后的比 */
  const [readNums, setReadNums] = useState<{ x: number; y: number; n: number }[] | null>(null);
  /** 「识别不准」：closed 没点，open 在挑原因，sent 这张图报过了 */
  const [report, setReport] = useState<'closed' | 'open' | 'sending' | 'sent'>('closed');
  const [tipView, showTip] = useTip();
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
    const take = (f: File | undefined) => {
      setTip(f ? '' : '没拿到图片，点加号选一张');
      if (f) setFile(f);
    };
    const note = (how: string, d: DataTransfer | null) => debugNote('input', `${how}：类型 ${[...(d?.types ?? [])].join('、') || '无'}；文件 ${[...(d?.files ?? [])].map((f) => `${f.type || '没写类型'} ${f.size} 字节`).join('、') || '无'}`);
    // 弹框开着时整页都能放：放偏了浏览器也不会跳去打开那张图
    const drag = (e: DragEvent) => {
      e.preventDefault();
      setOver(e.type === 'dragover');
    };
    const drop = (e: DragEvent) => {
      drag(e);
      note('拖进来', e.dataTransfer);
      take(imageIn(e.dataTransfer));
    };
    const paste = (e: ClipboardEvent) => {
      note('粘贴', e.clipboardData);
      take(imageIn(e.clipboardData));
    };
    window.addEventListener('dragover', drag);
    window.addEventListener('dragleave', drag);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    const offApp = onAppDrop(take);
    return () => {
      window.removeEventListener('dragover', drag);
      window.removeEventListener('dragleave', drag);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
      offApp();
    };
  }, []);

  useEffect(() => {
    if (!file) return;
    alive.current = true;
    const u = URL.createObjectURL(file);
    setUrl(u);
    setFirst(null);
    setCells([]);
    setErr('');
    setNumbered(false);
    setSel(null);
    setReadNums(null);
    setReport('closed');
    setPick(null);
    const t = window.setTimeout(async () => {
      try {
        await afterPaint();
        const m = await import('../recognize/index.ts');
        const r = await m.readStones(file, chosen && chosen.file === file ? chosen.n : undefined);
        if (!alive.current) return;
        if (r.suspect) {
          setPick(r.size);
          setSizePick(r.size);
          return;
        }
        if (r.stones.length < 2) setErr('没在图里找到棋子。请用包含整个棋盘的截图或照片，尽量拍正、拍清楚。');
        else if (!r.geom) setErr('没找到棋盘网格，没法对照。请换一张拍得更正、整个棋盘都在里面的图。');
        else {
          setSize(r.size);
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
  }, [file, chosen]);

  useEffect(() => {
    if (first && scrollRef.current) setBaseW(scrollRef.current.clientWidth || 300);
  }, [first]);

  useEffect(() => {
    if (!reading) return;
    const id = window.setInterval(() => setTick((v) => v + 1), 300);
    return () => window.clearInterval(id);
  }, [reading]);

  const readNumbers = () => {
    if (!first || !file) return;
    setSel(null);
    setReading({ stage: 1, since: Date.now() });
    window.setTimeout(async () => {
      try {
        await afterPaint();
        const m = await import('../recognize/index.ts');
        const got = await m.readNumbers(file, first, (stage) => alive.current && setReading({ stage, since: Date.now() }));
        if (!alive.current) return;
        setReadNums(got);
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

  /** 点了原因就发：原图、识别结果，玩家改过的话连改后的盘面；不再问 */
  const sendReport = async (reason: RecognizeReason) => {
    if (!file) return;
    setReport('sending');
    const read = first?.geom
      ? {
          stones: first.stones.map((s) => ({ ...s, n: readNums?.find((g) => g.x === s.x && g.y === s.y)?.n ?? null })),
          grid: first.geom.grid,
          canvas: first.geom.canvas,
          gridFallback: first.gridFallback,
          confidence: first.confidence,
          numbered,
        }
      : null;
    const now: RecognizeStone[] = cells.map((c) => ({ x: c.x, y: c.y, stone: c.stone, n: c.n }));
    const key = (l: RecognizeStone[]) => l.map((s) => `${s.x},${s.y},${s.stone},${s.n ?? ''}`).sort().join(';');
    const edited = read && key(now) !== key(read.stones) ? now : null;
    const ok = await reportRecognize(file, reason, read, edited);
    if (!alive.current) return;
    setReport(ok ? 'sent' : 'open');
    showTip(ok ? { title: '已上报', text: '谢谢，我们会用它改进识谱' } : { title: '没发出去', text: '网络不好或今天报得太多了，过会儿再试' });
  };
  const reportUi = (
    <div class="ir-report">
      {report === 'sent' ? (
        <span class="tiny muted">✓ 已上报</span>
      ) : report === 'closed' ? (
        <button type="button" class="ir-report-btn" onClick={() => setReport('open')}>识别不准</button>
      ) : (
        <>
          <div class="ir-reasons" role="group" aria-label="哪里不准">
            {PLAYER_REASONS.map((k) => (
              <button key={k} type="button" class="btn btn-sm" disabled={report === 'sending'} onClick={() => void sendReport(k)}>{RECOGNIZE_REASONS[k]}</button>
            ))}
          </div>
          <span class="tiny muted">图片会发给我们改进识谱</span>
        </>
      )}
    </div>
  );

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
        class={`dialog ir-dialog${over ? ' over' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="图片识谱"
        onClick={(e) => {
          e.stopPropagation();
          if (!(e.target as HTMLElement).closest('.ir-stone, .ir-picker')) setSel(null);
        }}
      >
        <div class="row">
          <span class="bold grow">图片识谱</span>
          <button class="btn btn-sm" aria-label="关闭" onClick={onClose}>✕</button>
        </div>

        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (f) setFile(f);
          }}
        />
        {!file ? (
          <button type="button" class="ir-drop" aria-label="选图片" onClick={() => input.current?.click()}>
            <span class="ir-plus" aria-hidden="true">＋</span>
            <span class="small ir-touch">点一下选图，或把图片拖进来</span>
            <span class="small ir-mouse">点一下选图，或拖进来，或 Ctrl+V</span>
          </button>
        ) : null}
        {tip ? <span class="small" role="status" style={{ color: '#b42318' }}>{tip}</span> : null}

        {file && pick !== null && !first && !err ? (
          <div class="stack" style={{ gap: '8px', alignItems: 'center', padding: '12px 0' }}>
            <span class="bold">这张图不像 15 路棋盘</span>
            <span class="tiny muted">选对路数再认，选错了手数会对不上</span>
            <div class="row" style={{ gap: '6px', alignItems: 'center' }}>
              <select class="input" aria-label="棋盘路数" value={sizePick} onChange={(e) => setSizePick(Number(e.currentTarget.value))}>
                {Array.from({ length: 21 }, (_, i) => i + 5).map((n) => (
                  <option key={n} value={n}>{n} 路</option>
                ))}
              </select>
              <button class="btn btn-primary" onClick={() => file && setChosen({ file, n: sizePick })}>按 {sizePick} 路认</button>
            </div>
          </div>
        ) : null}
        {file && !first && !err && pick === null ? (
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
              {report === 'sent' ? <span class="tiny muted">✓ 已上报</span> : (
                <button class="btn btn-sm" disabled={report === 'sending'} onClick={() => void sendReport('fail')}>上报这张图</button>
              )}
              <button class="btn btn-sm btn-primary" onClick={() => input.current?.click()}>换一张图</button>
            </div>
            {report === 'sent' ? null : <span class="tiny muted">上报会把图片发给我们改进识谱</span>}
          </>
        ) : null}

        {first && g && box ? (
          <>
            <div class="row" style={{ gap: '6px', alignItems: 'center' }}>
              <span class="grow ir-hint">{numbered ? '点红圈补号' : '点击棋子可删除或改色'}</span>
              <span class="ir-eye-label">显示<br />原图</span>
              <button class={`btn btn-sm ir-eye${peek ? ' btn-primary' : ''}`} aria-label="原图" onClick={() => setPeek((v) => !v)}>
                👁
              </button>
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
                    class={`ir-stone ${c.stone}${bad(c) ? ' bad' : ''}${sel === i ? ' sel' : ''}${show[c.stone] ? '' : ' dim'}`}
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
                    <span class="bold small">手数</span>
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

            {!reading ? (
              <div class="ir-status">
                <span class="ir-only">只看：</span>
                <button class={`ir-count${show.black ? ' on' : ''}${!numbered ? (fake || onPosition ? ' good' : ' warn') : ''}`} aria-pressed={show.black} onClick={() => setShow({ ...show, black: !show.black })}>
                  {show.black ? '☑' : '☐'} 黑 {cells.filter((c) => c.stone === 'black').length}
                </button>
                <button class={`ir-count${show.white ? ' on' : ''}${!numbered ? (fake || onPosition ? ' good' : ' warn') : ''}`} aria-pressed={show.white} onClick={() => setShow({ ...show, white: !show.white })}>
                  {show.white ? '☑' : '☐'} 白 {cells.filter((c) => c.stone === 'white').length}
                </button>
                {numbered ? (
                  canOrder ? (
                    <b class="ok">✓</b>
                  ) : (
                    <b class="warn">{missing.length ? `缺 ${missing.length}` : '⚠'}</b>
                  )
                ) : null}
                {first.gridFallback ? <b class="warn">▦?</b> : null}
              </div>
            ) : null}

            {onPosition ? (
              <button
                class="btn btn-primary ir-main"
                disabled={!cells.length || size !== 15}
                title={size !== 15 ? '出题只支持 15 路' : undefined}
                onClick={() => {
                  const of = (stone: Stone) => cells.filter((c) => c.stone === stone).map((c) => ({ x: c.x, y: c.y }));
                  onPosition({ black: of('black'), white: of('white') });
                }}
              >
                导入
              </button>
            ) : !reading ? (
              <div class="row" style={{ gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                {canOrder ? (
                  <button
                    class="btn btn-primary ir-main"
                    onClick={() =>
                      onImport?.(
                        [...cells].sort((a, b) => a.n! - b.n!).map((c) => ({ x: c.x, y: c.y })),
                        `图片识谱 · ${total} 手`,
                        undefined,
                        size,
                      )
                    }
                  >
                    按手序导入
                  </button>
                ) : (
                  <>
                    <button class={`btn${numbered ? ' btn-sm' : ' btn-primary ir-main'}`} onClick={readNumbers}>
                      {numbered ? '重新读手数' : '继续识别手数'}
                    </button>
                    <span class="grow" />
                    <button
                      class={`btn ir-imp ${fake ? 'ok' : 'bad'}`}
                      disabled={!fake}
                      onClick={() => fake && onImport?.(fake, `图片识谱 · 局面 ${fake.length} 子`, true, size)}
                    >
                      {fake ? (
                        <>
                          <b>无序号</b>导入
                        </>
                      ) : (
                        <>
                          黑白数量不一致
                          <br />
                          请修改后导入
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            ) : null}
            {!reading ? reportUi : null}
          </>
        ) : null}
        {tipView}
      </div>
    </div>
  );
}
