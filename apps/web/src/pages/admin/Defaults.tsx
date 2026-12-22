import { BOT_LEVELS, BOT_LEVEL_NAMES, MINIGAME_ENTRIES, WEB_FEATURES, type WebFeature, type MinigameEntry, DEFAULT_SITE_CONFIG, MAX_TEAM_SIZE, MAX_UNDO_LIMIT, type BotLevel, type SiteConfig, ruleGroupName, shortDuration, stepLabel, BOARD_SKINS, type BoardSkinId, VIEW_DEFAULT_SWITCHES, PREF_ITEMS, SIMPLE_TAB_NAME_MAX, simpleTabName } from '@renju/core';
import { DragHandle, moveItem } from '../../components/DragSort.tsx';
import { CHAT_MODES, ALL_POSTER_THEMES, secOpts, Toggle, Field, Select, range, NumChips, CUSTOM_PUZZLE_FIELDS, OrderedChips } from './shared.tsx';

/** 房间默认值、选项档位、历史分析、简易模式 */

/** 房间布局已升级为可视化拖拽编辑台（/debug/room），此处保留快捷入口避免与旧版 roomBar 混淆 */
export function RoomBarEditor(_props: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  return (
    <section class="adm-card adm-pad">
      <h2 class="adm-h2">房间布局</h2>
      <p class="adm-hint" style={{ margin: '0 0 12px' }}>
        房间按钮和元素布局已升级为可视化拖拽编辑台，打开时自动读取当前线上已发布的布局，保存后立即全站同步生效。
      </p>
      <a class="adm-btn adm-btn-primary" href="/debug/room" style={{ textDecoration: 'none', display: 'inline-block' }}>
        打开房间布局拖拽编辑器 →
      </a>
    </section>
  );
}

export function DefaultsForm({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const d = c.defaults;
  const enabled = c.rules.filter((r) => r.enabled);
  const sizes = range(1, c.options.maxTeamSize).map((n) => [n, `${n} 人`] as [number, string]);
  const withCurrent = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));
  const reset = () => {
    if (!confirm('把“默认设置”和机器人设置恢复成出厂值？（还没保存，点“保存”才生效）')) return;
    set((x) => {
      x.defaults = structuredClone(DEFAULT_SITE_CONFIG.defaults);
      x.bots = structuredClone(DEFAULT_SITE_CONFIG.bots);
      if (!x.rules.some((r) => r.key === x.defaults.ruleKey && r.enabled)) x.defaults.ruleKey = x.rules.find((r) => r.enabled)?.key ?? x.defaults.ruleKey;
    });
  };
  return (
    <div class="adm-stack">
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">建房默认值</h2>
        <div class="adm-form">
          <Field label="黑方人数">
            <Select label="黑方人数" value={d.teamSizes[0]} options={sizes} onChange={(v) => set((x) => (x.defaults.teamSizes[0] = v))} />
          </Field>
          <Field label="白方人数">
            <Select label="白方人数" value={d.teamSizes[1]} options={sizes} onChange={(v) => set((x) => (x.defaults.teamSizes[1] = v))} />
          </Field>
          <Field label="规则" hint="只能选已启用的规则">
            <Select
              label="默认规则"
              value={d.ruleKey}
              options={[...enabled.map((r) => [r.key, `${ruleGroupName(c, r.group)} · ${r.name}`] as [string, string]), ...(enabled.some((r) => r.key === d.ruleKey) ? [] : [[d.ruleKey, '（已停用，请换一个）'] as [string, string]])]}
              onChange={(v) => set((x) => (x.defaults.ruleKey = v))}
            />
          </Field>
          <Field label="房主先后手">
            <Select
              label="房主先后手"
              value={d.hostColor}
              options={[
                ['random', '随机'],
                ['black', '房主先手（执黑）'],
                ['white', '房主后手（执白）'],
              ]}
              onChange={(v) => set((x) => (x.defaults.hostColor = v))}
            />
          </Field>
          <Field label="局时">
            <Select label="局时" value={d.minutes} options={withCurrent(c.options.minutes, d.minutes).map((m) => [m, `${m} 分钟`])} onChange={(v) => set((x) => (x.defaults.minutes = v))} />
          </Field>
          <Field label="步时">
            <Select label="步时" value={d.moveSeconds} options={withCurrent(c.options.moveSeconds, d.moveSeconds).map((m) => [m, stepLabel(m)])} onChange={(v) => set((x) => (x.defaults.moveSeconds = v))} />
          </Field>
          <Field label="每步加秒">
            <Select
              label="每步加秒"
              value={d.incrementSeconds}
              options={withCurrent(c.options.incrementSeconds, d.incrementSeconds).map((m) => [m, m ? shortDuration(m) : '不加'])}
              onChange={(v) => set((x) => (x.defaults.incrementSeconds = v))}
            />
          </Field>
          <Field label="悔棋次数" hint="每队每局">
            <Select label="悔棋次数" value={d.undoLimit} options={range(0, c.options.maxUndo).map((n) => [n, n ? `${n} 次` : '不能悔棋'])} onChange={(v) => set((x) => (x.defaults.undoLimit = v))} />
          </Field>
          <Field label="聊天频道">
            <Select label="聊天频道" value={d.chatMode} options={CHAT_MODES} onChange={(v) => set((x) => (x.defaults.chatMode = v))} />
          </Field>
          <Field label="准备后倒计时" hint="全员准备后几秒开局，0 = 立即">
            <Select label="准备后倒计时" value={d.startCountdown} options={range(0, 30).map((n) => [n, n ? `${n} 秒` : '立即开局'])} onChange={(v) => set((x) => (x.defaults.startCountdown = v))} />
            <Select label="改规则投票时限" value={d.voteSeconds ?? 10} options={range(5, 60).filter((n) => n % 5 === 0).map((n) => [n, `${n} 秒（超时算不同意）`])} onChange={(v) => set((x) => (x.defaults.voteSeconds = v))} />
          </Field>
          <Field label="禁手点提示" hint="新用户默认打开">
            <Toggle on={d.forbiddenHints} label="禁手点提示默认打开" onChange={(v) => set((x) => (x.defaults.forbiddenHints = v))} />
          </Field>
          <Field label="显示手数" hint="房间棋盘默认显示手数；玩家在设置里改过就按他自己的">
            <Toggle on={d.showNumbers} label="默认显示手数" onChange={(v) => set((x) => (x.defaults.showNumbers = v))} />
          </Field>
          <Field label="显示棋盘坐标" hint="房间棋盘默认显示坐标；玩家改过就按他自己的">
            <Toggle on={d.showCoords} label="默认显示棋盘坐标" onChange={(v) => set((x) => (x.defaults.showCoords = v))} />
          </Field>
          <Field label="声音" hint="默认打开声音；玩家改过就按他自己的">
            <Toggle on={d.sound} label="默认打开声音" onChange={(v) => set((x) => (x.defaults.sound = v))} />
          </Field>
        </div>
      </section>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">玩家设置默认值</h2>
        <p class="adm-hint" style={{ margin: '0 0 10px' }}>玩家自己没改过的显示项按这里来；玩家在设置里改过就按他自己的。</p>
        <div class="adm-form">
          <Field label="棋盘皮肤">
            <Select<BoardSkinId>
              label="默认棋盘皮肤"
              value={d.view.skin}
              options={(Object.keys(BOARD_SKINS) as BoardSkinId[]).map((k) => [k, BOARD_SKINS[k]])}
              onChange={(v) => set((x) => (x.defaults.view.skin = v))}
            />
          </Field>
          {(Object.keys(VIEW_DEFAULT_SWITCHES) as (keyof typeof VIEW_DEFAULT_SWITCHES)[]).map((k) => (
            <Field key={k} label={VIEW_DEFAULT_SWITCHES[k]}>
              <Toggle on={d.view[k]} label={`默认${VIEW_DEFAULT_SWITCHES[k]}`} onChange={(v) => set((x) => (x.defaults.view[k] = v))} />
            </Field>
          ))}
        </div>
      </section>
      <RoomBarEditor c={c} set={set} />
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">机器人</h2>
        <div class="adm-form">
          <Field label="机器人每步最短时间（毫秒）" hint={`所有机器人都管：和真人下、赛博斗蛐蛐都算。算得再快也等到这个时间才落子，留给人看清（当前 ${(c.bots.minMoveMs / 1000).toFixed(1)} 秒，范围 300–30000）`}>
            <input
              type="number"
              class="adm-input"
              min={300}
              max={30000}
              step={100}
              aria-label="机器人每步最短时间（毫秒）"
              value={c.bots.minMoveMs}
              onInput={(e) => {
                const raw = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(raw)) set((x) => (x.bots.minMoveMs = Math.max(300, Math.min(30000, Math.round(raw)))));
              }}
            />
          </Field>
          <Field label="可选难度" wide group>
            <div class="adm-chips">
              {BOT_LEVELS.map((lv) => {
                const on = c.bots.levels.includes(lv);
                return (
                  <button
                    key={lv}
                    class={`adm-chip${on ? ' on' : ''}`}
                    aria-pressed={on}
                    onClick={() =>
                      set((x) => {
                        const next = on ? x.bots.levels.filter((l) => l !== lv) : [...x.bots.levels, lv];
                        x.bots.levels = BOT_LEVELS.filter((l) => next.includes(l));
                        if (!x.bots.levels.includes(x.bots.defaultLevel) && x.bots.levels.length) x.bots.defaultLevel = x.bots.levels[0]!;
                      })
                    }
                  >
                    {lv} · {BOT_LEVEL_NAMES[lv]}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="默认难度">
            <Select<BotLevel>
              label="机器人默认难度"
              value={c.bots.defaultLevel}
              options={c.bots.levels.map((lv) => [lv, `${lv} · ${BOT_LEVEL_NAMES[lv]}`])}
              onChange={(v) => set((x) => (x.bots.defaultLevel = v))}
            />
          </Field>
          <Field label="复盘局面分析" hint="关掉后复盘里不能让 AI 分析">
            <Toggle on={c.bots.analysis} label="复盘局面分析" onChange={(v) => set((x) => (x.bots.analysis = v))} />
          </Field>
          <Field label="复盘分析：服务器代算" hint="开：只能单线程的设备由服务器的引擎代算；关：一直在本机算">
            <Toggle on={c.bots.serverAssist.review} label="复盘分析：服务器代算" onChange={(v) => set((x) => (x.bots.serverAssist.review = v))} />
          </Field>
          <Field label="房间机器人：服务器代算" hint="开：只能单线程的设备替机器人算棋时，由服务器的引擎代算；关：一直在本机算">
            <Toggle on={c.bots.serverAssist.room} label="房间机器人：服务器代算" onChange={(v) => set((x) => (x.bots.serverAssist.room = v))} />
          </Field>
          <Field label="房间机器人：服务器代算前几手" hint="只在房间里没有任何多线程设备时有效：这一手之前由服务器算，之后交给设备本机算。0 表示不限手数，一直由服务器算">
            <input class="adm-input" type="number" min={0} max={225} value={c.bots.serverAssist.roomMoves ?? 0} onInput={(e) => set((x) => (x.bots.serverAssist.roomMoves = Math.min(225, Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0)))))} />
          </Field>
          {([4, 5] as const).map((lv) => (
            <Field key={lv} label={`${BOT_LEVEL_NAMES[lv]}：计算量（万步）/ 最长（秒）`} hint={lv === 4 ? '在房间里玩家的设备上算。步数一样，快慢手机下出的棋一样强；最长时间防止老手机卡住（到点用当前最好的一步）。最短时间看上面「机器人每步最短时间」' : undefined}>
              <span class="row" style={{ gap: '6px' }}>
                <input class="adm-input adm-input-xs" type="number" min={0.1} max={10000} step={0.5} aria-label={`${BOT_LEVEL_NAMES[lv]}计算量`} value={c.bots.strength[lv].nodes / 10_000} onInput={(e) => set((x) => (x.bots.strength[lv].nodes = Math.min(100_000_000, Math.max(1_000, Math.round((Number((e.target as HTMLInputElement).value) || 0.1) * 10_000)))))} />
                <input class="adm-input adm-input-xs" type="number" min={1} max={300} step={1} aria-label={`${BOT_LEVEL_NAMES[lv]}最长思考秒数`} value={c.bots.strength[lv].maxSeconds} onInput={(e) => set((x) => (x.bots.strength[lv].maxSeconds = Math.min(300, Math.max(1, Number((e.target as HTMLInputElement).value) || 1))))} />
              </span>
            </Field>
          ))}
          <Field label="复盘分析计算量（万步）" hint="在玩家自己的手机上算。200 万步：电脑约 20 秒，手机约 20–60 秒；步数一样，快慢手机算出的结果一样">
            <input class="adm-input" type="number" min={1} max={10000} step={10} value={Math.round(c.bots.analysisNodes / 10_000)} onInput={(e) => set((x) => (x.bots.analysisNodes = Math.min(10000, Math.max(1, Math.round(Number((e.target as HTMLInputElement).value) || 1))) * 10_000))} />
          </Field>
          <Field label="复盘分析最长时间（秒）" hint="老手机算不完时，到这个时间就用当前最好的结果">
            <input class="adm-input" type="number" min={5} max={600} value={c.bots.analysisMaxSeconds} onInput={(e) => set((x) => (x.bots.analysisMaxSeconds = Math.min(600, Math.max(5, Math.round(Number((e.target as HTMLInputElement).value) || 5)))))} />
          </Field>
          <Field label="复盘分析候选点数量" hint="1–5 个。设为 1 只找唯一最强点，同时间下会搜得更快、更深">
            <input class="adm-input" type="number" min={1} max={5} value={c.bots.analysisNbest ?? 3} onInput={(e) => set((x) => (x.bots.analysisNbest = Math.min(5, Math.max(1, Math.round(Number((e.target as HTMLInputElement).value) || 1)))))} />
          </Field>
          <Field label="引擎记忆表 · 多线程（MB）" hint="多线程版多半在电脑上。大一些深算更顺，点「多算一会儿」也接得上前面算过的；改了要等玩家刷新页面才生效">
            <input class="adm-input" type="number" min={16} max={1024} step={16} value={c.bots.engineMemoryMb.multi} onInput={(e) => set((x) => (x.bots.engineMemoryMb.multi = Math.min(1024, Math.max(16, Math.round(Number((e.target as HTMLInputElement).value) || 16)))))} />
          </Field>
          <Field label="引擎记忆表 · 单线程（MB）" hint="单线程版多半在手机上，给太大手机浏览器可能直接崩">
            <input class="adm-input" type="number" min={16} max={1024} step={16} value={c.bots.engineMemoryMb.single} onInput={(e) => set((x) => (x.bots.engineMemoryMb.single = Math.min(1024, Math.max(16, Math.round(Number((e.target as HTMLInputElement).value) || 16)))))} />
          </Field>
          <GameAnalysisFields c={c} set={set} />
        </div>
      </section>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">掉线与托管</h2>
        <p class="small muted">掉线的人头像上显示“掉线”和倒计时。托管只在本队有队友时才有；1 对 1 掉线照常超时判负，步时不限的房间按下面的「掉线判负」算。托管期间的悔棋、和棋由队友回应，机器人不回答。</p>
        <div class="adm-form">
          <Field label="没开局时掉线，回到观战席" hint="掉线马上取消准备；到时间还没回来就从座位上下来">
            <Select label="掉线回到观战席" value={c.away.seatSeconds} options={secOpts(c.away.seatSeconds)} onChange={(v) => set((x) => { x.away.seatSeconds = v; x.away.leaveSeconds = Math.max(x.away.leaveSeconds, v); })} />
          </Field>
          <Field label="掉线移出房间" hint="从掉线时算起；对局中的棋手不移出。移出后房间没解散的话，点链接还能回来">
            <Select label="掉线移出房间" value={c.away.leaveSeconds} options={secOpts(c.away.leaveSeconds).filter(([n]) => n >= c.away.seatSeconds)} onChange={(v) => set((x) => (x.away.leaveSeconds = v))} />
          </Field>
          <Field label="对局中掉线，机器人托管" hint="最多等这么久；轮到他走而步时更短时，快超时就托管">
            <Select label="掉线托管" value={c.away.autoSeconds} options={secOpts(c.away.autoSeconds)} onChange={(v) => set((x) => (x.away.autoSeconds = v))} />
          </Field>
          <Field label="步时不限的房间，掉线判负" hint="一队的真人都掉线这么久就判负（1 对 1 就是对手掉线）；有队友在线时照常托管">
            <Select label="掉线判负" value={c.away.unlimitedLoseSeconds} options={secOpts(c.away.unlimitedLoseSeconds)} onChange={(v) => set((x) => (x.away.unlimitedLoseSeconds = v))} />
          </Field>
          <Field label="掉线托管的难度">
            <Select label="掉线托管难度" value={c.away.autoLevel} options={BOT_LEVELS.map((lv) => [lv, `${lv} · ${BOT_LEVEL_NAMES[lv]}`])} onChange={(v) => set((x) => (x.away.autoLevel = v))} />
          </Field>
          <Field label="允许自己点“托管”">
            <Toggle on={c.away.manual} label="允许自己点托管" onChange={(v) => set((x) => (x.away.manual = v))} />
          </Field>
          <Field label="自己托管的难度">
            <Select label="自己托管难度" value={c.away.manualLevel} options={BOT_LEVELS.map((lv) => [lv, `${lv} · ${BOT_LEVEL_NAMES[lv]}`])} onChange={(v) => set((x) => (x.away.manualLevel = v))} />
          </Field>
          <Field label="高级托管（暂不对外）" hint="开了以后，对局中点“托管”可以选更强的机器人；以后接看广告 / 付费">
            <Toggle on={c.away.premium} label="高级托管" onChange={(v) => set((x) => (x.away.premium = v))} />
          </Field>
          <Field label="高级托管的难度">
            <Select label="高级托管难度" value={c.away.premiumLevel} options={BOT_LEVELS.map((lv) => [lv, `${lv} · ${BOT_LEVEL_NAMES[lv]}`])} onChange={(v) => set((x) => (x.away.premiumLevel = v))} />
          </Field>
        </div>
      </section>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">网页功能开关</h2>
        <p class="small muted">关掉的入口在网页版里不显示，保存后马上生效（已打开的页面刷新后生效）。</p>
        <div class="adm-form">
          {(Object.keys(WEB_FEATURES) as WebFeature[]).map((k) => (
            <Field key={k} label={WEB_FEATURES[k]}>
              <Toggle on={c.web.features[k]} label={WEB_FEATURES[k]} onChange={(v) => set((x) => (x.web.features[k] = v))} />
            </Field>
          ))}
        </div>
      </section>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">微信小游戏</h2>
        <p class="small muted">只影响小游戏，网页版不受影响。</p>
        <div class="adm-form">
          <Field label="首页入口" wide group>
            <div class="adm-chips">
              {(Object.keys(MINIGAME_ENTRIES) as MinigameEntry[]).map((k) => (
                <button key={k} class={`adm-chip${c.minigame.entries[k] ? ' on' : ''}`} aria-pressed={c.minigame.entries[k]} onClick={() => set((x) => {x.minigame.entries[k] = !x.minigame.entries[k];})}>
                  {MINIGAME_ENTRIES[k]}
                </button>
              ))}
            </div>
          </Field>
          <Field label="可选规则" wide group>
            <div class="adm-chips">
              {c.rules.map((r) => (
                <button key={r.key} class={`adm-chip${c.minigame.rules.includes(r.key) ? ' on' : ''}`} aria-pressed={c.minigame.rules.includes(r.key)} onClick={() => set((x) => {const has = x.minigame.rules.includes(r.key); x.minigame.rules = has ? x.minigame.rules.filter((k) => k !== r.key) : x.rules.filter((y) => y.key === r.key || x.minigame.rules.includes(y.key)).map((y) => y.key);})}>
                  {r.name}
                </button>
              ))}
            </div>
          </Field>
          <Field label="机器人难度" wide group>
            <div class="adm-chips">
              {BOT_LEVELS.map((lv) => (
                <button key={lv} class={`adm-chip${c.minigame.botLevels.includes(lv) ? ' on' : ''}`} aria-pressed={c.minigame.botLevels.includes(lv)} onClick={() => set((x) => {const has = x.minigame.botLevels.includes(lv); x.minigame.botLevels = BOT_LEVELS.filter((l) => (l === lv ? !has : x.minigame.botLevels.includes(l)));})}>
                  {`${lv} · ${BOT_LEVEL_NAMES[lv]}`}
                </button>
              ))}
            </div>
          </Field>
        </div>
      </section>
      <div>
        <button class="adm-btn adm-btn-danger" onClick={reset}>
          恢复出厂设置
        </button>
      </div>
    </div>
  );
}

export function OptionsForm({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const o = c.options;
  return (
    <div class="adm-stack">
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">时间档位</h2>
        <div class="adm-form">
          <NumChips label="局时" unit="分" values={o.minutes} lo={1} hi={999} used={c.defaults.minutes} onChange={(v) => set((x) => (x.options.minutes = v))} />
          <NumChips label="步时" unit="秒" seconds defaultUnit="min" zero="不限" values={o.moveSeconds} lo={5} hi={999} used={c.defaults.moveSeconds} onChange={(v) => set((x) => (x.options.moveSeconds = v))} />
          <NumChips label="每步加时" unit="秒" seconds defaultUnit="sec" values={o.incrementSeconds} lo={0} hi={999} used={c.defaults.incrementSeconds} onChange={(v) => set((x) => (x.options.incrementSeconds = v))} />
        </div>
      </section>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">上限</h2>
        <div class="adm-form">
          <Field label="每队人数上限" hint="建房和房间设置里人数最多能选到几">
            <Select
              label="每队人数上限"
              value={o.maxTeamSize}
              options={range(1, MAX_TEAM_SIZE).map((n) => [n, `${n} 人`])}
              onChange={(v) =>
                set((x) => {
                  x.options.maxTeamSize = v;
                  x.defaults.teamSizes = [Math.min(x.defaults.teamSizes[0], v), Math.min(x.defaults.teamSizes[1], v)];
                })
              }
            />
          </Field>
          <Field label="悔棋次数上限">
            <Select
              label="悔棋次数上限"
              value={o.maxUndo}
              options={range(0, MAX_UNDO_LIMIT).map((n) => [n, n ? `${n} 次` : '不能悔棋'])}
              onChange={(v) =>
                set((x) => {
                  x.options.maxUndo = v;
                  x.defaults.undoLimit = Math.min(x.defaults.undoLimit, v);
                })
              }
            />
          </Field>
          <Field label="房间闲置解散" hint="这么久没有真人操作（机器人不算）就解散，解散前 3 分钟提醒；0 表示不解散">
            <Select
              label="房间闲置解散"
              value={o.roomIdleMinutes ?? 60}
              options={[0, 10, 20, 30, 45, 60, 90, 120, 180, 240, 360].map((n) => [n, n ? `${n} 分钟` : '不解散'])}
              onChange={(v) => set((x) => (x.options.roomIdleMinutes = v))}
            />
          </Field>
        </div>
      </section>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">自己出题</h2>
        <p class="small muted">清理只是下架，不删题，出题人能重新发布；两个清理天数都大于 0 才会清理。</p>
        <div class="adm-form">
          {CUSTOM_PUZZLE_FIELDS.map(([k, label, lo, hi]) => (
            <Field key={k} label={label} hint={`${lo}–${hi}`}>
              <input class="adm-input" type="number" min={lo} max={hi} value={c.customPuzzle[k]} onInput={(e) => set((x) => (x.customPuzzle[k] = Math.min(hi, Math.max(lo, Math.round(Number(e.currentTarget.value) || 0)))))} />
            </Field>
          ))}
        </div>
      </section>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">邀请海报样式</h2>
        <div class="adm-chips">
          {ALL_POSTER_THEMES.map((t) => {
            const on = o.posterThemes.includes(t);
            return (
              <button
                key={t}
                class={`adm-chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() =>
                  set((x) => {
                    const next = on ? x.options.posterThemes.filter((v) => v !== t) : [...x.options.posterThemes, t];
                    x.options.posterThemes = ALL_POSTER_THEMES.filter((v) => next.includes(v));
                  })
                }
              >
                {t}
              </button>
            );
          })}
        </div>
        {o.posterThemes.length === 0 ? <p class="adm-warn">一个都没选时，邀请里不显示海报。</p> : null}
      </section>
    </div>
  );
}

/** 历史对局整盘分析：计算量和分级门槛 */
export function GameAnalysisFields({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const g = c.bots.gameAnalysis;
  const num = (e: Event, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number((e.target as HTMLInputElement).value) || lo)));
  const pct = (key: 'mistake' | 'dubious' | 'goodGap', label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <input class="adm-input" type="number" min={1} max={99} value={Math.round(g[key] * 100)} onInput={(e) => set((x) => (x.bots.gameAnalysis[key] = num(e, 1, 99) / 100))} />
    </Field>
  );
  return (
    <>
      <Field label="整盘分析：每手快扫（万步）" hint="历史对局里点“整盘分析”，每个局面先快扫一遍。10 万步：电脑约 1 秒，手机约 1–3 秒">
        <input class="adm-input" type="number" min={1} max={1000} value={Math.round(g.scanNodes / 10_000)} onInput={(e) => set((x) => (x.bots.gameAnalysis.scanNodes = num(e, 1, 1000) * 10_000))} />
      </Field>
      <Field label="整盘分析：每手最长（秒）" hint="老手机快扫一个局面最多算这么久">
        <input class="adm-input" type="number" min={1} max={120} value={g.scanMaxSeconds} onInput={(e) => set((x) => (x.bots.gameAnalysis.scanMaxSeconds = num(e, 1, 120)))} />
      </Field>
      <Field label="整盘分析：关键手深算（万步）" hint="挑出的关键手再算一遍，给出“AI 变化”">
        <input class="adm-input" type="number" min={1} max={10000} value={Math.round(g.deepNodes / 10_000)} onInput={(e) => set((x) => (x.bots.gameAnalysis.deepNodes = num(e, 1, 10000) * 10_000))} />
      </Field>
      <Field label="整盘分析：深算最长（秒）">
        <input class="adm-input" type="number" min={1} max={600} value={g.deepMaxSeconds} onInput={(e) => set((x) => (x.bots.gameAnalysis.deepMaxSeconds = num(e, 1, 600)))} />
      </Field>
      {pct('mistake', '失误门槛（%）', '这一手让胜率掉了这么多以上算失误')}
      {pct('dubious', '疑问手门槛（%）', '掉了这么多以上算疑问手（不能高于失误门槛）')}
      {pct('goodGap', '好手门槛（%）', '走了 AI 的最佳点，并且比第二好的点高出这么多，算好手')}
      <Field label="最多标几手关键手" hint="按影响大小只挑这么多手标出来">
        <input class="adm-input" type="number" min={1} max={10} value={g.keyMoves} onInput={(e) => set((x) => (x.bots.gameAnalysis.keyMoves = num(e, 1, 10)))} />
      </Field>
    </>
  );
}

/** 简易模式：三个开关、建房页签（人数和默认值）、能选的规则、每方时间档位；列表都能拖动排序 */
export function SimpleForm({ c, set }: { c: SiteConfig; set: (f: (c: SiteConfig) => void) => void }) {
  const s = c.simple;
  const d = s.defaults;
  const maxSize = Math.min(MAX_TEAM_SIZE, c.options.maxTeamSize);
  const freeSize = Array.from({ length: maxSize }, (_, i) => i + 1).find((n) => !s.tabs.some((t) => t.teamSize === n));
  const usedMin = s.tabs.map((t) => t.minutes);
  return (
    <div class="stack" style={{ gap: '16px' }}>
      <section class="adm-card adm-pad">
        <h2 class="adm-h2">简易模式</h2>
        <p class="small muted">简易模式是每个人自己的显示方式（存在本机），房间本身不分。简易模式建的房间一律无禁手、不加时；开局倒计时和投票时限按下面「房间默认值」。</p>
        <div class="adm-form">
          <Field label="新来的人默认用简易模式" hint="已经在首页切过模式的人按他自己选的">
            <Toggle on={s.defaultOn} label="默认简易模式" onChange={(v) => set((x) => (x.simple.defaultOn = v))} />
          </Field>
          <Field label="简易模式显示新手指引" hint="第一次进房间自动弹出的引导">
            <Toggle on={s.guide} label="简易模式新手指引" onChange={(v) => set((x) => (x.simple.guide = v))} />
          </Field>
        </div>
      </section>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">建房页签</h2>
        <p class="small muted">建房和换规则上面的页签（名字最多 {SIMPLE_TAB_NAME_MAX} 个字），每个是一种人数；按住 ≡ 拖动排序。默认时间要在下面的档位里。</p>
        <div class="adm-groups">
          {s.tabs.map((t, i) => (
            <div key={t.teamSize} class="adm-group-row" data-sort-row>
              <DragHandle index={i} onMove={(a, b) => set((x) => moveItem(x.simple.tabs, a, b))} label={t.name} />
              <input class="adm-input" style={{ width: '7em' }} aria-label="页签名字" maxLength={SIMPLE_TAB_NAME_MAX} value={t.name} onInput={(e) => set((x) => (x.simple.tabs[i]!.name = (e.currentTarget as HTMLInputElement).value))} />
              <Select label="人数" value={t.teamSize} options={Array.from({ length: maxSize }, (_, k) => k + 1).filter((n) => n === t.teamSize || !s.tabs.some((o) => o.teamSize === n)).map((n) => [n, `${n}v${n}`])} onChange={(v) => set((x) => (x.simple.tabs[i]!.teamSize = v))} />
              <span class="adm-hint">默认</span>
              <Select label="默认时间" value={t.minutes} options={s.minutes.map((m) => [m, `每方 ${m} 分`])} onChange={(v) => set((x) => (x.simple.tabs[i]!.minutes = v))} />
              <button class="adm-btn adm-btn-sm adm-btn-danger" disabled={s.tabs.length <= 1} onClick={() => set((x) => x.simple.tabs.splice(i, 1))}>
                删除
              </button>
            </div>
          ))}
        </div>
        <div class="adm-card-foot" style={{ padding: '10px 0 0' }}>
          <button class="adm-btn adm-btn-sm" disabled={freeSize === undefined || !s.minutes.length} onClick={() => set((x) => x.simple.tabs.push({ name: simpleTabName(freeSize!), teamSize: freeSize!, minutes: s.minutes[0]! }))}>
            加一个页签
          </button>
        </div>
      </section>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">时间档位</h2>
        <p class="small muted">建房、换规则里能选的档位，按住 ≡ 拖动排序；正在用作默认的不能删。</p>
        <OrderedChips label="每方局时" values={s.minutes} used={usedMin} show={(m) => `${m} 分钟`} lo={1} hi={999} unit="分钟" onChange={(v) => set((x) => (x.simple.minutes = v))} />
        <OrderedChips label="每步时间" values={s.moveSeconds} used={[d.moveSeconds]} show={stepLabel} lo={5} hi={999} unit="秒" zero onChange={(v) => set((x) => (x.simple.moveSeconds = v))} />
      </section>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">房间默认值</h2>
        <p class="small muted">简易模式建房时用这些；完整模式的默认设置不受影响。</p>
        <div class="adm-form">
          <Field label="每步时间">
            <Select label="默认每步时间" value={d.moveSeconds} options={s.moveSeconds.map((m) => [m, stepLabel(m)])} onChange={(v) => set((x) => (x.simple.defaults.moveSeconds = v))} />
          </Field>
          <Field label="房主执子">
            <Select label="默认房主执子" value={d.hostColor} options={[['black', '执黑'], ['white', '执白']]} onChange={(v) => set((x) => (x.simple.defaults.hostColor = v))} />
          </Field>
          <Field label="悔棋次数" hint="每局每队，0 = 不能悔棋">
            <Select label="默认悔棋次数" value={d.undoLimit} options={range(0, 9).map((n) => [n, `${n} 次`])} onChange={(v) => set((x) => (x.simple.defaults.undoLimit = v))} />
          </Field>
          <Field label="全员准备后几秒开局">
            <Select label="开局倒计时" value={d.startCountdown} options={range(0, 10).map((n) => [n, n ? `${n} 秒` : '立即'])} onChange={(v) => set((x) => (x.simple.defaults.startCountdown = v))} />
          </Field>
          <Field label="改规则投票时限">
            <Select label="投票时限" value={d.voteSeconds} options={[5, 10, 15, 20, 30, 60].map((n) => [n, `${n} 秒`])} onChange={(v) => set((x) => (x.simple.defaults.voteSeconds = v))} />
          </Field>
          <Field label="聊天模式">
            <Select label="默认聊天模式" value={d.chatMode} options={CHAT_MODES} onChange={(v) => set((x) => (x.simple.defaults.chatMode = v))} />
          </Field>
        </div>
      </section>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">设置菜单</h2>
        <p class="small muted">简易模式下右上角齿轮里显示哪些项（顺序和完整模式一样），以及每项的默认值。显示出来的，玩家改过就按玩家的；没显示的一律用这里的默认值。完整模式全部显示，默认值在「默认设置」。</p>
        <table class="adm-table">
          <thead>
            <tr><th>项</th><th>简易模式显示</th><th>默认值</th></tr>
          </thead>
          <tbody>
            {PREF_ITEMS.map((it) => {
              const shown = s.menu.show.includes(it.key);
              const k = it.key;
              return (
                <tr key={k}>
                  <td>{it.group === 'board' ? '棋盘与界面 › ' : it.group === 'fx' ? '特效与聊天 › ' : ''}{it.name}</td>
                  <td>
                    <Toggle on={shown} label={`简易模式显示${it.name}`} onChange={(v) => set((x) => (x.simple.menu.show = PREF_ITEMS.map((p) => p.key).filter((key) => (key === k ? v : x.simple.menu.show.includes(key)))))} />
                  </td>
                  <td>
                    {k === 'skin' ? (
                      <Select label="默认主题" value={s.menu.values.skin} options={(Object.keys(BOARD_SKINS) as BoardSkinId[]).map((id) => [id, BOARD_SKINS[id]])} onChange={(v) => set((x) => (x.simple.menu.values.skin = v))} />
                    ) : k === 'mode' || k === 'blocked' ? (
                      <span class="muted small">—</span>
                    ) : (
                      <Toggle on={s.menu.values[k]} label={`默认${it.name}`} onChange={(v) => set((x) => (x.simple.menu.values[k] = v))} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section class="adm-card adm-pad">
        <h2 class="adm-h2">简易模式的房间布局</h2>
        <p class="small muted">在房间布局调试台（/debug/room）点「改简易模式布局」，拖好后发布；没发布过用出厂布局。{s.roomLayout ? '现在用的是已发布的简易布局。' : '现在用的是出厂布局。'}</p>
      </section>
    </div>
  );
}
