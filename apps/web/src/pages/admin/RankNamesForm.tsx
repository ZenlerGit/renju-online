import { useState } from 'preact/hooks';
import { LADDERS, RANK_NAME_MAX, RANK_SETS, rankNames, type Ladder, type RankNameConfig, type RankSetId } from '@renju/core';
import { Versus } from '../../match/parts.tsx';
import { Card, Field, Select, type FormProps } from './kit.tsx';

const SETS = Object.keys(RANK_SETS) as RankSetId[];
const ALL = Object.keys(LADDERS) as Ladder[];

/** 后台「段位名字」：选一套、看效果、改大段名 */
export function RankNamesForm({ c, set }: FormProps) {
  const n = c.rankNames;
  const [ladder, setLadder] = useState<Ladder>('grade');
  return (
    <>
      <Card title="用哪套" note="点一套，下面马上能看效果，点「保存」才给玩家看。">
        <div class="adm-rank-sets" role="group" aria-label="用哪套">
          {[...SETS, 'off' as const].map((id) => (
            <button key={id} type="button" class={`adm-btn${n.set === id ? ' adm-btn-on' : ''}`} aria-pressed={n.set === id} onClick={() => set((x) => (x.rankNames.set = id))}>{id === 'off' ? '不用名字' : RANK_SETS[id].name}</button>
          ))}
        </div>
        <Field label="看哪个方案">
          <Select label="看哪个方案" value={ladder} options={ALL.map((l): [Ladder, string] => [l, `${LADDERS[l].name}（${LADDERS[l].steps.reduce((a: number, b) => a + b, 0)} 个段位）`])} onChange={setLadder} />
        </Field>
      </Card>
      {n.set === 'off' ? null : <Preview key={ladder} ladder={ladder} n={n} />}
      <Card title="大段名" note={n.set === 'off' ? '选一套以后可以改名字。' : `从上到下越来越强。正在用「${RANK_SETS[n.set].name}」，这一列能改，最多 ${RANK_NAME_MAX} 个字，清空就用回原来的。`}>
        <Names ladder={ladder} n={n} set={set} />
      </Card>
    </>
  );
}

function Names({ ladder, n, set }: { ladder: Ladder; n: RankNameConfig; set: FormProps['set'] }) {
  return (
    <div class="adm-fair">
      <table class="adm-match-stats adm-rank-names">
        <thead><tr><th />{SETS.map((id) => <th key={id} class={n.set === id ? 'on' : ''}>{RANK_SETS[id].name}</th>)}</tr></thead>
        <tbody>
          {LADDERS[ladder].steps.map((_, i) => (
            <tr key={i}>
              <th>{i + 1}</th>
              {SETS.map((id) => {
                const old = RANK_SETS[id][ladder][i]!;
                const mine = n.custom[id]?.[ladder]?.[i];
                return (
                  <td key={id} class={n.set === id ? 'on' : ''}>
                    {n.set === id ? (
                      <input class="adm-input" aria-label={`第 ${i + 1} 大段的名字`} maxLength={RANK_NAME_MAX} placeholder={old} value={mine || old} onChange={(e) => {
                        const v = e.currentTarget.value.trim();
                        e.currentTarget.value = v || old;
                        set((x) => (((x.rankNames.custom[id] ??= {})[ladder] ??= RANK_SETS[id][ladder].map(() => ''))[i] = v === old ? '' : v));
                      }} />
                    ) : mine || old}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 玩家看到的样子：从低到高的一整条，点一个看它在排位页、对阵、升段里的样子 */
function Preview({ ladder, n }: { ladder: Ladder; n: RankNameConfig }) {
  const names = rankNames(ladder, n).map((name) => (ladder === 'tier' ? `${name} 2星` : name));
  const [at, setAt] = useState(Math.floor(names.length / 2));
  const mine = names[at]!;
  const low = names[Math.max(0, at - 1)]!;
  return (
    <Card title="看效果" note="从左到右越来越强，点一个看它的样子。">
      <div class="adm-rank-line">
        {names.map((name, i) => (
          <button key={i} type="button" class={i === at ? 'on' : ''} aria-pressed={i === at} style={{ '--k': `${Math.round((i / (names.length - 1)) * 100)}%` }} onClick={() => setAt(i)}>{name}</button>
        ))}
      </div>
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
