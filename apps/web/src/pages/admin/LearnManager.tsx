import { useEffect, useRef, useState } from 'preact/hooks';
import type { BranchState, BranchStates, LearnAdmin, LearnOutline, LearnRow } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { BranchPicker, changeState, StateSeg } from './BranchPicker.tsx';
import { call, Card, fmtTime, Toggle, type Notices } from './kit.tsx';
import { uploadLearn, type UploadResult } from './learnUpload.ts';

/** 学习内容：传上来、排目录、挑开局分支，都是草稿；点「发布」玩家才看到 */
export function LearnManager({ onOk, onError, onOut }: Notices) {
  const [data, setData] = useState<LearnAdmin | null>(null);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<UploadResult | null>(null);
  const [opening, setOpening] = useState<LearnRow | null>(null);
  const file = useRef<HTMLInputElement>(null);
  /** 连着改的时候按顺序存 */
  const chain = useRef(Promise.resolve());

  const send = (method: string, path: string, body?: unknown, ok?: string) =>
    (chain.current = chain.current.then(async () => {
      const r = await call<LearnAdmin>(method, `/api/manage/learn${path}`, body);
      if (r.status === 401) return onOut();
      if (!r.ok) return onError(r.data.error ?? '没存上');
      setData(r.data);
      if (ok) onOk(ok);
    }));
  useEffect(() => void send('GET', ''), []);
  // 自检的时候隔几秒看一次进度
  useEffect(() => {
    if (!data?.checking || busy) return;
    const t = setTimeout(() => void send('GET', ''), 3000);
    return () => clearTimeout(t);
  }, [data, busy]);

  const upload = async (list: File[]) => {
    setResult(null);
    setBusy('正在读取…');
    try {
      setResult(await uploadLearn(list, (n, all) => setBusy(`${n} / ${all}`)));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
    setBusy('');
    await send('GET', '');
  };
  if (!data) return null;

  const { outline } = data;
  const row = (id: string) => data.items.find((i) => i.id === id)!;
  const edit = (f: (o: LearnOutline) => void) => {
    const next = structuredClone(outline);
    f(next);
    setData((d) => d && { ...d, outline: next, dirty: true });
    void send('POST', '/outline', next);
  };
  const setStates = (id: string, states: BranchStates) => {
    setData((d) => d && { ...d, states: { ...d.states, [id]: states }, dirty: true });
    void send('POST', '/states', { id, states });
  };
  /** 整个开局现在怎么给玩家；只单独放了其中几支的，哪个都不算 */
  const shown = (id: string): BranchState | null => {
    const states = data.states[id] ?? {};
    if (outline.off.includes(id) || Object.values(states).every((s) => s === 'hide')) return 'hide';
    return states[''] ?? null;
  };
  /** 不显示时留着挑好的分支，再打开还是原来那样 */
  const show = (id: string, s: BranchState) => {
    if ((s === 'hide') !== outline.off.includes(id)) edit((o) => (o.off = s === 'hide' ? [...o.off, id] : o.off.filter((x) => x !== id)));
    if (s !== 'hide') setStates(id, changeState(data.states[id] ?? {}, '', s));
  };
  if (opening) {
    return <BranchPicker id={opening.id} title={opening.title} states={data.states[opening.id] ?? {}} onChange={(s) => setStates(opening.id, s)} onBack={() => setOpening(null)} />;
  }

  const line = (r: LearnRow, i: number, move: ((from: number, to: number) => void) | null, extra?: preact.ComponentChildren) => {
    const off = outline.off.includes(r.id);
    return (
      <div class="adm-learn-row" key={r.id} data-sort-row>
        {move ? <DragHandle index={i} onMove={move} label={r.title} /> : null}
        <span class="adm-learn-name">
          <b>{r.title}</b>{r.changed ? <i title="还没发布">●</i> : null}
          {r.holds.length ? <span class="adm-learn-hold">{r.holds.join('；')}</span> : null}
          {r.check?.map((c) => <span key={`${c.step}${c.text}`} class={c.level === 'bad' ? 'adm-learn-hold' : 'adm-hint'}>第 {c.step} 步：{c.text}</span>)}
        </span>
        {r.says ? <span class="adm-hint" title="有语音的句数">🔊 {r.voiced}/{r.says}</span> : null}
        {r.kind === 'lesson' && r.check ? <span class="adm-hint" title="引擎自检">{r.check.some((c) => c.level === 'bad') ? '✗' : '✓'} 自检</span> : null}
        {r.nodes ? <span class="adm-hint">{r.nodes >= 10000 ? `${(r.nodes / 10000).toFixed(0)} 万` : r.nodes} 个局面</span> : null}
        {extra}
        {r.kind === 'opening' ? null : <Toggle on={!off} label={`显示 ${r.title}`} onChange={(on) => edit((o) => (o.off = on ? o.off.filter((x) => x !== r.id) : [...o.off, r.id]))} />}
        <button type="button" class="adm-chip-x" aria-label={`删除 ${r.title}`} onClick={() => confirm(`删除「${r.title}」？`) && void send('POST', '/remove', { kind: r.kind, id: r.id })}>×</button>
      </div>
    );
  };
  const theory = data.items.filter((i) => i.kind === 'theory');
  return (
    <div class="adm-stack">
      <Card title="上传" right={
        <span class="adm-chips">
          <button type="button" class="adm-btn" disabled={!!busy} onClick={() => file.current!.click()}>{busy || '选文件'}</button>
          <button type="button" class="adm-btn adm-btn-primary" disabled={!!busy || !data.dirty} onClick={() => void send('POST', '/publish', {}, '已发布')}>发布</button>
        </span>
      } note="学习包 .zip / .json，或者棋谱 .lib / .sgf。发布以后玩家才看得到。">
        <input ref={file} type="file" multiple hidden accept=".zip,.json,.lib,.sgf" onChange={(e) => {
          const input = e.currentTarget as HTMLInputElement;
          const list = [...(input.files ?? [])];
          input.value = '';
          if (list.length) void upload(list);
        }} />
        {result ? (
          <div role="status">
            <p>收下 {result.saved} 条</p>
            {result.errors.map((e) => <p key={e} class="adm-learn-hold">✗ {e}</p>)}
            {result.warns.map((e) => <p key={e} class="adm-hint">{e}</p>)}
          </div>
        ) : null}
      </Card>

      <Card title="课程" note={data.checking ? `引擎正在自检「${data.checking.title}」${data.checking.done} / ${data.checking.all} 题，不用等，可以先做别的。` : data.engine ? undefined : '服务器的引擎现在用不了，答案没有自检。'} right={<button type="button" class="adm-btn" onClick={() => edit((o) => o.sections.push({ id: `s${Date.now().toString(36)}`, name: '新的一段', lessons: [] }))}>加一段</button>}>
        <div>
          {outline.sections.map((s, k) => (
            <div key={s.id} class="adm-learn-sec" data-sort-row>
              <div class="adm-learn-row">
                <DragHandle index={k} onMove={(a, b) => edit((o) => moveItem(o.sections, a, b))} label={s.name} />
                <input class="adm-input" aria-label="这一段的名字" maxLength={20} value={s.name} onChange={(e) => {
                  const name = (e.currentTarget as HTMLInputElement).value.trim();
                  if (name) edit((o) => (o.sections[k]!.name = name));
                }} />
                {!s.lessons.length ? <button type="button" class="adm-chip-x" aria-label={`删除 ${s.name}`} onClick={() => edit((o) => o.sections.splice(k, 1))}>×</button> : null}
              </div>
              <div>
                {s.lessons.map((id, i) => line(row(id), i, (a, b) => edit((o) => moveItem(o.sections[k]!.lessons, a, b)), (
                  <>
                    {outline.sections.length > 1 ? (
                      <select class="adm-input" aria-label="放到哪一段" value={s.id} onChange={(e) => {
                        const to = (e.currentTarget as HTMLSelectElement).value;
                        edit((o) => {
                          o.sections[k]!.lessons.splice(i, 1);
                          o.sections.find((x) => x.id === to)!.lessons.push(id);
                        });
                      }}>{outline.sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
                    ) : null}
                    <a class="adm-btn" href={`/learn/c/${id}?draft=1`} target="_blank" rel="noreferrer">预览</a>
                  </>
                )))}
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card title="开局" note="👁 开放，🔒 要解锁，✕ 不显示。新传的默认不显示；只想放其中几支，点「分支」。" right={
        // 只动还没选过的
        outline.openings.some((id) => !data.states[id]) ? <button type="button" class="adm-btn" onClick={() => outline.openings.filter((id) => !data.states[id]).forEach((id) => setStates(id, { '': 'open' }))}>没选过的全部开放</button> : undefined
      }>
        <div>
          {outline.openings.map((id, i) => line(row(id), i, (a, b) => edit((o) => moveItem(o.openings, a, b)), (
            <>
              <StateSeg name={row(id).title} now={shown(id)} onChange={(s) => show(id, s)} />
              <button type="button" class="adm-btn" onClick={() => setOpening(row(id))}>分支</button>
            </>
          )))}
        </div>
      </Card>

      {theory.length ? <Card title="名词">{theory.map((t, i) => line(t, i, null))}</Card> : null}

      {data.releases.length ? (
        <Card title="发布记录">
          {data.releases.map((r, i) => (
            <div key={r.id} class="adm-learn-row">
              <span class="adm-learn-name">第 {r.id} 版　{fmtTime(r.at)}　{r.note}</span>
              {i ? <button type="button" class="adm-btn" onClick={() => void send('POST', '/rollback', { id: r.id }, '已退回')}>退回</button> : <span class="adm-hint">正在用</span>}
            </div>
          ))}
        </Card>
      ) : null}
    </div>
  );
}
