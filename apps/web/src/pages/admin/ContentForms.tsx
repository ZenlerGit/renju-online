import { BOT_LEVELS, BOT_LEVEL_NAMES, DEFAULT_SITE_CONFIG, GIF_LIMITS, MINIGAME_ENTRIES, PRACTICE_ENTRIES, WEB_FEATURES, type GifSegment, type MinigameEntry, type SiteConfig, type WebFeature } from '@renju/core';
import { Card, Field, Num, Switch, type FormProps } from './kit.tsx';

/** 一排能多选的按钮 */
function PickMany<T extends string | number>({ items, picked, onToggle }: { items: [T, string][]; picked: (id: T) => boolean; onToggle: (id: T) => void }) {
  return (
    <div class="adm-chips">
      {items.map(([id, name]) => (
        <button key={id} type="button" class={`adm-chip${picked(id) ? ' on' : ''}`} aria-pressed={picked(id)} onClick={() => onToggle(id)}>{name}</button>
      ))}
    </div>
  );
}
const toggled = <T,>(all: readonly T[], now: readonly T[], id: T): T[] => all.filter((x) => (x === id ? !now.includes(id) : now.includes(x)));

/** 功能开关：网页版入口、微信小游戏 */
export function FeaturesForm({ c, set }: FormProps) {
  return (
    <>
      <Card title="网页版" note="关掉的入口不显示，已打开的页面刷新后生效。">
        <div class="adm-form">
          {(Object.keys(WEB_FEATURES) as WebFeature[]).filter((k) => !PRACTICE_ENTRIES.includes(k)).map((k) => (
            <Switch key={k} label={WEB_FEATURES[k]} on={c.web.features[k]} onChange={(v) => set((x) => (x.web.features[k] = v))} />
          ))}
        </div>
      </Card>
      <Card title="测试站" note="开了，网页和 App 左上角都显示「测试」角标；正式站保持关。">
        <div class="adm-form">
          <Switch label="显示测试角标" on={c.testBadge} onChange={(v) => set((x) => (x.testBadge = v))} />
        </div>
      </Card>
      <Card title="安卓 App" note="旧版 App 打开时，版本号低于这里的就弹不能关的「请更新」。0 = 不强制。">
        <div class="adm-form">
          <Num label="最低版本号" value={c.app.minVersion} lo={0} hi={99999} onChange={(v) => set((x) => (x.app.minVersion = v))} />
        </div>
      </Card>
      <Card title="微信小游戏" note="只影响小游戏，网页版不受影响。">
        <div class="adm-form">
          <Field label="首页入口" wide group>
            <PickMany<MinigameEntry> items={(Object.keys(MINIGAME_ENTRIES) as MinigameEntry[]).map((k) => [k, MINIGAME_ENTRIES[k]])} picked={(k) => c.minigame.entries[k]} onToggle={(k) => set((x) => (x.minigame.entries[k] = !x.minigame.entries[k]))} />
          </Field>
          <Field label="小游戏可选规则" wide group>
            <PickMany items={c.rules.map((r) => [r.key, r.name])} picked={(k) => c.minigame.rules.includes(k)} onToggle={(k) => set((x) => (x.minigame.rules = toggled(x.rules.map((r) => r.key), x.minigame.rules, k)))} />
          </Field>
          <Field label="小游戏机器人难度" wide group>
            <PickMany items={BOT_LEVELS.map((lv) => [lv, BOT_LEVEL_NAMES[lv]])} picked={(lv) => c.minigame.botLevels.includes(lv)} onToggle={(lv) => set((x) => (x.minigame.botLevels = toggled(BOT_LEVELS, x.minigame.botLevels, lv)))} />
          </Field>
        </div>
      </Card>
    </>
  );
}

const ALL_POSTERS = DEFAULT_SITE_CONFIG.options.posterThemes;
export function PosterCard({ c, set }: FormProps) {
  const on = c.options.posterThemes;
  return (
    <Card title="邀请海报" note={on.length ? '玩家分享房间时能选的海报样式。' : '一个都没选，邀请里不显示海报。'}>
      <PickMany items={ALL_POSTERS.map((t) => [t, t])} picked={(t) => on.includes(t)} onToggle={(t) => set((x) => (x.options.posterThemes = toggled(ALL_POSTERS, x.options.posterThemes, t)))} />
    </Card>
  );
}

const PUZZLE_LIMITS: [keyof SiteConfig['customPuzzle'], string, number, number, string, string?][] = [
  ['perDay', '每人每天最多出几道', 0, 100, '道'],
  ['titleMax', '标题最多几个字', 1, 40, '字'],
  ['noteMax', '描述最多几个字', 1, 200, '字'],
  ['triesPerPuzzle', '每题每人最多答几次', 1, 20, '次'],
  ['maxMoves', '答案和批改最多几手', 1, 100, '手'],
  ['cleanupEveryDays', '每隔几天清理一次', 0, 365, '天', '0 是不清理'],
  ['cleanupOlderThanDays', '清理发布超过几天的题', 0, 3650, '天', '0 是不清理'],
];
export function PuzzleLimitsCard({ c, set }: FormProps) {
  return (
    <Card title="上限和清理" note="清理只是下架，不删题；下架的题出题人只能删。">
      <div class="adm-form">
        {PUZZLE_LIMITS.map(([k, label, lo, hi, unit, hint]) => (
          <Field key={k} label={label} hint={hint}>
            <Num label={label} value={c.customPuzzle[k]} lo={lo} hi={hi} unit={unit} onChange={(v) => set((x) => (x.customPuzzle[k] = v))} />
          </Field>
        ))}
      </div>
    </Card>
  );
}

export function GifTimingCard({ c, set }: FormProps) {
  const segs = c.gif.segments;
  const edit = (fn: (g: GifSegment[]) => void) => set((x) => fn(x.gif.segments));
  return (
    <Card title="整盘动图" note="每一帧停多久。前面的段管到第几手为止，最后一段管剩下的所有手。">
      <div class="adm-form">
        {segs.map((s, i) => (
          <Field key={i} label={`第 ${i + 1} 段`}>
            <div class="row">
              {s.upTo === null ? <span class="small">之后的所有手</span> : <Num label="到第几手" value={s.upTo} lo={GIF_LIMITS.upTo[0]} hi={GIF_LIMITS.upTo[1]} unit="手" onChange={(v) => edit((g) => (g[i]!.upTo = v))} />}
              <Num label="每帧停留" value={s.ms} lo={GIF_LIMITS.ms[0]} hi={GIF_LIMITS.ms[1]} unit="毫秒" onChange={(v) => edit((g) => (g[i]!.ms = v))} />
              {segs.length > 1 ? <button type="button" class="btn btn-sm" onClick={() => edit((g) => void g.splice(i, 1))}>删除</button> : null}
            </div>
          </Field>
        ))}
        {segs.length < GIF_LIMITS.segments ? (
          <button type="button" class="btn btn-sm" onClick={() => edit((g) => void g.splice(g.length - 1, 0, { upTo: Math.min(GIF_LIMITS.upTo[1], (g[g.length - 2]?.upTo ?? 0) + 10), ms: 500 }))}>
            加一段
          </button>
        ) : null}
        <Field label="整盘摆完停留" hint="最后一帧停这么久再循环">
          <Num label="整盘摆完停留" value={c.gif.endMs} lo={GIF_LIMITS.endMs[0]} hi={GIF_LIMITS.endMs[1]} unit="毫秒" onChange={(v) => set((x) => (x.gif.endMs = v))} />
        </Field>
      </div>
    </Card>
  );
}
