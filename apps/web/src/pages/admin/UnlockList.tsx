import { useEffect, useState } from 'preact/hooks';
import { shelfLabel, type LearnAdmin, type ShelfOpening } from '@renju/core';
import { call } from './kit.tsx';

interface Ask {
  id: number;
  at: number;
  userId: string | null;
  nickname: string;
  text: string;
  adopted: boolean;
  unlock?: string;
}

/** 解锁申请：玩家点锁提的意见，一条解一把锁。按人、按开局筛，采纳就解开他申请的那一块 */
export function UnlockList() {
  const [rows, setRows] = useState<Ask[] | null>(null);
  const [shelf, setShelf] = useState<ShelfOpening[]>([]);
  const [err, setErr] = useState('');
  const [who, setWho] = useState('');
  const [book, setBook] = useState('');
  const [only, setOnly] = useState<'all' | 'wait' | 'done'>('wait');
  useEffect(() => {
    void call<{ feedback: Ask[] }>('GET', '/api/manage/feedback').then((r) => {
      if (r.ok && r.data) setRows(r.data.feedback.filter((x) => x.unlock));
      else setErr(r.data?.error ?? '读取失败');
    });
    void call<LearnAdmin>('GET', '/api/manage/learn').then((r) => r.ok && r.data && setShelf(r.data.shelf));
  }, []);
  const adopt = async (id: number, adopted: boolean) => {
    const r = await call('POST', '/api/manage/feedback/adopt', { id, adopted });
    if (!r.ok) return setErr(r.data?.error ?? '操作失败');
    setRows((l) => l!.map((x) => (x.id === id ? { ...x, adopted } : x)));
  };
  if (err) return <p class="adm-hint">{err}</p>;
  if (!rows) return <p class="adm-hint">正在读取…</p>;
  const people = [...new Map(rows.map((r) => [r.userId ?? '', r.nickname])).entries()];
  const books = shelf.filter((o) => rows.some((r) => r.unlock === o.key || r.unlock!.startsWith(`${o.key}/`)));
  const list = rows.filter((r) => (!who || r.userId === who) && (!book || r.unlock === book || r.unlock!.startsWith(`${book}/`)) && (only === 'all' || r.adopted === (only === 'done')));
  return (
    <div class="adm-stack">
      <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
        <div class="adm-seg" role="tablist">
          {(['wait', 'done', 'all'] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={only === v} class={only === v ? 'on' : ''} onClick={() => setOnly(v)}>{{ wait: '待审', done: '已解锁', all: '全部' }[v]}</button>)}
        </div>
        <select class="adm-input" style={{ width: 'auto' }} aria-label="按人筛" value={who} onChange={(e) => setWho((e.currentTarget as HTMLSelectElement).value)}>
          <option value="">所有人</option>
          {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select class="adm-input" style={{ width: 'auto' }} aria-label="按开局筛" value={book} onChange={(e) => setBook((e.currentTarget as HTMLSelectElement).value)}>
          <option value="">所有开局</option>
          {books.map((o) => <option key={o.key} value={o.key}>{o.title}</option>)}
        </select>
      </div>
      <p class="adm-hint">玩家点到锁，提了意见就是一条申请。采纳只解开他申请的那一块：锁在四上就解整个四，锁在一个打点上就只解这个打点。再点一次收回。</p>
      {!list.length ? <p class="adm-hint">没有申请。</p> : (
        <table class="adm-table">
          <thead><tr><th>谁</th><th>申请解锁</th><th>意见</th><th>时间</th><th /></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                <td title={r.userId ?? ''}>{r.nickname}</td>
                <td><b>{shelfLabel(shelf, r.unlock!)}</b></td>
                <td style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{r.text}</td>
                <td class="adm-hint">{new Date(r.at).toLocaleString('zh-CN', { hour12: false })}</td>
                <td>{r.userId ? <button type="button" class={`adm-btn ${r.adopted ? 'adm-btn-primary' : ''}`} aria-pressed={r.adopted} onClick={() => void adopt(r.id, !r.adopted)}>{r.adopted ? '✓ 已解锁' : '采纳解锁'}</button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
