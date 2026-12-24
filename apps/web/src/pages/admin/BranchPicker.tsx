import { useEffect, useState } from 'preact/hooks';
import { branchState, KIFU_ROOT, type BranchState, type BranchStates, type OpeningFile } from '@renju/core';
import { Board } from '../../components/Board.tsx';
import { OpeningBook } from '../../learn/api.ts';
import { call } from './kit.tsx';

const STATES: [BranchState, string, string][] = [
  ['open', '👁', '开放'],
  ['lock', '🔒', '锁定'],
  ['hide', '✕', '隐藏'],
];

/** 改一个分支：和上级一样就不用单独记 */
export function changeState(states: BranchStates, key: string, s: BranchState): BranchStates {
  const next = { ...states };
  delete next[key];
  if (branchState(next, key) !== s) next[key] = s;
  return next;
}

/** 开放 / 锁定 / 隐藏 三选一 */
export function StateSeg({ name, now, onChange }: { name: string; now: BranchState | null; onChange: (s: BranchState) => void }) {
  return (
    <span class="adm-seg">
      {STATES.map(([s, mark, label]) => (
        <button key={s} type="button" class={now === s ? 'on' : ''} title={label} aria-label={`${name} ${label}`} aria-pressed={now === s} onClick={() => onChange(s)}>{mark}</button>
      ))}
    </span>
  );
}

/** 挑一个开局给玩家看哪些分支：点棋盘或走法往里走，每一支选 开放 / 锁定 / 隐藏，下面没单独选的跟着它 */
export function BranchPicker({ id, title, states, onChange, onBack }: { id: string; title: string; states: BranchStates; onChange: (s: BranchStates) => void; onBack: () => void }) {
  const [book, setBook] = useState<OpeningBook | null>(null);
  const [cur, setCur] = useState(KIFU_ROOT);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      const r = await call<OpeningFile>('GET', `/api/manage/learn/opening?id=${encodeURIComponent(id)}`);
      if (!r.ok) throw new Error(r.data.error ?? '没有加载出来');
      const b = new OpeningBook(r.data, (f) => `/api/manage/learn/book?file=${f}`);
      await b.open();
      let at = KIFU_ROOT;
      for (let kids = b.tree.moveChildren(at); kids.length === 1; kids = b.tree.moveChildren(at)) at = kids[0]!;
      setCur(at);
      setBook(b);
    })().catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(() => {
    if (!book) return;
    let alive = true;
    setBusy(true);
    book.load(cur).then(() => alive && setBusy(false), (e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [book, cur]);

  if (!book || error) return <p class="adm-hint">{error || '…'}</p>;
  const { tree } = book;
  const kids = tree.moveChildren(cur).filter((c) => !tree.isVirtual(c));
  const own = (key: string) => Object.keys(states).filter((k) => k !== key && k.startsWith(key) && !/\d/.test(k[key.length] ?? '')).length;
  /** 棋盘上：开放是绿点，其他用按钮上的符号 */
  const sign = (key: string) => {
    const now = branchState(states, key);
    return now === 'open' ? { tone: 'good' as const } : { text: STATES.find(([s]) => s === now)![1] };
  };

  const row = (key: string, name: string, open?: () => void) => {
    const now = branchState(states, key);
    const below = own(key);
    return (
      <div class="adm-branch" key={key}>
        {open ? <button type="button" class="adm-branch-name" onClick={open}>{name} ›</button> : <b class="adm-branch-name">{name}</b>}
        {below ? <span class="adm-hint" title="下面有几支单独选过">⑂ {below}</span> : null}
        <StateSeg name={name} now={now} onChange={(s) => onChange(changeState(states, key, s))} />
      </div>
    );
  };
  const line = tree.path(cur).filter((i) => i !== KIFU_ROOT);
  return (
    <div class="adm-branches">
      <div class="adm-row-between">
        <button type="button" class="adm-btn" onClick={onBack}>‹ {title}</button>
        <button type="button" class="adm-btn" disabled={cur === KIFU_ROOT} onClick={() => setCur(tree.parent(cur))}>退一步</button>
      </div>
      <div class="adm-branch-body">
        <div class="adm-branch-board">
          <Board
            stones={tree.moves(cur).filter((m) => !m.virtual)}
            showNumbers
            labels={kids.map((c) => ({ ...tree.point(c)!, ...sign(tree.moveKey(c)) }))}
            onPick={(p) => {
              const c = tree.moveAt(cur, p);
              if (c >= 0) setCur(c);
            }}
          />
        </div>
        <div class="adm-branch-list">
          {row(tree.moveKey(cur), line.length ? '这里往下全部' : '整个开局')}
          <hr />
          {busy ? <p class="adm-hint">…</p> : kids.map((c) => row(tree.moveKey(c), `${tree.moveKeyOf(c).toUpperCase()}${tree.boardText(c) ? ` ${tree.boardText(c)}` : ''}`, () => setCur(c)))}
        </div>
      </div>
    </div>
  );
}
