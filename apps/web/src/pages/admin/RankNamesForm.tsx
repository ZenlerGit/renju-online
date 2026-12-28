import { useState } from 'preact/hooks';
import { LADDERS, RANK_NAME_MAX, RANK_SETS, rankNames, type Ladder, type RankNameConfig, type RankSetId } from '@renju/core';
import { Versus } from '../../match/parts.tsx';
import { Card, Field, Select, type FormProps } from './kit.tsx';

const SETS = Object.keys(RANK_SETS) as RankSetId[];
const ALL = Object.keys(LADDERS) as Ladder[];

/** 后台「段位名字」：选一套、看效果、改单个名字 */
export function RankNamesForm({ c, set }: FormProps) {
  const n = c.rankNames;
  return (
    <>
      <Card title="用哪套" note="名字跟在段位后面。点一套，下面马上能看效果，点「保存」才给玩家看。">
        <div class="adm-seg" role="group" aria-label="用哪套">
          {[...SETS, 'off' as const].map((id) => (
            <button key={id} type="button" class={n.set === id ? 'on' : ''} aria-pressed={n.set === id} onClick={() => set((x) => (x.rankNames.set = id))}>{id === 'off' ? '不用名字' : RANK_SETS[id].name}</button>
          ))}
        </div>
      </Card>
      <Preview n={n} />
      <Card title="全部名字" note={n.set === 'off' ? '选一套以后可以改单个名字。' : `正在用「${RANK_SETS[n.set].name}」，这一列能改，最多 ${RANK_NAME_MAX} 个字，清空就用回原来的。`}>
        {ALL.map((ladder) => <Names key={ladder} ladder={ladder} n={n} set={set} />)}
      </Card>
    </>
  );
}

function Names({ ladder, n, set }: { ladder: Ladder; n: RankNameConfig; set: FormProps['set'] }) {
  const { name, ranks } = LADDERS[ladder];
  const names = SETS.map((id) => rankNames(ladder, { ...n, set: id }));
  return (
    <div class="adm-fair">
      <table class="adm-match-stats adm-rank-names">
        <thead><tr><th>{name}</th>{SETS.map((id) => <th key={id} class={n.set === id ? 'on' : ''}>{RANK_SETS[id].name}</th>)}</tr></thead>
        <tbody>
          {ranks.map((rank, i) => (
            <tr key={rank}>
              <th>{rank}</th>
              {SETS.map((id, k) => (
                <td key={id} class={n.set === id ? 'on' : ''}>
                  {n.set === id ? (
                    <input class="adm-input" aria-label={`${rank}的名字`} maxLength={RANK_NAME_MAX} placeholder={RANK_SETS[id][ladder][i]} value={n.custom[id]?.[rank] ?? RANK_SETS[id][ladder][i]} onInput={(e) => {
                      const v = e.currentTarget.value;
                      set((x) => ((x.rankNames.custom[id] ??= {})[rank] = v));
                    }} />
                  ) : names[k]![i]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 玩家看到的样子：排位页、对阵、升段 */
function Preview({ n }: { n: RankNameConfig }) {
  const [at, setAt] = useState('grade 6');
  const [ladder, i] = at.split(' ') as [Ladder, string];
  const names = rankNames(ladder, n);
  const text = (k: number) => [LADDERS[ladder].ranks[k], names[k]].filter(Boolean).join(' · ');
  const mine = text(+i);
  const low = text(Math.max(0, +i - 1));
  return (
    <Card title="看效果">
      <Field label="段位"><Select label="段位" value={at} options={ALL.flatMap((l) => LADDERS[l].ranks.map((r, k): [string, string] => [`${l} ${k}`, `${LADDERS[l].name}　${r}`]))} onChange={setAt} /></Field>
      <div class="adm-rank-look">
        <figure>
          <div class="mt-mine"><span class="mt-rank"><b>{mine}</b></span></div>
          <figcaption>排位页</figcaption>
        </figure>
        <figure>
          <div class="mt-dark"><Versus left={[{ name: '小明', rank: mine }]} right={[{ name: '阿强', rank: low }]}>{null}</Versus></div>
          <figcaption>对阵</figcaption>
        </figure>
        <figure>
          <div class="mt-change">{low === mine ? mine : `${low} → ${mine}`}</div>
          <figcaption>升段</figcaption>
        </figure>
      </div>
    </Card>
  );
}
