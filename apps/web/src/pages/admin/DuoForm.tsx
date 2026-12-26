import { DUO_BAN_WHO, DUO_MODES, DUO_NAMES, DUO_NO_HEARTS, DUO_NO_STARS, DUO_POWERS, DUO_TEXT_GROUPS, DUO_TEXTS, MAX_BAN_ROUNDS, MAX_DUO_TEXT, type DuoBanWho, type DuoConfig, type DuoMode, type DuoNoHeart, type DuoNoStar, type DuoPower, type SiteConfig } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { Card, Field, Toggle } from './kit.tsx';

const DUO_FIELDS: ['minutes' | 'moveSeconds' | 'readySeconds' | 'fakes' | 'hearts', string, number, number][] = [
  ['minutes', '默认局时（分）', 1, 999],
  ['moveSeconds', '默认步时（秒），选点、猜点每一步', 5, 999],
  ['readySeconds', '棋盘遮罩倒计时（秒），到时间没点就当放弃；0 = 不遮', 0, 120],
  ['fakes', '机器人放几个干扰点', 1, 4],
  ['hearts', '连对几次得一个 🛡️', 2, 5],
];

/** 趣味 → 双人成棋：开放哪几种（拖动排序，就是建房第三层的顺序）、默认时间、干扰点和 ♥ 的个数，点错以后的禁点方案。跟着保存提交 */
export function DuoCard({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const move = (i: number, j: number) => set((x) => moveItem(x.duo.modes, i, j));
  const setOn = (m: DuoMode, on: boolean) => set((x) => (x.duo.modes = on ? [...x.duo.modes, m] : x.duo.modes.filter((v) => v !== m)));
  return (
    <section class="adm-card adm-pad">
      <h2 class="adm-h2">趣味玩法 · 双人成棋</h2>
      <p class="adm-hint">两人合下一方，一个选好点、一个猜，猜中才落子。开着的出现在建房「趣味玩法 → 双人成棋」里；都关掉，首页和建房里就都没有双人成棋。</p>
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
        <Field label="🛡️ 能干什么" hint="消除的禁点下回合才能下">
          <select class="adm-input" value={c.duo.power} onChange={(e) => set((x) => (x.duo.power = e.currentTarget.value as DuoPower))}>
            {Object.entries(DUO_POWERS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </select>
        </Field>
        <Field label="到时间没选好点" hint="两种都换对方走">
          <select class="adm-input" value={c.duo.noStar} onChange={(e) => set((x) => (x.duo.noStar = e.currentTarget.value as DuoNoStar))}>
            {Object.entries(DUO_NO_STARS).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
          </select>
        </Field>
      </div>
      <h3 class="adm-h2">猜中也不加 ♥</h3>
      <p class="adm-hint">打开的情况算太明显：照样落子，♥ 不加也不清零。</p>
      <div class="adm-stack">
        {(Object.entries(DUO_NO_HEARTS) as [DuoNoHeart, string][]).map(([k, name]) => (
          <div class="row" key={k}>
            <span class="grow">{name}</span>
            <Toggle on={c.duo.noHeart.includes(k)} label={`${name}，不加 ♥`} onChange={(v) => set((x) => (x.duo.noHeart = v ? [...x.duo.noHeart, k] : x.duo.noHeart.filter((o) => o !== k)))} />
          </div>
        ))}
      </div>
      <h3 class="adm-h2">禁点方案</h3>
      <p class="adm-hint">点错的位置变成禁点。选中的一套对之后新开的对局生效，正在下的不变。</p>
      <div class="adm-stack">
        {c.duo.schemes.map((s, i) => (
          <div class="row" key={s.id} data-sort-row style={{ flexWrap: 'wrap' }}>
            <DragHandle index={i} onMove={(from, to) => set((x) => moveItem(x.duo.schemes, from, to))} label={s.name} />
            <input type="radio" name="duo-scheme" aria-label={`用「${s.name}」`} checked={s.id === c.duo.scheme} onChange={() => set((x) => (x.duo.scheme = s.id))} />
            <input class="adm-input" style={{ flex: '1 1 160px' }} aria-label="方案名字" maxLength={20} value={s.name} onInput={(e) => set((x) => (x.duo.schemes[i]!.name = e.currentTarget.value))} />
            <select class="adm-input" aria-label="禁谁" value={s.who} onChange={(e) => set((x) => (x.duo.schemes[i]!.who = e.currentTarget.value as DuoBanWho))}>
              {Object.entries(DUO_BAN_WHO).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
            </select>
            <select class="adm-input" aria-label="禁几个回合" value={s.rounds} onChange={(e) => set((x) => (x.duo.schemes[i]!.rounds = Number(e.currentTarget.value)))}>
              {Array.from({ length: MAX_BAN_ROUNDS + 1 }, (_, n) => <option key={n} value={n}>{n ? `${n} 回合` : '整局'}</option>)}
            </select>
            <button class="btn btn-sm" disabled={s.id === c.duo.scheme} onClick={() => set((x) => (x.duo.schemes = x.duo.schemes.filter((v) => v.id !== s.id)))}>删除</button>
          </div>
        ))}
        <button class="btn btn-sm" onClick={() => set((x) => x.duo.schemes.push({ id: `s${Date.now().toString(36)}`, name: `方案 ${x.duo.schemes.length + 1}`, who: 'both', rounds: 0 }))}>加一套</button>
      </div>
    </section>
  );
}

/** 趣味 → 双人成棋的提示文案：按出现的地方分组，每条标着什么时候出现；改过的能单条恢复。跟着保存提交 */
export function DuoTextCard({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const { texts } = c.duo;
  return (
    <Card title="双人成棋 · 提示文案" note="{棋} 会换成黑棋或白棋，{对手棋} 是另一种；{回合}、{次数}、{对面} 也会自动换，不想要可以删掉。标着「可留空」的，清空就不显示。教程和第一次提示里，两边加 ** 是加粗。">
      {DUO_TEXT_GROUPS.map((g, i) => (
        <details key={g.name} class="duo-texts" open={i === 0}>
          <summary><b>{g.name}</b><span class="adm-hint">{g.hint}</span></summary>
          <div class="adm-form">
            {g.keys.map((k) => {
              const { when, text, blank } = DUO_TEXTS[k];
              const value = texts[k] ?? text;
              const props = {
                class: 'adm-input',
                maxLength: MAX_DUO_TEXT,
                value,
                placeholder: blank ? '不显示' : text,
                onInput: (e: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => {
                  const v = e.currentTarget.value;
                  set((x) => void (x.duo.texts[k] = v));
                },
              };
              return (
                <div key={k} class={`adm-field${text.length > 24 ? ' wide' : ''}`}>
                  <span class="duo-text-top">
                    <label class="adm-label" for={`duo-text-${k}`}>{when}{blank ? '（可留空）' : ''}</label>
                    {value === text ? null : <button class="duo-text-reset" onClick={() => set((x) => void delete x.duo.texts[k])}>恢复默认</button>}
                  </span>
                  {text.length > 24 ? <textarea {...props} id={`duo-text-${k}`} class="adm-input adm-textarea" rows={2} /> : <input {...props} id={`duo-text-${k}`} />}
                </div>
              );
            })}
          </div>
        </details>
      ))}
    </Card>
  );
}
