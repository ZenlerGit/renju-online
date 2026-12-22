import { useEffect, useState } from 'preact/hooks';
import { parseCoord } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { Board, type BoardStone } from '../../components/Board.tsx';
import { call, Field } from './shared.tsx';

/** 三手胜题库管理 */

// ---------- 三手胜题库 ----------

export interface SanshouPuzzleRow {
  id: string;
  set: string;
  no: number;
  source: string;
  book: string;
  author: string;
  goal: string;
  winIn: number | null;
  difficulty: string;
  stars: number | null;
  side: 'black' | 'white';
  black: string[];
  white: string[];
  tags: string[];
  answer: string[];
  explain: string;
  note: string;
  link: string;
  alsoIn: string[];
}

export interface SanshouSetRow {
  name: string;
  on: boolean;
  /** 玩家端分组 */
  group: string;
  count: number;
  black: number;
  white: number;
  goals: string[];
  difficulties: string[];
  sources: string[];
  books: string[];
  authors: string[];
  withAnswer: number;
  withExplain: number;
  uploaded: boolean;
}

export interface SanshouStats {
  /** 每人每天能看几道题的答案 */
  answersPerDay: number;
  sets: SanshouSetRow[];
  total: number;
  baseDropped: { set: string; no: number; reason: string }[];
}

export interface SanshouMeta {
  set: string;
  source: string;
  book: string;
  author: string;
  goal: string;
  difficulty: string;
  link: string;
}

export interface SanshouCheck {
  format: string;
  formatLabel: string;
  meta: SanshouMeta;
  items: { no: number; status: 'ok' | 'update' | 'dup' | 'bad'; reason?: string; puzzle?: SanshouPuzzleRow }[];
}

export const SANSHOU_STATUS: Record<SanshouCheck['items'][number]['status'], string> = { ok: '新题', update: '补答案', dup: '重复', bad: '不收' };

export const SANSHOU_META_FIELDS: [keyof SanshouMeta, string, string][] = [
  ['set', '题集名', '玩家端按题集分组'],
  ['goal', '题目要求', '如 三手胜、五手胜、追诘胜、VCT'],
  ['difficulty', '难度', '如 入门、初级、中级、高级、超级'],
  ['source', '出处', 'App、网站或书'],
  ['book', '原书 / 原题集', ''],
  ['author', '作者', ''],
  ['link', '原题链接', ''],
];

export const sideText = (s: 'black' | 'white') => (s === 'black' ? '黑先' : '白先');

export const joinOr = (list: string[]) => (list.length ? list.join('、') : '—');

export function sanshouStones(p: { black: string[]; white: string[] }): BoardStone[] {
  const out: BoardStone[] = [];
  for (const [list, stone] of [[p.black, 'black'], [p.white, 'white']] as const) {
    for (const c of list) {
      const pt = parseCoord(c);
      if (pt) out.push({ ...pt, stone });
    }
  }
  return out;
}

export function SanshouManager({ onOk, onError, onOut }: { onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
  const [stats, setStats] = useState<SanshouStats | null>(null);
  const [rows, setRows] = useState<SanshouSetRow[]>([]);
  const [answersPerDay, setAnswersPerDay] = useState(0);
  const [busy, setBusy] = useState<'save' | 'check' | 'add' | 'remove' | null>(null);
  const [openSet, setOpenSet] = useState<string | null>(null);
  const [setPuzzles, setSetPuzzles] = useState<SanshouPuzzleRow[]>([]);
  const [file, setFile] = useState<{ name: string; data: unknown } | null>(null);
  const [meta, setMeta] = useState<SanshouMeta | null>(null);
  const [check, setCheck] = useState<SanshouCheck | null>(null);
  const [uploadErr, setUploadErr] = useState('');

  const take = (s: SanshouStats) => {
    setStats(s);
    setAnswersPerDay(s.answersPerDay);
    setRows(s.sets.map((x) => ({ ...x })));
  };
  const load = async () => {
    const r = await call<SanshouStats>('GET', '/api/manage/sanshou');
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '读取三手胜题库失败');
    take(r.data);
  };
  useEffect(() => {
    void load();
  }, []);

  const dirty = !!stats && (answersPerDay !== stats.answersPerDay || JSON.stringify(rows.map((r) => [r.name, r.on, r.group])) !== JSON.stringify(stats.sets.map((r) => [r.name, r.on, r.group])));

  const save = async () => {
    setBusy('save');
    // 分类只发改过的，没改的继续自动分
    const old = new Map(stats?.sets.map((x) => [x.name, x.group]));
    const sets = Object.fromEntries(rows.map((x) => [x.name, { on: x.on, ...(x.group !== old.get(x.name) ? { group: x.group } : {}) }]));
    const r = await call<SanshouStats>('POST', '/api/manage/sanshou/apply', { sets, order: rows.map((x) => x.name), answersPerDay });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '保存失败');
    take(r.data);
    onOk('三手胜题集设置已保存');
  };

  const toggleSet = async (name: string) => {
    if (openSet === name) return setOpenSet(null);
    setOpenSet(name);
    setSetPuzzles([]);
    const r = await call<{ puzzles: SanshouPuzzleRow[] }>('GET', `/api/manage/sanshou/set?name=${encodeURIComponent(name)}`);
    if (r.status === 401) return onOut();
    if (r.ok) setSetPuzzles(r.data.puzzles);
  };

  const removeSet = async (name: string) => {
    if (!confirm(`删除上传的题集「${name}」？题会从题库里去掉。`)) return;
    setBusy('remove');
    const r = await call<SanshouStats & { removed: number }>('POST', '/api/manage/sanshou/remove', { set: name });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '删除失败');
    take(r.data);
    onOk(`删掉 ${r.data.removed} 题`);
  };

  const runCheck = async (f: { name: string; data: unknown }, m?: SanshouMeta) => {
    setBusy('check');
    setUploadErr('');
    const r = await call<SanshouCheck>('POST', '/api/manage/sanshou/upload/check', { data: f.data, fileName: f.name, meta: m });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) {
      setCheck(null);
      return setUploadErr(r.data.error ?? '识别失败');
    }
    setCheck(r.data);
    setMeta(r.data.meta);
  };

  const pickFile = async (f: File | undefined) => {
    setCheck(null);
    setMeta(null);
    setUploadErr('');
    if (!f) return setFile(null);
    let data: unknown;
    try {
      data = JSON.parse(await f.text());
    } catch {
      setFile(null);
      return setUploadErr('不是 JSON 文件');
    }
    const next = { name: f.name, data };
    setFile(next);
    await runCheck(next);
  };

  const add = async () => {
    if (!file || !meta) return;
    setBusy('add');
    const r = await call<SanshouStats & { added: number; updated: number; skipped: number }>('POST', '/api/manage/sanshou/upload/add', { data: file.data, fileName: file.name, meta });
    setBusy(null);
    if (r.status === 401) return onOut();
    if (!r.ok) return setUploadErr(r.data.error ?? '加入失败');
    take(r.data);
    setFile(null);
    setCheck(null);
    setMeta(null);
    onOk(`加入 ${r.data.added} 题，补答案 ${r.data.updated} 题，跳过 ${r.data.skipped} 题`);
  };

  if (!stats) return <section class="adm-card adm-pad"><p class="adm-hint">读取中…</p></section>;
  const count = (s: SanshouCheck['items'][number]['status']) => check?.items.filter((x) => x.status === s).length ?? 0;
  const metaDirty = !!check && !!meta && JSON.stringify(meta) !== JSON.stringify(check.meta);

  return (
    <>
      <section class="adm-card adm-pad">
        <div class="adm-row-between">
          <div>
            <h2 class="adm-h2">三手胜题集</h2>
            <label class="adm-row" style={{ gap: '8px', alignItems: 'center' }}>
              每人每天能看几道题的答案
              <input type="number" class="adm-input" style={{ width: '5em' }} min={0} max={999} value={answersPerDay} onInput={(e) => setAnswersPerDay(Number((e.target as HTMLInputElement).value))} />
            </label>
            <p class="adm-hint">共 {stats.total} 题 · {stats.sets.length} 个题集。玩家端按「分类」分组，组内按这里拖动的先后；取消勾选就不在玩家端显示。点题集名看每道题的属性。</p>
          </div>
          <button class="adm-btn adm-btn-primary adm-btn-sm" disabled={!dirty || busy !== null} onClick={() => void save()}>
            {busy === 'save' ? '保存中…' : '保存'}
          </button>
        </div>
        <div class="adm-table-wrap">
          <table class="adm-table">
            <thead>
              <tr><th></th><th>显示</th><th>题集</th><th>分类</th><th>题数</th><th>题目要求</th><th>难度</th><th>出处 / 原书 / 作者</th><th>答案 / 讲解</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((s, i) => [
                <tr key={s.name} class={s.on ? '' : 'off'} data-sort-row>
                  <td class="adm-col-order"><DragHandle index={i} onMove={(a, b) => setRows((prev) => { const next = prev.slice(); moveItem(next, a, b); return next; })} label={s.name} /></td>
                  <td><input type="checkbox" checked={s.on} aria-label={`显示 ${s.name}`} onChange={(e) => setRows(rows.map((x) => (x.name === s.name ? { ...x, on: (e.target as HTMLInputElement).checked } : x)))} /></td>
                  <td>
                    <button type="button" class="adm-link" onClick={() => void toggleSet(s.name)}>{openSet === s.name ? '▾' : '▸'} {s.name}</button>
                    {s.uploaded ? <span class="adm-hint"> · 上传</span> : null}
                  </td>
                  <td>
                    <input
                      class="adm-input"
                      style={{ width: '7em' }}
                      list="sanshou-groups"
                      value={s.group}
                      aria-label={`${s.name} 的分类`}
                      onInput={(e) => setRows(rows.map((x) => (x.name === s.name ? { ...x, group: (e.target as HTMLInputElement).value } : x)))}
                    />
                  </td>
                  <td>{s.count}<span class="adm-hint">（黑先 {s.black} · 白先 {s.white}）</span></td>
                  <td>{joinOr(s.goals)}</td>
                  <td>{joinOr(s.difficulties)}</td>
                  <td class="adm-hint">{joinOr([...s.sources, ...s.books, ...s.authors])}</td>
                  <td>{s.withAnswer} / {s.withExplain}</td>
                  <td>
                    {s.uploaded ? (
                      <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" disabled={busy !== null} onClick={() => void removeSet(s.name)}>删除</button>
                    ) : null}
                  </td>
                </tr>,
                openSet === s.name ? (
                  <tr key={`${s.name}-open`}>
                    <td colSpan={10} style={{ padding: 0 }}><SanshouSetTable puzzles={setPuzzles} /></td>
                  </tr>
                ) : null,
              ])}
            </tbody>
          </table>
          <datalist id="sanshou-groups">
            {[...new Set(['三手胜', '五手胜', '综合', '超难题', ...rows.map((x) => x.group)])].filter(Boolean).map((g) => <option key={g} value={g} />)}
          </datalist>
        </div>
        {stats.baseDropped.length > 0 ? <p class="adm-hint" style={{ marginTop: '8px' }}>基础题库里有 {stats.baseDropped.length} 道题没收：{stats.baseDropped.map((d) => `${d.set} 第 ${d.no} 题${d.reason}`).join('；')}</p> : null}
      </section>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">上传题集</h2>
        <p class="adm-hint">选 JSON 文件，先自动识别格式和属性，你改好题集属性再加入。认得：标准格式、开宝五子棋题集（["J10,1", …]）、lfz084 题集（puzzles + stones）。和题库同一局面（含旋转 / 镜像）的不重复收；标准格式里带了答案 / 讲解 / 题型标签的，会补到已有的同一道题上。</p>
        <div class="adm-row" style={{ gap: '8px', marginTop: '10px', alignItems: 'center' }}>
          <input type="file" accept=".json,application/json" disabled={busy !== null} onChange={(e) => void pickFile((e.target as HTMLInputElement).files?.[0])} />
          {busy === 'check' ? <span class="adm-hint">识别中…</span> : null}
        </div>
        {uploadErr ? <p class="adm-err" style={{ marginTop: '8px' }}>{uploadErr}</p> : null}
        {check && meta && file ? (
          <div style={{ marginTop: '12px' }}>
            <p class="adm-hint">识别为：<b>{check.formatLabel}</b> · 共 {check.items.length} 条：新题 {count('ok')}，补答案 {count('update')}，重复 {count('dup')}，不收 {count('bad')}</p>
            <div class="adm-form" style={{ marginTop: '10px' }}>
              {SANSHOU_META_FIELDS.map(([k, label, hint]) => (
                <Field key={k} label={label} hint={hint || undefined}>
                  <input class="adm-input" value={meta[k]} maxLength={k === 'link' ? 300 : 60} onInput={(e) => setMeta({ ...meta, [k]: (e.target as HTMLInputElement).value })} />
                </Field>
              ))}
            </div>
            <div class="adm-row" style={{ gap: '8px', marginTop: '10px', alignItems: 'center' }}>
              {metaDirty ? (
                <button class="adm-btn" disabled={busy !== null} onClick={() => void runCheck(file, meta)}>按新属性重新识别</button>
              ) : (
                <button class="adm-btn adm-btn-primary" disabled={busy !== null || count('ok') + count('update') === 0} onClick={() => void add()}>
                  {busy === 'add' ? '加入中…' : `加入题库（${count('ok') + count('update')} 题）`}
                </button>
              )}
              <button class="adm-btn" disabled={busy !== null} onClick={() => { setFile(null); setCheck(null); setMeta(null); }}>取消</button>
            </div>
            <SanshouSetTable puzzles={check.items.filter((x) => x.puzzle).map((x) => x.puzzle!)} status={Object.fromEntries(check.items.filter((x) => x.puzzle).map((x) => [x.no, `${SANSHOU_STATUS[x.status]}${x.reason ? `：${x.reason}` : ''}`]))} />
            {count('bad') > 0 ? (
              <details style={{ marginTop: '8px' }}>
                <summary class="adm-hint">不收的 {count('bad')} 条</summary>
                <ul class="adm-hint" style={{ margin: '6px 0 0 18px' }}>
                  {check.items.filter((x) => x.status === 'bad').map((x) => <li key={x.no}>第 {x.no} 条：{x.reason}</li>)}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
        <details style={{ marginTop: '12px' }}>
          <summary class="adm-hint">标准格式说明</summary>
          <pre class="adm-pre">{SANSHOU_FORMAT_DOC}</pre>
        </details>
      </section>
    </>
  );
}

export const SANSHOU_FORMAT_DOC = `{
  "set": "题集名", "source": "出处", "book": "原书", "author": "作者",
  "goal": "三手胜", "difficulty": "入门", "link": "",
  "puzzles": [
    {
      "no": 1,                       // 题集里第几题
      "side": "black",               // 先手方 black / white，不写按子数算
      "black": ["H8", "I9"],         // 黑子
      "white": ["H9"],               // 白子
      "goal": "三手胜",              // 不写用上面的
      "winIn": 3,                    // 几手胜
      "difficulty": "入门",
      "stars": 2,                    // 星级 1–5
      "tags": ["反三", "造禁"],      // 题型标签
      "answer": ["H10", "H11", "G10"], // 答案主变化，攻守交替
      "explain": "讲解文字",
      "note": "备注"
    }
  ]
}
题集属性（set、source…）也可以写在每道题里；上传时后台填的属性优先。`;

/** 一个题集每道题的属性；status 是上传预览时每道题的结果 */
export function SanshouSetTable({ puzzles, status }: { puzzles: SanshouPuzzleRow[]; status?: Record<number, string> }) {
  const [shown, setShown] = useState(30);
  if (puzzles.length === 0) return <p class="adm-hint" style={{ marginTop: '10px' }}>读取中…</p>;
  return (
    <div class="adm-table-wrap" style={{ marginTop: '12px', maxHeight: '560px', overflow: 'auto' }}>
      <table class="adm-table">
        <thead>
          <tr><th>盘面</th><th>题号</th>{status ? <th>结果</th> : null}<th>先手</th><th>子数</th><th>要求</th><th>几手胜</th><th>难度</th><th>星级</th><th>题型</th><th>答案</th><th>讲解</th><th>备注 / 同题</th></tr>
        </thead>
        <tbody>
          {puzzles.slice(0, shown).map((p) => (
            <tr key={`${p.no}-${p.id}`}>
              <td><div style={{ width: '84px', pointerEvents: 'none' }}><Board stones={sanshouStones(p)} showCoords={false} hideLastMark /></div></td>
              <td>{p.no}</td>
              {status ? <td class="adm-hint">{status[p.no]}</td> : null}
              <td>{sideText(p.side)}</td>
              <td>{p.black.length} / {p.white.length}</td>
              <td>{p.goal || '—'}</td>
              <td>{p.winIn ?? '—'}</td>
              <td>{p.difficulty || '—'}</td>
              <td>{p.stars ? '★'.repeat(p.stars) : '—'}</td>
              <td>{joinOr(p.tags)}</td>
              <td>{p.answer.length ? p.answer.join(' ') : '—'}</td>
              <td class="adm-hint">{p.explain || '—'}</td>
              <td class="adm-hint">{[p.note, ...p.alsoIn.map((x) => `也见于 ${x}`)].filter(Boolean).join('；') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {shown < puzzles.length ? <button type="button" class="adm-btn adm-btn-sm" style={{ margin: '8px' }} onClick={() => setShown(shown + 60)}>再显示 60 题（共 {puzzles.length}）</button> : null}
    </div>
  );
}
