import { useMemo, useState } from 'preact/hooks';
import { shelfState, sortShelf, STARTER_NAME, starterSub, toCoord, type LearnAdmin, type ShelfState, type ShelfStates, type ShelfText } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { Card } from './kit.tsx';
import { Seg, STATES } from './ShelfPicker.tsx';
import { TextFields } from './TextFields.tsx';
import { changeStarter, starterLinks, starterRows, starterState, type StarterRow } from './starterLinks.ts';

const NAME = Object.fromEntries(STATES) as Record<ShelfState, string>;

type Props = Pick<LearnAdmin, 'shelf' | 'steps'> & {
  picks: readonly string[];
  states: ShelfStates;
  /** 发布按钮，和上传那里的是同一个 */
  publish: preact.ComponentChildren;
  onChange: (s: ShelfStates, picks: string[]) => void;
  /** 开局的顺序（开局的键） */
  order: readonly string[];
  onOrder: (order: string[]) => void;
  text: ShelfText;
  onText: (t: ShelfText) => void;
};

/** 新手必学：一个开局一行，点开是它的白 4，每个白 4 一个打点。改哪一行，完整棋谱里那几个打点跟着变 */
export function StarterCard({ shelf, steps, picks, states, publish, onChange, order, onOrder, text, onText }: Props) {
  const [open, setOpen] = useState('');
  const links = useMemo(() => sortShelf(shelf, order).flatMap((o) => {
    const book = steps.find((b) => b.title === o.title);
    return book ? [{ o, links: starterLinks(o, book) }] : [];
  }), [shelf, steps, order]);
  const on = new Set(picks);
  const list = links.map((x) => ({ ...x, rows: starterRows(x.links, on) })).filter((x) => x.rows.length);
  if (!list.length) return null;

  const statesOf = (rows: readonly StarterRow[]) => rows.flatMap((r) => r.points.map((p) => starterState(states, on, p)));
  const seg = (name: string, rows: readonly StarterRow[]) => {
    const now = new Set(statesOf(rows));
    return <Seg name={`${name} 新手必学`} now={now.size === 1 ? [...now][0]! : null} onChange={(s) => {
      const next = changeStarter(states, picks, rows, s);
      onChange(next.states, next.picks);
    }} />;
  };
  /** 白 4 状态不一样时写各有几个 */
  const count = (rows: readonly StarterRow[]) => {
    const all = rows.map((r) => statesOf([r])[0]!);
    const each = STATES.flatMap(([s, label]) => (all.includes(s) ? [`${label} ${all.filter((x) => x === s).length}`] : []));
    return each.length > 1 ? `　${each.join(' · ')}` : '';
  };
  /** 新手必学和完整棋谱不一样的，说一声 */
  const differs = (r: StarterRow) => {
    const p = r.points.find((x) => starterState(states, on, x) !== shelfState(states, x.key));
    return p ? `　完整棋谱里现在是「${NAME[shelfState(states, p.key)]}」` : '';
  };
  const all = list.flatMap((x) => x.rows);
  return (
    <Card title="新手必学" right={publish} note="名字和描述是玩家看到的，不填就用灰字那句。每个白 4 只有一个打点。改一行，完整棋谱里对应的打点跟着变；点开局名字，可以单独改某个白 4。按住 ≡ 拖动排序，只影响新手必学。改完点「发布」，玩家才看得到。">
      <TextFields empty={{ name: STARTER_NAME, sub: starterSub(list.filter((x) => statesOf(x.rows).some((s) => s !== 'hide')).length) }} text={text} onText={onText} />
      <div class="adm-branch-list">
        <div class="adm-branch">
          <span class="adm-branch-name"><b>全部开局</b><span class="adm-hint">{list.length} 个开局，{all.length} 个白 4{count(all)}</span></span>
          {seg('全部开局', all)}
        </div>
        {list.map(({ o, rows }, i) => (
          <div key={o.key} data-sort-row>
            <div class="adm-branch">
              <DragHandle index={i} label={o.title} onMove={(a, b) => {
                const keys = list.map((x) => x.o.key);
                moveItem(keys, a, b);
                onOrder(keys);
              }} />
              <button type="button" class="adm-branch-name" aria-expanded={open === o.key} onClick={() => setOpen(open === o.key ? '' : o.key)}>
                <b>{o.title} {open === o.key ? '▾' : '›'}</b><span class="adm-hint">{rows.length} 个白 4{count(rows)}</span>
              </button>
              {seg(o.title, rows)}
            </div>
            {open === o.key ? rows.map((r) => {
              const at = toCoord(r.at4);
              return (
                <div class="adm-branch adm-branch-sub" key={r.points[0]!.key}>
                  <span class="adm-branch-name"><b>{r.w4 === at ? at : `${r.w4} ${at}`}</b><span class="adm-hint">打点 {r.points.map(({ entry: e }) => `${toCoord(e.at5)}${e.rank === 1 ? '' : `（${e.rank} 打）`}`).join('、')}{differs(r)}</span></span>
                  {seg(`${o.title} ${r.w4}`, [r])}
                </div>
              );
            }) : null}
          </div>
        ))}
      </div>
    </Card>
  );
}
