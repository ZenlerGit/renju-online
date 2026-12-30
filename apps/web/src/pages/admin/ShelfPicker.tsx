import { useMemo, useState } from 'preact/hooks';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { changeShelf, rankOrder, rankText, shelfState, toCoord, type LearnAdmin, type ShelfState, type ShelfStates } from '@renju/core';
import { Board } from '../../components/Board.tsx';
import { Card, fmtTime, Toggle } from './kit.tsx';
import { firstPicks, starterLinks, type StarterEntry } from './starterLinks.ts';

const STATES: [ShelfState, string][] = [['open', '开放'], ['lock', '锁定'], ['soon', '敬请期待'], ['hide', '隐藏']];
const VERDICT = { win: ['胜', 'good'], balance: ['平', 'plain'], lose: ['负', 'bad'], unknown: ['?', 'plain'] } as const;

function Seg({ name, now, onChange }: { name: string; now: ShelfState | null; onChange: (s: ShelfState) => void }) {
  return (
    <span class="adm-seg" role="group" aria-label={`${name} 棋谱学习`}>
      {STATES.map(([s, label]) => (
        <button key={s} type="button" class={now === s ? 'on' : ''} aria-pressed={now === s} onClick={() => onChange(s)}>{label}</button>
      ))}
    </span>
  );
}

type Props = Pick<LearnAdmin, 'shelf' | 'steps' | 'starterPicks' | 'skeleton'> & {
  states: ShelfStates;
  /** 发布按钮，和上传那里的是同一个 */
  publish: preact.ComponentChildren;
  onChange: (s: ShelfStates) => void;
  onPicks: (picks: string[]) => void;
  onOrder: (order: string[]) => void;
  onReset: (code: string) => void;
};

/**
 * 棋谱：开局 → 四 → 打点，一行一个，每行两个开关。
 * 棋谱学习选 开放 / 锁定 / 敬请期待 / 隐藏，没单独选的跟上一级；新手必学是开和关，整个开局、整个四打开时勾每个白 4 的一打。
 */
export function ShelfPicker({ shelf, steps, starterPicks, skeleton, states, publish, onChange, onPicks, onOrder, onReset }: Props) {
  const [at, setAt] = useState<{ o: string; f?: string } | null>(null);
  const picks = new Set(starterPicks);
  /** 每个开局：目录里打点的键 → 谱库的打点 */
  const links = useMemo(() => new Map(shelf.flatMap((o) => {
    const book = steps.find((b) => b.title === o.title);
    return book ? [[o.key, starterLinks(o, book)] as const] : [];
  })), [shelf.map((o) => `${o.key}${o.fours.length}`).join(), steps.map((b) => `${b.title}${b.made}`).join()]);
  /** 这个键（开局、四或者打点）下面能勾新手必学的 */
  const under = (key: string): StarterEntry[] => {
    const own = links.get(key.split('/')[0]!);
    return own ? [...own].flatMap(([k, e]) => ((k === key || k.startsWith(`${key}/`)) && e.state !== 'none' ? [e] : [])) : [];
  };
  const pick = (list: readonly StarterEntry[], ids: readonly string[], on: boolean) => {
    const had = list.filter((e) => picks.has(e.id)).map((e) => e.id);
    if (!on && had.some((id) => !ids.includes(id)) && !confirm('这里面单独勾过别的打点，关掉会一起去掉。关吗？')) return;
    const drop = new Set(list.map((e) => e.id));
    onPicks(on ? [...new Set([...starterPicks, ...ids])] : starterPicks.filter((id) => !drop.has(id)));
  };
  /** 新手必学的开关：该勾的都勾上了才算开，只勾了一部分时再点就补齐；one 是单个打点，其余的打开时只勾一打 */
  const starter = (name: string, list: readonly StarterEntry[], one = false) => {
    const ids = one ? list.map((e) => e.id) : firstPicks(list);
    const n = list.filter((e) => picks.has(e.id)).length;
    const on = n > 0 && ids.every((id) => picks.has(id));
    return (
      <span class="adm-branch-new">
        {n || ids.length ? <Toggle on={on} label={`${name} 新手必学`} onChange={(v) => pick(list, ids, v)} /> : null}
        <span class="adm-hint">{n || ids.length ? (one ? '' : n ? `${on ? '' : '只开了 '}${n} 个打点` : '') : list.length ? '没有必胜的一打' : '没有能学的'}</span>
      </span>
    );
  };
  const own = (key: string) => Object.keys(states).filter((k) => k.startsWith(`${key}/`)).length;
  const row = (key: string, name: string, extra: preact.ComponentChildren, open?: () => void, drag?: preact.ComponentChildren, label: preact.ComponentChildren = name) => (
    <div class="adm-branch" key={key} data-sort-row={drag ? '' : undefined}>
      {drag}
      {open ? <button type="button" class="adm-branch-name" onClick={open}><b>{label} ›</b>{extra}</button> : <span class="adm-branch-name"><b>{label}</b>{extra}</span>}
      <Seg name={name} now={shelfState(states, key)} onChange={(s) => onChange(changeShelf(states, key, s))} />
      {starter(name, under(key), key.split('/').length === 3)}
    </div>
  );
  const single = (key: string) => (own(key) ? `　下面有 ${own(key)} 个单独选过` : '');
  const head = <div class="adm-branch adm-branch-head"><span class="adm-branch-name" /><span class="adm-seg">棋谱学习</span><span class="adm-branch-new">新手必学</span></div>;
  const note = '「棋谱学习」选完要点「发布」，玩家才看得到；「新手必学」一点就生效。下面一级没单独选的，跟着上一级。点名字进去，可以单独选某个白 4、某个打点。';

  const o = at && shelf.find((x) => x.key === at.o);
  if (!o) {
    const same = shelf.every((x) => shelfState(states, x.key) === shelfState(states, shelf[0]!.key));
    return (
      <Card title="棋谱" right={publish} note={note}>
        {!shelf.length ? <p class="adm-hint">还没有开局库，先到「规则与开局 → 打点和结论」传一份。</p> : (
          <div class="adm-branch-list">
            {head}
            <div class="adm-branch">
              <span class="adm-branch-name"><b>全部开局</b><span class="adm-hint">传了 {steps.length} 个开局的谱</span></span>
              <Seg name="全部开局" now={same ? shelfState(states, shelf[0]!.key) : null} onChange={(s) => onChange(shelf.reduce((all, x) => changeShelf(all, x.key, s), states))} />
              {starter('全部开局', shelf.flatMap((x) => under(x.key)))}
            </div>
            {shelf.map((x, i) => {
              const book = steps.find((b) => b.title === x.title);
              return row(x.key, x.title, <span class="adm-hint">{book ? `有谱 ${(book.bytes / 1e6).toFixed(0)} MB　${fmtTime(book.made)}` : x.id ? '有旧格式的谱' : '还没传谱，开放了也只写「敬请期待」'}{skeleton.includes(x.key) ? '　改过骨架' : ''}{single(x.key)}</span>, () => setAt({ o: x.key }), (
                <DragHandle index={i} label={x.title} onMove={(a, b) => {
                  const keys = shelf.map((y) => y.key);
                  moveItem(keys, a, b);
                  onOrder(keys);
                }} />
              ));
            })}
          </div>
        )}
      </Card>
    );
  }
  const f = at.f ? o.fours.find((x) => x.key === at.f) : null;
  if (!f) {
    return (
      <Card title={o.title} right={<span class="adm-chips"><button type="button" class="adm-btn" onClick={() => setAt(null)}>‹ 全部开局</button>{publish}</span>} note={note}>
        <div class="adm-branch-list">
          {head}
          {row(o.key, '整个开局', null)}
          {skeleton.includes(o.key) ? <button type="button" class="adm-btn" onClick={() => confirm(`${o.title}的骨架换回漱星阁的？传上来的四和打点会去掉`) && onReset(o.key)}>换回漱星阁的骨架</button> : null}
          {o.fours.map((x) => {
            const n = (v: keyof typeof VERDICT) => x.points.filter((p) => p.verdict === v).length;
            const spot = toCoord(x.at);
            return row(x.key, x.name === spot ? spot : `${x.name} ${spot}`, <span class="adm-hint">胜 {n('win')} · 平 {n('balance')} · 负 {n('lose')}{single(x.key)}</span>, () => setAt({ o: o.key, f: x.key }));
          })}
        </div>
      </Card>
    );
  }
  const stones = [...o.stones, f.at].map((p, i) => ({ ...p, stone: i % 2 ? ('white' as const) : ('black' as const) }));
  return (
    <Card title={`${o.title} · ${f.name}`} right={<span class="adm-chips"><button type="button" class="adm-btn" onClick={() => setAt({ o: o.key })}>‹ {o.title}</button>{publish}</span>} note={note}>
      <div class="adm-branch-body">
        <div class="adm-branch-board">
          <Board stones={stones} showNumbers labels={f.points.map((p) => ({ ...p.at, text: rankText(p), tone: VERDICT[p.verdict][1] }))} />
        </div>
        <div class="adm-branch-list">
          {head}
          {row(f.key, '整个白 4', null)}
          {[...f.points].sort((a, b) => rankOrder(a) - rankOrder(b)).map((p) => row(p.key, `${p.rank ? `${rankText(p)} 打` : '其他'} ${toCoord(p.at)}`, null, undefined, undefined, <>{p.rank ? `${rankText(p)} 打` : '其他'} {toCoord(p.at)} <span class={`adm-verdict ${VERDICT[p.verdict][1]}`}>{p.grade ?? VERDICT[p.verdict][0]}</span></>))}
        </div>
      </div>
    </Card>
  );
}
