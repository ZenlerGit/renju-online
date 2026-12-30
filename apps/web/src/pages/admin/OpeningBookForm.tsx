import { useEffect, useRef, useState } from 'preact/hooks';
import { countGrades, gradeOf, parseOpeningBook, ranksText, type BookPoint, type OpeningBook, type OpeningBookFile, type OpeningGrade, type Point } from '@renju/core';
import { Board, inkOn } from '../../components/Board.tsx';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { invalidateOpeningBook } from '../../openingBook.ts';
import { call, Card, Field, Select, Toggle, type FormProps, type Notices } from './kit.tsx';

const SIDES: [OpeningGrade['side'], string][] = [['win', '黑胜'], ['balance', '平衡'], ['lose', '黑败'], ['unknown', '未定']];

/** 结论类型：名字、颜色、归哪一边；跟右上角「保存」一起存 */
function GradesCard({ c, set, used }: FormProps & { used: ReadonlyMap<string, number> }) {
  const [word, setWord] = useState('');
  const key = word.trim();
  const dup = c.openingGrades.some((g) => g.key === key);
  const lost = [...used.keys()].filter((k) => !c.openingGrades.some((g) => g.key === k));
  const add = (k: string) => {
    set((s) => s.openingGrades.push({ key: k, name: k, color: '#8a8578', side: 'balance' }));
    setWord('');
  };
  return (
    <Card title={`结论类型（${c.openingGrades.length}）`} note="从对黑最好排到最差，拖 ≡ 换顺序。「归哪边」给机器人开局用，不影响显示。改完点右上角「保存」。">
      <div>
        {c.openingGrades.map((g, i) => (
          <div key={g.key} data-sort-row class="obk-grade">
            <DragHandle index={i} label={g.name} onMove={(from, to) => set((s) => moveItem(s.openingGrades, from, to))} />
            <span class="obk-word" title="指南里的原词">{g.key}</span>
            <input class="adm-input" aria-label={`${g.key}显示的名字`} value={g.name} maxLength={10} onInput={(e) => { const v = e.currentTarget.value; set((s) => (s.openingGrades[i]!.name = v)); }} />
            <input class="adm-input obk-color" type="color" aria-label={`${g.key}的颜色`} value={g.color} onInput={(e) => { const v = e.currentTarget.value; set((s) => (s.openingGrades[i]!.color = v)); }} />
            <Select label={`${g.key}归哪边`} value={g.side} options={SIDES} onChange={(v) => set((s) => (s.openingGrades[i]!.side = v))} />
            <i class="obk-chip" style={{ background: g.color, color: inkOn(g.color) }}>{g.name}</i>
            {used.get(g.key) ? <span class="adm-hint">{used.get(g.key)} 个打点</span> : <button type="button" class="adm-btn adm-btn-sm" onClick={() => set((s) => s.openingGrades.splice(i, 1))}>删除</button>}
          </div>
        ))}
      </div>
      {lost.length ? <p class="adm-hint">开局库里还有没设置的结论：{lost.map((k) => <button key={k} type="button" class="adm-btn adm-btn-sm" onClick={() => add(k)}>＋ {k}（{used.get(k)}）</button>)}</p> : null}
      <div class="obk-grade">
        <input class="adm-input" aria-label="新结论的原词" placeholder="新结论，比如 黑稍优" value={word} maxLength={10} onInput={(e) => setWord(e.currentTarget.value)} />
        <button type="button" class="adm-btn adm-btn-sm" disabled={!key || dup} onClick={() => add(key)}>＋ 加一种</button>
        {dup ? <span class="adm-hint">已经有了</span> : null}
      </div>
    </Card>
  );
}

const NEW = { rank: 1, grade: '平衡', uncertain: false, prime: false };

/** 一个白 4 的打点：点棋盘上的点改，点空位加 */
function FourEditor({ code, name, book, grades, onSave }: { code: string; name: string; book: OpeningBook; grades: readonly OpeningGrade[]; onSave: (body: Record<string, unknown>) => Promise<boolean> }) {
  const o = book.openings.find((x) => x.code === code)!;
  const v = o.variants.find((x) => x.name === name)!;
  const [at, setAt] = useState<Point | null>(null);
  const [form, setForm] = useState(NEW);
  const stones = [...o.stones, v.w4].map(([x, y], i) => ({ x: x + 7, y: y + 7, stone: i % 2 ? ('white' as const) : ('black' as const) }));
  const find = (p: Point): BookPoint | undefined => v.points.find((q) => q.x === p.x - 7 && q.y === p.y - 7);
  const old = at ? find(at) : undefined;
  const pick = (p: Point) => {
    if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
    const q = find(p);
    setAt(p);
    setForm(q ? { rank: q.rank, grade: gradeOf(q, grades).key, uncertain: q.uncertain, prime: q.prime } : { ...NEW, rank: Math.max(0, ...v.points.map((x) => x.rank)) + 1 });
  };
  const send = async (grade: string | null) => {
    if (at && (await onSave({ code, name, x: at.x - 7, y: at.y - 7, ...form, grade }))) setAt(null);
  };
  return (
    <div class="obk-four">
      <div class="obk-board">
        <Board
          stones={stones}
          showNumbers
          hideLastMark
          onPick={pick}
          ring={at ?? undefined}
          labels={v.points.map((p) => ({ x: p.x + 7, y: p.y + 7, text: `${p.rank}${p.prime ? '′' : ''}`, fill: gradeOf(p, grades).color }))}
        />
      </div>
      <div class="adm-stack">
        <p class="adm-hint">{ranksText(v.points, grades)}</p>
        {at ? (
          <div class="adm-form">
            <Field label="第几打"><input class="adm-input" type="number" min={1} max={99} value={form.rank} onInput={(e) => setForm({ ...form, rank: Number(e.currentTarget.value) })} /></Field>
            <Field label="结论"><Select label="结论" value={form.grade} options={grades.map((g) => [g.key, g.name] as [string, string])} onChange={(g) => setForm({ ...form, grade: g })} /></Field>
            <Field label="存疑（?）" group><Toggle on={form.uncertain} label="存疑" onChange={(uncertain) => setForm({ ...form, uncertain })} /></Field>
            <Field label="补充打点（′）" group><Toggle on={form.prime} label="补充打点" onChange={(prime) => setForm({ ...form, prime })} /></Field>
            <div class="wide">
              <button type="button" class="adm-btn adm-btn-primary" onClick={() => void send(form.grade)}>{old ? '改好' : '加上'}</button>{' '}
              {old ? <button type="button" class="adm-btn adm-btn-danger" onClick={() => void send(null)}>删掉这个打点</button> : null}
            </div>
          </div>
        ) : <p class="adm-hint">点棋盘上的打点来改，点空位加一个。改完马上生效。</p>}
      </div>
    </div>
  );
}

/** 开局库：换整份、下载、改一个打点，开局指南截图整包换；不跟右上角「保存」走，马上生效。内容都在服务器上，不在代码仓库里 */
export function OpeningBookCards({ c, set, onOk, onError, onOut }: FormProps & Notices) {
  const [got, setGot] = useState<{ file: OpeningBookFile | null } | null>(null);
  const [imgs, setImgs] = useState<number | null>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('d1');
  const [name, setName] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const ask = async (method: string, path: string, body?: unknown): Promise<boolean> => {
    setBusy(true);
    const r = await call<{ file: OpeningBookFile | null }>(method, path, body);
    setBusy(false);
    if (r.status === 401) onOut();
    else if (!r.ok) onError(r.data.error ?? '没成功');
    else {
      setGot({ file: r.data.file });
      if (method !== 'GET') invalidateOpeningBook();
    }
    return r.ok;
  };
  useEffect(() => {
    void ask('GET', '/api/manage/opening-book');
    void call<{ count: number }>('GET', '/api/manage/opening-book/imgs').then((r) => r.ok && setImgs(r.data.count));
  }, []);
  const uploadImgs = async (f: File) => {
    setBusy(true);
    try {
      const res = await fetch('/api/manage/opening-book/imgs', { method: 'POST', credentials: 'same-origin', body: f });
      const data = (await res.json().catch(() => ({}))) as { count?: number; error?: string };
      if (res.status === 401) return onOut();
      if (!res.ok) return onError(data.error ?? '没传成');
      setImgs(data.count ?? 0);
      invalidateOpeningBook();
      onOk(`开局指南截图换好了，共 ${data.count} 张`);
    } catch {
      onError('网络出错了，稍后再试');
    } finally {
      setBusy(false);
    }
  };
  const upload = async (f: File) => {
    let raw: unknown;
    try {
      raw = JSON.parse(await f.text());
    } catch {
      return onError('不是 JSON 文件');
    }
    if (got?.file && !confirm('现在这份开局库会整份换掉，单独改过的打点也会没有。要留底先点「下载」。换吗？')) return;
    if (await ask('PUT', '/api/manage/opening-book', raw)) onOk('开局库换好了。棋谱学习的目录要到「学习内容」再发布一次');
  };
  const save = async (body: Record<string, unknown>) => {
    const ok = await ask('POST', '/api/manage/opening-book/point', body);
    if (ok) onOk('改好了');
    return ok;
  };
  const book = got?.file ? parseOpeningBook(got.file, c.openingGrades) : null;
  const points = book?.openings.flatMap((o) => o.variants.flatMap((v) => v.points)) ?? [];
  const used = new Map(countGrades(points, c.openingGrades).map((x) => [x.grade.key, x.n]));
  const o = book?.openings.find((x) => x.code === code);
  const v = o?.variants.find((x) => x.name === name) ?? o?.variants[0];
  return (
    <>
      <Card
        title="开局库"
        note={got ? (got.file ? `现在用的是：${got.file.source}，${points.length} 个打点。机器人开局也按它走。` : '还没传开局库，网页和机器人都不用书。点「上传新版」传一份（格式和 sxg-v1.json 一样）。') : '读取中…'}
        right={
          <span>
            <input ref={input} type="file" accept=".json" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void upload(f); }} />
            <button type="button" class="adm-btn adm-btn-sm" disabled={busy} onClick={() => input.current?.click()}>上传新版</button>{' '}
            <a class="adm-btn adm-btn-sm" href="/api/opening-book" download="开局库.json">下载</a>
          </span>
        }
      >
        {o && v && book ? (
          <>
            <div class="obk-pick">
              <Select label="开局" value={o.code} options={book.openings.map((x) => [x.code, `${x.code.toUpperCase()} ${x.name}`] as [string, string])} onChange={(x) => { setCode(x); setName(''); }} />
              <Select label="白 4" value={v.name} options={o.variants.map((x) => [x.name, x.name] as [string, string])} onChange={setName} />
            </div>
            <FourEditor key={`${o.code}/${v.name}`} code={o.code} name={v.name} book={book} grades={c.openingGrades} onSave={save} />
          </>
        ) : null}
      </Card>
      <Card
        title="开局指南截图"
        note={imgs === null ? '读取中…' : imgs ? `现在有 ${imgs} 张。房间里点开局名弹出的介绍里放这张图。` : '还没传。开局介绍里就画小棋盘。'}
        right={
          <span>
            <input ref={zipInput} type="file" accept=".zip" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void uploadImgs(f); }} />
            <button type="button" class="adm-btn adm-btn-sm" disabled={busy} onClick={() => zipInput.current?.click()}>传 zip 整包换</button>
          </span>
        }
      >
        <p class="adm-hint">zip 里放 manifest.json（开局:变例 → 图片文件名）和图片，文件夹随意。最多 6 MB。</p>
      </Card>
      <GradesCard c={c} set={set} used={used} />
    </>
  );
}
