import { useState } from 'preact/hooks';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { changeShelf, rankOrder, rankText, shelfState, toCoord, type ShelfOpening, type ShelfState, type ShelfStates } from '@renju/core';
import { Board } from '../../components/Board.tsx';
import { Card } from './kit.tsx';

const STATES: [ShelfState, string, string][] = [
  ['open', '👁', '开放'],
  ['lock', '🔒', '锁定'],
  ['soon', '⏳', '敬请期待'],
  ['hide', '✕', '隐藏'],
];
const VERDICT = { win: ['胜', 'good'], balance: ['平', 'plain'], lose: ['负', 'bad'], unknown: ['?', 'plain'] } as const;

function Seg({ name, now, onChange }: { name: string; now: ShelfState; onChange: (s: ShelfState) => void }) {
  return (
    <span class="adm-seg">
      {STATES.map(([s, mark, label]) => (
        <button key={s} type="button" class={now === s ? 'on' : ''} title={label} aria-label={`${name} ${label}`} aria-pressed={now === s} onClick={() => onChange(s)}>{mark}</button>
      ))}
    </span>
  );
}

/** 棋谱学习的目录：开局 → 四 → 打点，每一级选 开放 / 锁定 / 敬请期待 / 隐藏，没单独选的跟上一级 */
export function ShelfPicker({ shelf, states, skeleton, onChange, onOrder, onReset }: { shelf: ShelfOpening[]; states: ShelfStates; skeleton: readonly string[]; onChange: (s: ShelfStates) => void; onOrder: (order: string[]) => void; onReset: (code: string) => void }) {
  const [at, setAt] = useState<{ o: string; f?: string } | null>(null);
  const set = (key: string) => (s: ShelfState) => onChange(changeShelf(states, key, s));
  const now = (key: string) => shelfState(states, key);
  const own = (key: string) => Object.keys(states).filter((k) => k.startsWith(`${key}/`)).length;
  const row = (key: string, name: preact.ComponentChildren, extra: preact.ComponentChildren, open?: () => void, drag?: preact.ComponentChildren) => (
    <div class="adm-branch" key={key}>
      {drag}
      {open ? <button type="button" class="adm-branch-name" onClick={open}>{name} ›</button> : <span class="adm-branch-name">{name}</span>}
      {extra}
      {own(key) ? <span class="adm-hint" title="下面有几个单独选过">⑂ {own(key)}</span> : null}
      <Seg name={key} now={now(key)} onChange={set(key)} />
    </div>
  );
  const note = '👁 开放，🔒 要解锁，⏳ 只给结论写「敬请期待」，✕ 不显示；没单独选的跟上一级。没传谱的开放了也是「敬请期待」，谱传上来按前三手自动对上。骨架是漱星阁的，要加四、改打点就在上面传骨架文件（format 是 renju-skeleton）。';

  const o = at && shelf.find((x) => x.key === at.o);
  if (!o) {
    return (
      <Card title="棋谱学习" note={note}>
        <div class="adm-branch-list">
          {shelf.map((x, i) =>
            row(x.key, x.title, <span class="adm-hint">{x.id ? '有谱' : ''}{skeleton.includes(x.key) ? ' 改过骨架' : ''}</span>, () => setAt({ o: x.key }), (
              <DragHandle index={i} label={x.title} onMove={(a, b) => {
                const keys = shelf.map((y) => y.key);
                moveItem(keys, a, b);
                onOrder(keys);
              }} />
            )),
          )}
        </div>
      </Card>
    );
  }
  const f = at.f ? o.fours.find((x) => x.key === at.f) : null;
  if (!f) {
    return (
      <Card title={o.title} right={<button type="button" class="adm-btn" onClick={() => setAt(null)}>‹ 全部开局</button>} note={note}>
        <div class="adm-branch-list">
          {row(o.key, '整个开局', null)}
          {skeleton.includes(o.key) ? <button type="button" class="adm-btn" onClick={() => confirm(`${o.title}的骨架换回漱星阁的？传上来的四和打点会去掉`) && onReset(o.key)}>换回漱星阁的骨架</button> : null}
          <hr />
          {o.fours.map((x) => {
            const n = (v: keyof typeof VERDICT) => x.points.filter((p) => p.verdict === v).length;
            return row(x.key, x.name, <span class="adm-hint">胜 {n('win')} · 平 {n('balance')} · 负 {n('lose')}{x.move ? ' · 有谱' : ''}{x.extra ? ' · 谱里的（漱星阁没有）' : ''}</span>, () => setAt({ o: o.key, f: x.key }));
          })}
        </div>
      </Card>
    );
  }
  const stones = [...o.stones, f.at].map((p, i) => ({ ...p, stone: i % 2 ? ('white' as const) : ('black' as const) }));
  const ranks = [...new Set(f.points.map((p) => p.rank))].sort((a, b) => rankOrder({ rank: a }) - rankOrder({ rank: b }));
  return (
    <Card title={`${o.title} · ${f.name}`} right={<button type="button" class="adm-btn" onClick={() => setAt({ o: o.key })}>‹ {o.title}</button>} note={note}>
      <div class="adm-branch-body">
        <div class="adm-branch-board">
          <Board stones={stones} showNumbers labels={f.points.map((p) => ({ ...p.at, text: rankText(p), tone: VERDICT[p.verdict][1] }))} />
        </div>
        <div class="adm-branch-list">
          {row(f.key, '这个四全部', null)}
          {ranks.map((r) => (
            <div key={r}>
              <hr />
              <b>{r ? `${r} 打` : '谱里的（漱星阁没有）'}</b>
              {f.points.filter((p) => p.rank === r).map((p) => row(p.key, <>{toCoord(p.at)} <span class={`adm-verdict ${VERDICT[p.verdict][1]}`}>{VERDICT[p.verdict][0]}</span>{p.prime ? ' ′' : ''}</>, p.more ? <span class="adm-hint">有变化</span> : null))}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}
