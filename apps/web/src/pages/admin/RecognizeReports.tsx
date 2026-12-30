import { useEffect, useState } from 'preact/hooks';
import { RECOGNIZE_REASONS, RECOGNIZE_STATUS, type RecognizeGrid, type RecognizeLabel, type RecognizeReportRow, type RecognizeStatus, type RecognizeStone } from '@renju/core';
import { call, fmtTime } from './kit.tsx';

/**
 * 后台「玩家反馈」页的「识谱上报」栏：玩家点「识别不准」传上来的图。原图上叠识别结果（或玩家改的、后台标的），
 * 标采用 / 误报 / 丢弃；认歪了就点两个角重新对网格，点格子摆正确盘面，按顺序点给子标手数。采用的一键导出成训练集。
 */

type Layer = 'read' | 'edited' | 'label' | 'none';
const LAYER_NAME: Record<Layer, string> = { read: '识别结果', edited: '玩家改的', label: '正确答案', none: '只看原图' };
const STATUS_LIST = Object.keys(RECOGNIZE_STATUS) as RecognizeStatus[];

export function RecognizeReports() {
  const [status, setStatus] = useState<RecognizeStatus | ''>('new');
  const [reason, setReason] = useState('');
  const [rows, setRows] = useState<RecognizeReportRow[] | null>(null);
  const [counts, setCounts] = useState<Record<RecognizeStatus, number> | null>(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const q = new URLSearchParams();
    if (status) q.set('status', status);
    if (reason) q.set('reason', reason);
    void call<{ reports: RecognizeReportRow[]; counts: Record<RecognizeStatus, number> }>('GET', `/api/manage/recognize?${q}`).then((r) => {
      if (!r.ok) return setErr(r.data?.error ?? '读取失败');
      setRows(r.data.reports);
      setCounts(r.data.counts);
    });
  }, [status, reason, tick]);

  const mark = async (id: number, s: RecognizeStatus) => {
    const r = await call('POST', '/api/manage/recognize/mark', { id, status: s });
    if (!r.ok) return setErr(r.data?.error ?? '操作失败');
    setTick((t) => t + 1);
  };

  if (err) return <p class="adm-hint">{err}</p>;
  if (!rows || !counts) return <p class="adm-hint">正在读取…</p>;
  return (
    <div class="adm-stack">
      <div class="adm-row-between" style={{ marginBottom: 0 }}>
        <div class="adm-seg" role="tablist">
          {(['', ...STATUS_LIST] as const).map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} class={status === s ? 'on' : ''} onClick={() => setStatus(s)}>
              {s ? `${RECOGNIZE_STATUS[s]} ${counts[s]}` : '全部'}
            </button>
          ))}
        </div>
        <select class="adm-input" style={{ width: 'auto' }} value={reason} aria-label="按原因筛" onChange={(e) => setReason(e.currentTarget.value)}>
          <option value="">全部原因</option>
          {Object.entries(RECOGNIZE_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <a class="adm-btn adm-btn-primary" href="/api/manage/recognize/export" download>导出采用的（{counts.adopted}）</a>
      </div>
      <p class="adm-hint">
        「误报」是其实认对了、玩家点错的。导出的 zip 里 images/ 是原图，labels.jsonl 一行一张：网格、每颗子的位置颜色手数；
        答案用这里标的，没标就用玩家改过的，两样都没有的不导出。
      </p>
      {!rows.length ? <p class="adm-hint">这里没有上报。</p> : rows.map((r) => <ReportCard key={r.id} r={r} onMark={(s) => void mark(r.id, s)} onSaved={() => setTick((t) => t + 1)} onError={setErr} />)}
    </div>
  );
}

function ReportCard({ r, onMark, onSaved, onError }: { r: RecognizeReportRow; onMark: (s: RecognizeStatus) => void; onSaved: () => void; onError: (t: string) => void }) {
  const [layer, setLayer] = useState<Layer>(r.label ? 'label' : r.edited ? 'edited' : 'read');
  const [nat, setNat] = useState<{ width: number; height: number } | null>(null);
  /** 正在标答案：网格、盘面、点格子做什么 */
  const [draft, setDraft] = useState<RecognizeLabel | null>(null);
  const [tool, setTool] = useState<'stone' | 'order' | 'corner'>('stone');
  const [corner, setCorner] = useState<{ x: number; y: number } | null>(null);

  const canvas = draft?.canvas ?? r.label?.canvas ?? r.read?.canvas ?? nat;
  const grid = draft ? draft.grid : layer === 'label' ? (r.label?.grid ?? r.read?.grid ?? null) : (r.read?.grid ?? null);
  const shown: RecognizeStone[] = draft ? draft.stones : layer === 'read' ? (r.read?.stones ?? []) : layer === 'edited' ? (r.edited ?? []) : layer === 'label' ? (r.label?.stones ?? []) : [];

  const startLabel = () => {
    setDraft({ grid: r.label?.grid ?? r.read?.grid ?? null, canvas: r.label?.canvas ?? r.read?.canvas ?? nat, stones: structuredClone(r.label?.stones ?? r.edited ?? r.read?.stones ?? []) });
    setTool(r.read?.grid ? 'stone' : 'corner');
    setCorner(null);
  };
  const save = async (label: RecognizeLabel | null) => {
    const res = await call('POST', '/api/manage/recognize/label', { id: r.id, label });
    if (!res.ok) return onError(res.data?.error ?? '保存失败');
    setDraft(null);
    setLayer(label ? 'label' : 'read');
    onSaved();
  };

  /** 点在图上：换算成画布像素，再按工具处理 */
  const onPick = (e: MouseEvent) => {
    if (!draft || !canvas) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * canvas.width;
    const py = ((e.clientY - box.top) / box.height) * canvas.height;
    if (tool === 'corner') {
      if (!corner) return setCorner({ x: px, y: py });
      // 两个角：左上和右下交叉点，中间 14 格
      const g: RecognizeGrid = { originX: Math.min(corner.x, px), originY: Math.min(corner.y, py), spacingX: Math.abs(px - corner.x) / 14, spacingY: Math.abs(py - corner.y) / 14 };
      setDraft({ ...draft, grid: g });
      setCorner(null);
      setTool('stone');
      return;
    }
    const g = draft.grid;
    if (!g) return;
    const x = Math.round((px - g.originX) / g.spacingX);
    const y = Math.round((py - g.originY) / g.spacingY);
    if (x < 0 || y < 0 || x > 14 || y > 14) return;
    const at = draft.stones.findIndex((s) => s.x === x && s.y === y);
    if (tool === 'stone') {
      // 空 → 黑 → 白 → 空
      const stones = [...draft.stones];
      if (at < 0) stones.push({ x, y, stone: 'black', n: null });
      else if (stones[at]!.stone === 'black') stones[at] = { ...stones[at]!, stone: 'white' };
      else stones.splice(at, 1);
      setDraft({ ...draft, stones });
    } else if (at >= 0 && draft.stones[at]!.n == null) {
      // 按顺序点：点到的子标下一个手数
      const next = Math.max(0, ...draft.stones.map((s) => s.n ?? 0)) + 1;
      setDraft({ ...draft, stones: draft.stones.map((s, i) => (i === at ? { ...s, n: next } : s)) });
    }
  };

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const black = shown.filter((s) => s.stone === 'black').length;
  return (
    <div class="adm-card adm-rec">
      <div class="adm-rec-img" style={canvas ? { aspectRatio: `${canvas.width} / ${canvas.height}` } : undefined} onClick={onPick}>
        <img src={`/api/manage/recognize/image/${r.image}`} alt="上报的原图" onLoad={(e) => setNat({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} />
        {canvas && grid
          ? shown.map((s) => (
              <span
                key={`${s.x},${s.y}`}
                class={`adm-rec-stone ${s.stone}`}
                style={{ left: pct(grid.originX + s.x * grid.spacingX, canvas.width), top: pct(grid.originY + s.y * grid.spacingY, canvas.height), width: pct(grid.spacingX * 0.8, canvas.width) }}
              >
                {s.n ?? ''}
              </span>
            ))
          : null}
        {canvas && grid && draft ? (
          <span class="adm-rec-grid" style={{ left: pct(grid.originX, canvas.width), top: pct(grid.originY, canvas.height), width: pct(grid.spacingX * 14, canvas.width), height: pct(grid.spacingY * 14, canvas.height) }} />
        ) : null}
        {corner && canvas ? <span class="adm-rec-dot" style={{ left: pct(corner.x, canvas.width), top: pct(corner.y, canvas.height) }} /> : null}
      </div>
      <div class="adm-stack" style={{ gap: '8px', minWidth: 0 }}>
        <div>
          <b>{RECOGNIZE_REASONS[r.reason]}</b>
          <span class="adm-hint">　#{r.id}　{fmtTime(r.at)}　{RECOGNIZE_STATUS[r.status]}</span>
        </div>
        <span class="adm-hint">
          黑 {black} 白 {shown.length - black}
          {r.read ? `　把握 ${Math.round(r.read.confidence * 100)}%${r.read.gridFallback ? '　网格是猜的' : ''}${r.read.numbered ? '　读过手数' : ''}` : '　没认出棋盘'}
        </span>
        <span class="adm-hint" title={r.ua ?? ''}>
          {r.meta.model}　{r.meta.version}（{r.meta.commit}）　{r.meta.page}　{r.meta.screen}　{r.userId ?? '没登录'}
        </span>
        {draft ? (
          <>
            <div class="adm-seg" role="tablist" aria-label="点图做什么" style={{ flexWrap: 'wrap' }}>
              {([['corner', '对网格'], ['stone', '摆子'], ['order', '按顺序标手数']] as const).map(([k, v]) => (
                <button key={k} type="button" role="tab" aria-selected={tool === k} class={tool === k ? 'on' : ''} disabled={k !== 'corner' && !draft.grid} onClick={() => (setTool(k), setCorner(null))}>{v}</button>
              ))}
            </div>
            <span class="adm-hint">
              {tool === 'corner' ? (corner ? '再点右下角那个交叉点' : '点棋盘左上角那个交叉点') : tool === 'stone' ? '点格子：空 → 黑 → 白 → 空' : '按落子顺序点子，依次标 1、2、3…'}
            </span>
            <div class="adm-row" style={{ gap: '8px', flexWrap: 'wrap' }}>
              {tool === 'order' ? <button type="button" class="adm-btn" onClick={() => setDraft({ ...draft, stones: draft.stones.map((s) => ({ ...s, n: null })) })}>清掉手数</button> : null}
              <button type="button" class="adm-btn adm-btn-primary" disabled={!draft.grid} onClick={() => void save(draft)}>保存答案</button>
              {r.label ? <button type="button" class="adm-btn" onClick={() => void save(null)}>删掉答案</button> : null}
              <button type="button" class="adm-btn" onClick={() => setDraft(null)}>取消</button>
            </div>
          </>
        ) : (
          <>
            <div class="adm-seg" role="tablist" aria-label="图上叠什么" style={{ flexWrap: 'wrap' }}>
              {(['read', 'edited', 'label', 'none'] as const).map((k) => (
                <button key={k} type="button" role="tab" aria-selected={layer === k} class={layer === k ? 'on' : ''} disabled={(k === 'edited' && !r.edited) || (k === 'label' && !r.label)} onClick={() => setLayer(k)}>{LAYER_NAME[k]}</button>
              ))}
            </div>
            <div class="adm-row" style={{ gap: '8px', flexWrap: 'wrap' }}>
              {STATUS_LIST.filter((s) => s !== 'new').map((s) => (
                <button key={s} type="button" class={`adm-btn${r.status === s ? ' adm-btn-primary' : ''}`} aria-pressed={r.status === s} onClick={() => onMark(r.status === s ? 'new' : s)}>{r.status === s ? `✓ ${RECOGNIZE_STATUS[s]}` : RECOGNIZE_STATUS[s]}</button>
              ))}
              <button type="button" class="adm-btn" onClick={startLabel}>{r.label ? '改答案' : '标答案'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
