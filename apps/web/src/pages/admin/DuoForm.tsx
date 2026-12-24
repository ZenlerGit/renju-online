import { DUO_MODES, DUO_NAMES, type DuoConfig, type DuoMode, type SiteConfig } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { Field, Toggle } from './kit.tsx';

const DUO_FIELDS: [Exclude<keyof DuoConfig, 'modes'>, string, number, number][] = [
  ['minutes', '默认局时（分）', 1, 999],
  ['moveSeconds', '默认步时（秒），放点、猜点每一步', 5, 999],
  ['fakes', '机器人放几个假点', 1, 4],
  ['hearts', '几颗 ♥ 换一个 🛡️', 2, 5],
];

/** 趣味 → 双人成棋：开放哪几种（拖动排序，就是建房第三层的顺序）、默认时间、假点和 ♥ 的个数。跟着保存提交 */
export function DuoCard({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const move = (i: number, j: number) => set((x) => moveItem(x.duo.modes, i, j));
  const setOn = (m: DuoMode, on: boolean) => set((x) => (x.duo.modes = on ? [...x.duo.modes, m] : x.duo.modes.filter((v) => v !== m)));
  return (
    <section class="adm-card adm-pad">
      <h2 class="adm-h2">趣味玩法 · 双人成棋</h2>
      <p class="adm-hint">两人合下一方，一个放真点、一个猜。开着的出现在建房「趣味玩法 → 双人成棋」里；都关掉就没有双人成棋。</p>
      <div class="adm-stack">
        {c.duo.modes.map((m, i) => (
          <div class="row" key={m} data-sort-row>
            <DragHandle index={i} onMove={move} label={DUO_NAMES[m]} />
            <span class="grow">{DUO_NAMES[m]}</span>
            <Toggle on label={`开放${DUO_NAMES[m]}`} onChange={(v) => setOn(m, v)} />
          </div>
        ))}
        {DUO_MODES.filter((m) => !c.duo.modes.includes(m)).map((m) => (
          <div class="row" key={m}>
            <span class="grow">{DUO_NAMES[m]}</span>
            <Toggle on={false} label={`开放${DUO_NAMES[m]}`} onChange={(v) => setOn(m, v)} />
          </div>
        ))}
      </div>
      <div class="adm-form">
        {DUO_FIELDS.map(([k, label, lo, hi]) => (
          <Field key={k} label={label} hint={`${lo}–${hi}`}>
            <input
              class="adm-input"
              type="number"
              min={lo}
              max={hi}
              value={c.duo[k]}
              onInput={(e) => set((x) => (x.duo[k] = Math.min(hi, Math.round(Number(e.currentTarget.value) || 0))))}
              onBlur={() => set((x) => (x.duo[k] = Math.max(lo, x.duo[k])))}
            />
          </Field>
        ))}
      </div>
    </section>
  );
}
