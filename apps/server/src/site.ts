import { normalizePacks } from '@renju/core';
import {
  fixStartSfx,
  OPENING_GRADE_MAX,
  type OpeningGrade,
  BOT_LEVELS,
  CREATE_PRESET_MAX,
  CREATE_PRESET_NAME_MAX,
  type CreatePreset,
  DEFAULT_SITE_CONFIG,
  fixDuoConfig,
  normalizeEconomy,
  normalizeFair,
  normalizeMatch,
  MAX_CLOCK_VALUE,
  MAX_TEAM_SIZE,
  MAX_UNDO_LIMIT,
  MINIGAME_ENTRIES,
  FX_SWITCHES,
  type FxSwitch,
  MAX_QUICK_PHRASES,
  MAX_QUICK_PHRASE_LEN,
  VOICE_FILE_RE,
  type QuickPhrase,
  WEB_FEATURES,
  type WebFeature,
  OPENINGS,
  RULE_IDS,
  DEFAULT_RULE_GROUPS,
  DEFAULT_OPENING_METHODS,
  type OpeningMethodItem,
  COMMON_PHRASE_GROUP,
  type RuleGroupItem,
  type HumanProfile,
  defaultConfig,
  normalizeSiteConfig,
  normalizeHome,
  fixPickPresets,
  fixRoomBar,
  fixViewDefaults,
  fixSimpleConfig,
  fixEdgePoints,
  RULES_VERSION,
  type GameConfig,
  type OpeningId,
  type RuleId,
  type RuleStep,
  type SiteConfig,
  type OpeningLabel,
  type SiteRule,
  type StepBoard,
  type MinigameEntry,
  normalizeSplash,
  normalizeGifTiming,
} from '@renju/core';
import type { Store } from './db.ts';

/**
 * 站点配置（管理后台改的东西）在服务端的读取、校验与“生效”。
 * 内存里保存当前一份，保存后立即替换；房间、建房、机器人都从 currentSite() 读。
 */

let current: SiteConfig = DEFAULT_SITE_CONFIG;
let currentVersion = 0;

export function currentSite(): SiteConfig {
  return current;
}

export function currentSiteVersion(): number {
  return currentVersion;
}

/** 启动时从数据库读出（没有就用出厂默认） */
export function loadSiteFromStore(store: Store): void {
  const row = store.getSiteConfig();
  current = row ? normalizeSiteConfig(row.json) : DEFAULT_SITE_CONFIG;
  currentVersion = row?.version ?? 0;
}

export function setCurrentSite(c: SiteConfig, version: number): void {
  current = c;
  currentVersion = version;
}

// ---------- 让配置生效 ----------

/** 新房间的默认设置（建房时房主没选的项用它） */
export function siteDefaultConfig(site: SiteConfig = current): GameConfig {
  const d = site.defaults;
  const rule = site.rules.find((r) => r.key === d.ruleKey && r.enabled) ?? site.rules.find((r) => r.enabled);
  const base = defaultConfig();
  return {
    ...base,
    teamSizes: [d.teamSizes[0], d.teamSizes[1]],
    rule: rule?.rule ?? base.rule,
    opening: rule?.opening ?? base.opening,
    firstTeam: d.hostColor === 'black' ? 0 : d.hostColor === 'white' ? 1 : Math.random() < 0.5 ? 0 : 1,
    clock: { gameSeconds: d.minutes * 60, moveSeconds: d.moveSeconds, incrementSeconds: d.incrementSeconds },
    chatMode: d.chatMode,
    undoLimit: d.undoLimit,
    autoStart: false,
  };
}

/** 这个规则 + 开局组合能不能用：有启用的站点规则对得上 */
export function isRuleComboEnabled(c: { rule: RuleId; opening: OpeningId; client?: 'web' | 'minigame' }, site: SiteConfig = current): boolean {
  // 网页版建的房间看“启用”，小游戏建的房间看小游戏的规则列表
  const on = (r: SiteRule) => (c.client === 'minigame' ? site.minigame.rules.includes(r.key) : r.enabled);
  return site.rules.some((r) => on(r) && r.opening === c.opening && r.rule === c.rule);
}

// ---------- 校验 ----------

export type SiteCheck = { ok: true; config: SiteConfig } | { ok: false; error: string };

const OPENING_IDS = OPENINGS.map((o) => o.id);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && [...v].length <= max;
const isCoord = (v: unknown) => isInt(v, -4, 4);

class Bad extends Error {}
function need(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Bad(msg);
}

function checkBoard(b: unknown, where: string): StepBoard {
  need(isObj(b), `${where}：棋盘格式不对`);
  const out: StepBoard = {};
  if (b.n !== undefined) {
    need(b.n === 7 || b.n === 9, `${where}：棋盘只能是 7 路或 9 路`);
    out.n = b.n;
  }
  if (b.stones !== undefined) {
    need(Array.isArray(b.stones) && b.stones.length <= 81, `${where}：棋子太多`);
    out.stones = b.stones.map((s) => {
      need(Array.isArray(s) && isCoord(s[0]) && isCoord(s[1]) && (s[2] === 'b' || s[2] === 'w'), `${where}：棋子坐标或颜色不对`);
      need(s[3] === undefined || s[3] === null || isStr(s[3], 3), `${where}：棋子上的字太长`);
      return s[3] == null ? [s[0], s[1], s[2]] : [s[0], s[1], s[2], s[3]];
    });
  }
  if (b.ghosts !== undefined) {
    need(Array.isArray(b.ghosts) && b.ghosts.length <= 81, `${where}：打点太多`);
    out.ghosts = b.ghosts.map((s) => {
      need(Array.isArray(s) && isCoord(s[0]) && isCoord(s[1]), `${where}：打点坐标不对`);
      need(s[2] === undefined || s[2] === null || isStr(s[2], 3), `${where}：打点上的字太长`);
      return s[2] == null ? [s[0], s[1]] : [s[0], s[1], s[2]];
    });
  }
  if (b.zones !== undefined) {
    need(Array.isArray(b.zones) && b.zones.length <= 4 && b.zones.every((z) => isInt(z, 1, 4)), `${where}：范围框半径只能是 1–4`);
    out.zones = b.zones.slice();
  }
  if (b.crosses !== undefined) {
    need(Array.isArray(b.crosses) && b.crosses.length <= 81, `${where}：禁手叉太多`);
    out.crosses = b.crosses.map((s) => {
      need(Array.isArray(s) && isCoord(s[0]) && isCoord(s[1]), `${where}：禁手叉坐标不对`);
      return [s[0], s[1]];
    });
  }
  return out;
}

function checkStep(s: unknown, where: string): RuleStep {
  need(isObj(s), `${where}：格式不对`);
  need(isStr(s.title, 40) && s.title.trim(), `${where}：标题不能为空，最多 40 字`);
  need(isStr(s.text, 500), `${where}：说明最多 500 字`);
  need(s.swap === undefined || typeof s.swap === 'boolean', `${where}：交换标记不对`);
  const out: RuleStep = { title: s.title.trim(), text: s.text };
  if (s.board !== undefined && s.board !== null) out.board = checkBoard(s.board, where);
  if (s.swap) out.swap = true;
  return out;
}

function checkRule(r: unknown, i: number): SiteRule {
  const where = `第 ${i + 1} 条规则`;
  need(isObj(r), `${where}：格式不对`);
  need(typeof r.key === 'string' && /^[\w-]{1,40}$/.test(r.key), `${where}：key 只能用字母、数字、下划线、横线（1–40 个）`);
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  need(name && [...name].length <= 20, `${where}：名称不能为空，最多 20 字`);
  const at = `规则“${name}”`;
  need(typeof r.group === 'string' && r.group.trim() !== '', `${at}：没有选分类`);
  need(RULE_IDS.includes(r.rule as RuleId), `${at}：底层规则只能是 ${RULE_IDS.join('、')}`);
  need(OPENING_IDS.includes(r.opening as OpeningId), `${at}：开局流程不在可选列表中`);
  need(typeof r.method === 'string' && r.method.trim() !== '', `${at}：没有选开局方式`);
  need(r.level === 2 || r.level === 3, `${at}：层级只能是二层或三层`);
  need(isStr(r.desc, 60), `${at}：一句话说明最多 60 字`);
  need(typeof r.enabled === 'boolean', `${at}：启用开关不对`);
  need(typeof r.showForbidden === 'boolean', `${at}：禁手图开关不对`);
  need(Array.isArray(r.steps) && r.steps.length <= 30, `${at}：图解步骤最多 30 步`);
  return {
    ...(r as object),
    key: r.key,
    name,
    group: r.group as string,
    rule: r.rule as RuleId,
    opening: r.opening as OpeningId,
    method: r.method as string,
    level: r.level as 2 | 3,
    desc: r.desc,
    enabled: r.enabled,
    showForbidden: r.showForbidden,
    steps: r.steps.map((s, j) => checkStep(s, `${at} 图解第 ${j + 1} 步`)),
  };
}

function checkNumList(v: unknown, lo: number, hi: number, label: string): number[] {
  need(Array.isArray(v) && v.length >= 1 && v.length <= 20, `${label}至少要有 1 档，最多 20 档`);
  need(
    v.every((x) => isInt(x, lo, hi)),
    `${label}只能是 ${lo}–${hi} 的整数`,
  );
  const out = [...new Set(v as number[])].sort((a, b) => a - b);
  return out;
}

/** 校验后台提交的整份配置。返回整理过的配置（数字档位去重排序、文字去首尾空格），或第一条中文错误。 */
/** 房间布局：只检查是不是对象、别太大；里面的按钮和坐标由网页端解析兜底 */
function checkRoomLayout(v: unknown): SiteConfig['roomLayout'] {
  if (v === null || v === undefined) return null;
  need(isObj(v), '房间布局格式不对');
  need(JSON.stringify(v).length <= 64 * 1024, '房间布局太大');
  return { layout: v.layout ?? null, opening: v.opening ?? null };
}

/** 简易模式：开关、建房页签、时间档位、默认值、设置菜单（顺序按后台拖的，不重排）；没传就用出厂值 */
function checkSimple(v: unknown): SiteConfig['simple'] {
  if (v === undefined || v === null) return fixSimpleConfig(null);
  need(isObj(v), '简易模式格式不对');
  const s = fixSimpleConfig(v);
  need(typeof s.defaultOn === 'boolean' && typeof s.guide === 'boolean', '简易模式开关不对');
  need(s.minutes.length <= 10 && s.minutes.every((m) => isInt(m, 1, MAX_CLOCK_VALUE)), `简易模式的时间只能是 1–${MAX_CLOCK_VALUE} 分钟，最多 10 档`);
  const minutes = [...new Set(s.minutes)];
  need(s.moveSeconds.length <= 8 && s.moveSeconds.every((m) => m === 0 || isInt(m, 5, MAX_CLOCK_VALUE)), `简易模式的每步时间只能是不限或 5–${MAX_CLOCK_VALUE} 秒，最多 8 档`);
  const moveSeconds = [...new Set(s.moveSeconds)];
  need(s.tabs.length <= MAX_TEAM_SIZE, `简易模式最多 ${MAX_TEAM_SIZE} 个页签`);
  const sizes = new Set<number>();
  const tabs = s.tabs.map((t, i) => {
    const at = `简易模式第 ${i + 1} 个页签`;
    need(isObj(t) && isInt(t.teamSize, 1, MAX_TEAM_SIZE), `${at}的人数只能是 1–${MAX_TEAM_SIZE}`);
    need(!sizes.has(t.teamSize), `简易模式有两个 ${t.teamSize}v${t.teamSize} 页签`);
    sizes.add(t.teamSize);
    need(minutes.includes(t.minutes), `${at}的默认时间要在简易模式的时间档位里`);
    return { name: t.name, teamSize: t.teamSize, minutes: t.minutes };
  });
  const d = s.defaults;
  need(moveSeconds.includes(d.moveSeconds), '简易模式默认的每步时间要在档位里');
  need(d.hostColor === 'black' || d.hostColor === 'white', '简易模式房主执子只能是执黑、执白');
  need(isInt(d.undoLimit, 0, MAX_UNDO_LIMIT), `简易模式悔棋次数只能是 0–${MAX_UNDO_LIMIT}`);
  need(isInt(d.startCountdown, 0, 30), '简易模式准备后倒计时只能是 0–30 秒');
  need(isInt(d.voteSeconds, 5, 60), '简易模式改规则投票时限只能是 5–60 秒');
  need(d.chatMode === 'single' || d.chatMode === 'split' || d.chatMode === 'team', '简易模式聊天模式不对');
  const defaults = { moveSeconds: d.moveSeconds, hostColor: d.hostColor, undoLimit: d.undoLimit, startCountdown: d.startCountdown, voteSeconds: d.voteSeconds, chatMode: d.chatMode };
  return { defaultOn: s.defaultOn, guide: s.guide, tabs, minutes, moveSeconds, defaults, menu: s.menu, roomLayout: checkRoomLayout(s.roomLayout) };
}

export function validateSiteConfig(raw: unknown): SiteCheck {
  try {
    need(isObj(raw), '配置格式不对');
    const rawLabels = raw.openingLabels ?? DEFAULT_SITE_CONFIG.openingLabels;
    need(Array.isArray(rawLabels) && rawLabels.length <= 100, '开局标注最多 100 条');
    const labelIds = new Set<string>();
    const openingLabels: OpeningLabel[] = rawLabels.map((item, i) => {
      const at = `第 ${i + 1} 条开局标注`;
      need(isObj(item), `${at}格式不对`);
      need(typeof item.id === 'string' && /^[\w-]{1,40}$/.test(item.id), `${at} ID 不对`);
      need(!labelIds.has(item.id), `${at} ID 重复`);
      labelIds.add(item.id);
      need(item.kind === 'standard' || item.kind === 'custom', `${at}类型不对`);
      need(isStr(item.name, 30) && item.name.trim(), `${at}名称不能为空，最多 30 字`);
      need(isStr(item.intro, 500), `${at}介绍最多 500 字`);
      need(typeof item.enabled === 'boolean', `${at}启用状态不对`);
      need(Array.isArray(item.pattern) && item.pattern.length >= 3 && item.pattern.length <= 8, `${at}要摆 3～8 手`);
      const pattern = item.pattern.map((stone) => {
        need(Array.isArray(stone) && isInt(stone[0], -14, 14) && isInt(stone[1], -14, 14) && (stone[2] === 'black' || stone[2] === 'white'), `${at}棋子坐标或颜色不对`);
        return [stone[0], stone[1], stone[2]] as [number, number, 'black' | 'white'];
      });
      need(pattern[0]![0] === 0 && pattern[0]![1] === 0, `${at}第一手必须在原点`);
      need(pattern.every((p, k) => p[2] === (k % 2 === 0 ? 'black' : 'white')), `${at}要黑白交替，从黑棋开始`);
      need(new Set(pattern.map((p) => `${p[0]},${p[1]}`)).size === pattern.length, `${at}有两颗子摆在了同一个点`);
      need(item.anywhere === undefined || typeof item.anywhere === 'boolean', `${at}位置设置不对`);
      need(item.book === undefined || typeof item.book === 'boolean', `${at}知识库开关不对`);
      const names = item.variantNames;
      need(names === undefined || (isObj(names) && Object.keys(names).length <= 100 && Object.entries(names).every(([k, v]) => k.length <= 12 && isStr(v, 24))), `${at}第 4 手的显示名不对，最多 24 字`);
      return { id: item.id, kind: item.kind, name: item.name.trim(), intro: item.intro, enabled: item.enabled, pattern, ...(names && Object.keys(names).length ? { variantNames: names as Record<string, string> } : {}), ...(item.anywhere ? { anywhere: true } : {}), ...(item.book && item.kind === 'standard' ? { book: true } : {}) };
    });
    const rawGrades = raw.openingGrades ?? DEFAULT_SITE_CONFIG.openingGrades;
    need(Array.isArray(rawGrades) && rawGrades.length >= 1 && rawGrades.length <= OPENING_GRADE_MAX, `结论类型要有 1～${OPENING_GRADE_MAX} 种`);
    const openingGrades: OpeningGrade[] = rawGrades.map((g, i) => {
      const at = `第 ${i + 1} 种结论`;
      need(isObj(g) && isStr(g.key, 10) && g.key.trim(), `${at}的原词不能为空，最多 10 字`);
      need(isStr(g.name, 10) && g.name.trim(), `${at}的名字不能为空，最多 10 字`);
      need(typeof g.color === 'string' && /^#[0-9a-f]{6}$/i.test(g.color), `${at}的颜色不对`);
      need(g.side === 'win' || g.side === 'balance' || g.side === 'lose' || g.side === 'unknown', `${at}归哪一边不对`);
      return { key: g.key.trim(), name: g.name.trim(), color: g.color, side: g.side };
    });
    need(new Set(openingGrades.map((g) => g.key)).size === openingGrades.length, '结论的原词有重复');
    const bw = raw.balancedWinrate ?? DEFAULT_SITE_CONFIG.balancedWinrate;
    need(isObj(bw) && typeof bw.min === 'number' && Number.isFinite(bw.min) && bw.min >= 0 && bw.min < 1 && typeof bw.max === 'number' && Number.isFinite(bw.max) && bw.max > 0 && bw.max <= 1 && bw.min < bw.max, '平衡开局胜率范围不正确');
    const balancedWinrate: SiteConfig['balancedWinrate'] = { min: bw.min, max: bw.max };
    need(Array.isArray(raw.rules) && raw.rules.length >= 1 && raw.rules.length <= 50, '规则至少 1 条，最多 50 条');
    const rules = raw.rules.map(checkRule);
    const keys = new Set<string>();
    for (const r of rules) {
      need(!keys.has(r.key), `规则 key “${r.key}” 重复了`);
      keys.add(r.key);
    }
    need(
      rules.some((r) => r.enabled),
      '至少要启用一条规则',
    );
    const rawGroups = raw.ruleGroups ?? DEFAULT_RULE_GROUPS;
    need(Array.isArray(rawGroups) && rawGroups.length >= 1 && rawGroups.length <= 12, '规则分类至少 1 个，最多 12 个');
    const groupKeys = new Set<string>();
    const ruleGroups: RuleGroupItem[] = rawGroups.map((g, i) => {
      const at = `第 ${i + 1} 个规则分类`;
      need(isObj(g) && typeof g.key === 'string' && typeof g.name === 'string', `${at}格式不对`);
      const key = g.key.trim();
      const gname = g.name.trim();
      need(key && [...key].length <= 10, `${at}的 key 不能为空，最多 10 字`);
      need(gname && [...gname].length <= 10, `${at}的名字不能为空，最多 10 字`);
      need(!groupKeys.has(key), `规则分类“${gname}”重复了`);
      groupKeys.add(key);
      return { key, name: gname };
    });
    for (const r of rules) need(groupKeys.has(r.group), `规则“${r.name}”的分类不在分类列表里`);

    const rawMethods = raw.openingMethods ?? DEFAULT_OPENING_METHODS;
    need(Array.isArray(rawMethods) && rawMethods.length >= 1 && rawMethods.length <= 20, '开局方式至少 1 个，最多 20 个');
    const methodKeys = new Set<string>();
    const openingMethods: OpeningMethodItem[] = rawMethods.map((m, i) => {
      const at = `第 ${i + 1} 个开局方式`;
      need(isObj(m) && typeof m.key === 'string' && typeof m.name === 'string' && (m.sub === undefined || typeof m.sub === 'string'), `${at}格式不对`);
      const key = m.key.trim();
      const mname = m.name.trim();
      const sub = (m.sub ?? '').trim();
      need(/^[\w-]{1,20}$/.test(key), `${at}的 key 只能用字母、数字、下划线、横线（1–20 个）`);
      need(mname && [...mname].length <= 10, `${at}的名字不能为空，最多 10 字`);
      need([...sub].length <= 6, `${at}的第三个框标签最多 6 字`);
      need(!methodKeys.has(key), `开局方式“${mname}”重复了`);
      methodKeys.add(key);
      return { key, name: mname, sub };
    });
    for (const r of rules) need(r.duo || methodKeys.has(r.method), `规则“${r.name}”的开局方式不在开局方式列表里`);
    const sameSlot = new Map<string, SiteRule[]>();
    for (const r of rules) sameSlot.set(`${r.group}|${r.method}`, [...(sameSlot.get(`${r.group}|${r.method}`) ?? []), r]);
    for (const list of sameSlot.values()) if (list.length > 1) for (const r of list) need(r.level === 3, `规则“${r.name}”的分类和开局方式下有 ${list.length} 条规则，都要设成三层`);
    const combos = new Map<string, SiteRule>();
    for (const r of rules) {
      const k = `${r.group}|${r.method}|${r.rule}|${r.opening}`;
      const other = combos.get(k);
      need(!other, `规则“${r.name}”和“${other?.name}”的分类、开局方式、底层规则、开局流程都一样`);
      combos.set(k, r);
    }

    need(isObj(raw.options), '可选项格式不对');
    const o = raw.options;
    // 每队上限从 9 降到了 4：旧配置里更大的值直接按 4 算，不让整份配置失效
    if (isInt(o.maxTeamSize, 1, 9)) o.maxTeamSize = Math.min(o.maxTeamSize as number, MAX_TEAM_SIZE);
    if (isObj(raw.defaults) && Array.isArray(raw.defaults.teamSizes)) raw.defaults.teamSizes = raw.defaults.teamSizes.map((n) => (isInt(n, 1, 9) ? Math.min(n as number, o.maxTeamSize as number) : n));
    need(isInt(o.maxTeamSize, 1, MAX_TEAM_SIZE), `人数上限只能是 1–${MAX_TEAM_SIZE}`);
    need(isInt(o.maxUndo, 0, MAX_UNDO_LIMIT), `悔棋上限只能是 0–${MAX_UNDO_LIMIT}`);
    need(o.roomIdleMinutes === undefined || isInt(o.roomIdleMinutes, 0, 24 * 60), '房间闲置解散时间只能是 0–1440 分钟');
    need(Array.isArray(o.posterThemes) && o.posterThemes.every((t) => isStr(t, 20)), '海报样式格式不对');
    const options: SiteConfig['options'] = {
      ...(o as object),
      minutes: checkNumList(o.minutes, 1, MAX_CLOCK_VALUE, '局时档位'),
      moveSeconds: checkNumList(o.moveSeconds, 0, MAX_CLOCK_VALUE, '步时档位'),
      incrementSeconds: checkNumList(o.incrementSeconds, 0, MAX_CLOCK_VALUE, '加秒档位'),
      maxTeamSize: o.maxTeamSize,
      maxUndo: o.maxUndo,
      roomIdleMinutes: (o.roomIdleMinutes as number | undefined) ?? 60,
      posterThemes: [...new Set(o.posterThemes as string[])],
    };

    need(isObj(raw.defaults), '默认设置格式不对');
    const d = raw.defaults;
    need(
      Array.isArray(d.teamSizes) && d.teamSizes.length === 2 && d.teamSizes.every((n) => isInt(n, 1, options.maxTeamSize)),
      `默认人数每队只能是 1–${options.maxTeamSize}`,
    );
    const def = rules.find((r) => r.key === d.ruleKey);
    need(def, '默认规则不存在');
    need(def.enabled, `默认规则“${def.name}”没有启用`);
    need(d.hostColor === 'random' || d.hostColor === 'black' || d.hostColor === 'white', '房主先后手只能是随机、先手、后手');
    need(isInt(d.minutes, 1, MAX_CLOCK_VALUE) && options.minutes.includes(d.minutes), '默认局时要在局时档位里');
    need(isInt(d.moveSeconds, 0, MAX_CLOCK_VALUE) && options.moveSeconds.includes(d.moveSeconds), '默认步时要在步时档位里');
    need(isInt(d.incrementSeconds, 0, MAX_CLOCK_VALUE) && options.incrementSeconds.includes(d.incrementSeconds), '默认加秒要在加秒档位里');
    need(isInt(d.undoLimit, 0, options.maxUndo), `默认悔棋次数只能是 0–${options.maxUndo}`);
    need(d.chatMode === 'single' || d.chatMode === 'split' || d.chatMode === 'team', '聊天频道设置不对');
    need(typeof d.autoStartInvite === 'boolean', '约战坐满开局开关不对');
    need(isInt(d.startCountdown, 0, 30), '准备后倒计时只能是 0–30 秒');
    need(d.voteSeconds === undefined || isInt(d.voteSeconds, 5, 60), '改规则投票时限只能是 5–60 秒');
    need(typeof d.forbiddenHints === 'boolean', '禁手点提示开关不对');
    for (const k of ['showNumbers', 'showCoords', 'sound'] as const) need(d[k] === undefined || typeof d[k] === 'boolean', '显示默认值开关不对');
    const rawPresets = d.presets ?? DEFAULT_SITE_CONFIG.defaults.presets;
    need(Array.isArray(rawPresets) && rawPresets.length <= CREATE_PRESET_MAX, `建房预设最多 ${CREATE_PRESET_MAX} 个`);
    const presets: CreatePreset[] = rawPresets.map((p, i) => {
      const at = `第 ${i + 1} 个建房预设`;
      need(isObj(p) && typeof p.name === 'string', `${at}格式不对`);
      const name = p.name.trim();
      need(name && [...name].length <= CREATE_PRESET_NAME_MAX, `${at}的名字不能为空，最多 ${CREATE_PRESET_NAME_MAX} 字`);
      const rule = rules.find((r) => r.key === p.ruleKey);
      need(rule, `预设“${name}”的规则不存在`);
      need(rule.enabled, `预设“${name}”的规则“${rule.name}”没有启用`);
      need(isInt(p.minutes, 1, MAX_CLOCK_VALUE), `预设“${name}”的局时只能是 1–${MAX_CLOCK_VALUE} 分`);
      need(p.moveSeconds === 0 || isInt(p.moveSeconds, 5, MAX_CLOCK_VALUE), `预设“${name}”的步时只能是不限或 5–${MAX_CLOCK_VALUE} 秒`);
      need(isInt(p.incrementSeconds, 0, MAX_CLOCK_VALUE), `预设“${name}”的加时只能是 0–${MAX_CLOCK_VALUE} 秒`);
      return { name, ruleKey: rule.key, minutes: p.minutes as number, moveSeconds: p.moveSeconds as number, incrementSeconds: p.incrementSeconds as number };
    });
    const defaults: SiteConfig['defaults'] = {
      ...(d as object),
      teamSizes: [d.teamSizes[0] as number, d.teamSizes[1] as number],
      ruleKey: def.key,
      hostColor: d.hostColor,
      minutes: d.minutes,
      moveSeconds: d.moveSeconds,
      incrementSeconds: d.incrementSeconds,
      undoLimit: d.undoLimit,
      chatMode: d.chatMode,
      autoStartInvite: d.autoStartInvite,
      startCountdown: d.startCountdown,
      voteSeconds: (d.voteSeconds as number | undefined) ?? DEFAULT_SITE_CONFIG.defaults.voteSeconds,
      presets,
      forbiddenHints: d.forbiddenHints,
      showNumbers: d.showNumbers !== false,
      showCoords: d.showCoords !== false,
      sound: d.sound !== false,
      view: fixViewDefaults(d.view),
    };

    need(isObj(raw.bots), '机器人设置格式不对');
    const b = raw.bots;
    need(
      Array.isArray(b.levels) && b.levels.every((l) => (BOT_LEVELS as readonly unknown[]).includes(l)),
      '机器人难度只能是 1–5',
    );
    const levels = BOT_LEVELS.filter((l) => (b.levels as unknown[]).includes(l));
    need(levels.length >= 1, '至少要开放一个机器人难度');
    need(levels.includes(b.defaultLevel as never), '机器人默认难度必须是开放的难度之一');
    need(typeof b.analysis === 'boolean', '局面分析开关不对');
    // 后台存过的赛博斗蛐蛐间隔（aiVsAiIntervalMs）也认，没配新字段时用它
    const rawInterval = b.minMoveMs ?? b.aiVsAiIntervalMs;
    const minMoveMs =
      rawInterval === undefined
        ? DEFAULT_SITE_CONFIG.bots.minMoveMs
        : Number.isInteger(rawInterval) && (rawInterval as number) >= 300 && (rawInterval as number) <= 30000
          ? (rawInterval as number)
          : NaN;
    need(Number.isFinite(minMoveMs), '机器人每步最短时间必须是 300–30000 毫秒');
    const analysisNodes = b.analysisNodes ?? DEFAULT_SITE_CONFIG.bots.analysisNodes;
    const analysisMaxSeconds = b.analysisMaxSeconds ?? DEFAULT_SITE_CONFIG.bots.analysisMaxSeconds;
    const analysisNbest = b.analysisNbest ?? DEFAULT_SITE_CONFIG.bots.analysisNbest;
    need(isInt(analysisNodes, 10_000, 100_000_000), '复盘分析的计算量要在 1 万到 1 亿步之间');
    need(isInt(analysisMaxSeconds, 5, 600), '复盘分析最长时间要在 5 到 600 秒之间');
    need(isInt(analysisNbest, 1, 5), '复盘分析候选点数量要在 1 到 5 个之间');
    const sa = { ...DEFAULT_SITE_CONFIG.bots.serverAssist, ...(isObj(b.serverAssist) ? b.serverAssist : {}) } as Record<string, unknown>;
    need(typeof sa.review === 'boolean' && typeof sa.room === 'boolean', '多线程补偿开关格式不对');
    need(isInt(sa.roomMoves, 0, 225), '房间机器人服务器代算的手数要在 0 到 225 之间（0 表示不限）');
    const serverAssist = { review: sa.review as boolean, room: sa.room as boolean, roomMoves: sa.roomMoves as number };
    need(b.debugMode === undefined || typeof b.debugMode === 'boolean', '调试模式开关格式不对');
    const debugMode = b.debugMode === true;
    const mem = { ...DEFAULT_SITE_CONFIG.bots.engineMemoryMb, ...(isObj(b.engineMemoryMb) ? b.engineMemoryMb : {}) } as Record<string, unknown>;
    need(isInt(mem.multi, 16, 1024) && isInt(mem.single, 16, 1024), '引擎记忆表要在 16 到 1024 MB 之间');
    const engineMemoryMb = { multi: mem.multi, single: mem.single } as SiteConfig['bots']['engineMemoryMb'];
    const ga = { ...DEFAULT_SITE_CONFIG.bots.gameAnalysis, ...(isObj(b.gameAnalysis) ? b.gameAnalysis : {}) } as Record<string, unknown>;
    need(isInt(ga.scanNodes, 1_000, 10_000_000) && isInt(ga.deepNodes, 1_000, 100_000_000), '整盘分析的计算量要在 1000 步到 1 亿步之间');
    need(isInt(ga.scanMaxSeconds, 1, 120) && isInt(ga.deepMaxSeconds, 1, 600), '整盘分析的最长时间不对');
    const rate = (v: unknown) => typeof v === 'number' && v > 0 && v < 1;
    need(rate(ga.mistake) && rate(ga.dubious) && rate(ga.goodGap) && (ga.dubious as number) <= (ga.mistake as number), '整盘分析的门槛要在 0 到 100% 之间，疑问手不能高于失误');
    need(isInt(ga.keyMoves, 1, 10), '整盘分析最多挑 1 到 10 手关键手');
    const gameAnalysis = {
      scanNodes: ga.scanNodes, scanMaxSeconds: ga.scanMaxSeconds, deepNodes: ga.deepNodes, deepMaxSeconds: ga.deepMaxSeconds,
      mistake: ga.mistake, dubious: ga.dubious, goodGap: ga.goodGap, keyMoves: ga.keyMoves,
    } as SiteConfig['bots']['gameAnalysis'];
    const strength = {} as SiteConfig['bots']['strength'];
    for (const lv of [4, 5] as const) {
      const raw = (isObj(b.strength) && isObj(b.strength[lv]) ? b.strength[lv] : {}) as Record<string, unknown>;
      const d = DEFAULT_SITE_CONFIG.bots.strength[lv];
      const nodes = raw.nodes ?? d.nodes;
      const maxSeconds = raw.maxSeconds ?? d.maxSeconds;
      need(nodes === 0 || isInt(nodes, 1_000, 100_000_000), '机器人计算量要在 1000 到 1 亿步之间（0 不限）');
      need(typeof maxSeconds === 'number' && maxSeconds >= 1 && maxSeconds <= 300, '机器人最长思考时间要在 1 到 300 秒之间');
      const matchSeconds = raw.matchSeconds ?? d.matchSeconds;
      need(isInt(matchSeconds, 0, 7200), '机器人一盘总时间要在 0 到 7200 秒之间（0 不限）');
      const skill = raw.skill ?? d.skill;
      need(isInt(skill, 1, 100), '机器人棋力要在 1% 到 100% 之间');
      strength[lv] = { nodes, maxSeconds, matchSeconds, skill };
    }
    const hp = { ...DEFAULT_SITE_CONFIG.bots.human, ...(isObj(b.human) ? b.human : {}) } as Record<string, unknown>;
    const inRange = (v: unknown, lo: number, hi: number) => typeof v === 'number' && v >= lo && v <= hi;
    need(isInt(hp.nodes, 1_000, 10_000_000), '拟人机器人计算量要在 1000 到 1000 万步之间');
    need(inRange(hp.maxSeconds, 1, 60), '拟人机器人最长思考时间要在 1 到 60 秒之间');
    need(isInt(hp.nbest, 1, 10), '拟人机器人候选点数量要在 1 到 10 个之间');
    need(inRange(hp.looseness, 0, 1), '拟人机器人随意程度要在 0 到 100% 之间');
    need(inRange(hp.maxLoss, 0, 1), '拟人机器人最多亏要在 0 到 100% 之间');
    need(inRange(hp.paceSeconds, 0, 30), '拟人机器人思考快慢要在 0 到 30 秒之间');
    need(inRange(hp.paceMaxSeconds, 1, 120), '拟人机器人思考最长要在 1 到 120 秒之间');
    const human: HumanProfile = {
      nodes: hp.nodes as number, maxSeconds: hp.maxSeconds as number, nbest: hp.nbest as number,
      looseness: hp.looseness as number, maxLoss: hp.maxLoss as number,
      paceSeconds: hp.paceSeconds as number, paceMaxSeconds: hp.paceMaxSeconds as number,
    };
    const { aiVsAiIntervalMs: _old, ...rest } = b as Record<string, unknown>;
    const bots: SiteConfig['bots'] = { ...(rest as object), levels, defaultLevel: b.defaultLevel as SiteConfig['bots']['defaultLevel'], analysis: b.analysis, minMoveMs, analysisNodes, analysisMaxSeconds, analysisNbest, serverAssist, debugMode, engineMemoryMb, gameAnalysis, strength, human };

    need(isObj(raw.texts), '文案格式不对');
    const t = raw.texts;
    need(isStr(t.slogan, 60), '首页标语最多 60 字');
    need(isStr(t.watermark, 40), '水印最多 40 字');
    need(isObj(t.announcement), '公告格式不对');
    const a = t.announcement;
    need(isInt(a.version, 0, 1_000_000), '公告版本号不对');
    need(isStr(a.title, 40), '公告标题最多 40 字');
    need(isStr(a.body, 2000), '公告正文最多 2000 字');
    const texts: SiteConfig['texts'] = {
      ...(t as object),
      slogan: t.slogan.trim(),
      watermark: t.watermark.trim(),
      announcement: { ...(a as object), version: a.version, title: a.title.trim(), body: a.body },
    };

    const m = isObj(raw.minigame) ? raw.minigame : {};
    need(m.entries === undefined || isObj(m.entries), '小游戏入口开关格式不对');
    const entries = { ...DEFAULT_SITE_CONFIG.minigame.entries };
    for (const k of Object.keys(MINIGAME_ENTRIES) as MinigameEntry[]) {
      const v = (m.entries as Record<string, unknown> | undefined)?.[k];
      need(v === undefined || typeof v === 'boolean', `小游戏入口“${MINIGAME_ENTRIES[k]}”开关不对`);
      if (typeof v === 'boolean') entries[k] = v;
    }
    need(m.rules === undefined || (Array.isArray(m.rules) && m.rules.every((k) => typeof k === 'string')), '小游戏规则列表格式不对');
    const mRules = m.rules === undefined ? DEFAULT_SITE_CONFIG.minigame.rules : (m.rules as string[]).filter((k) => rules.some((r) => r.key === k));
    need(m.botLevels === undefined || (Array.isArray(m.botLevels) && m.botLevels.every((l) => (BOT_LEVELS as readonly unknown[]).includes(l))), '小游戏机器人难度只能是 1–5');
    const mLevels = m.botLevels === undefined ? DEFAULT_SITE_CONFIG.minigame.botLevels : BOT_LEVELS.filter((l) => (m.botLevels as unknown[]).includes(l));
    const minigame: SiteConfig['minigame'] = { entries, rules: [...new Set(mRules)], botLevels: mLevels };

    const ap = isObj(raw.app) ? raw.app : {};
    const minVersion = ap.minVersion === undefined ? DEFAULT_SITE_CONFIG.app.minVersion : ap.minVersion;
    need(isInt(minVersion, 0, 99999), 'App 最低版本号只能是 0 以上的整数（0 = 不强制更新）');

    const w = isObj(raw.web) ? raw.web : {};
    need(w.features === undefined || isObj(w.features), '网页功能开关格式不对');
    const features = { ...DEFAULT_SITE_CONFIG.web.features };
    for (const k of Object.keys(WEB_FEATURES) as WebFeature[]) {
      const v = (w.features as Record<string, unknown> | undefined)?.[k];
      need(v === undefined || typeof v === 'boolean', `功能开关“${WEB_FEATURES[k]}”不对`);
      if (typeof v === 'boolean') features[k] = v;
    }
    const web: SiteConfig['web'] = { features };

    const aw = isObj(raw.away) ? raw.away : {};
    const away = { ...DEFAULT_SITE_CONFIG.away } as Record<string, unknown>;
    for (const [k, v] of Object.entries(aw)) if (k in away) away[k] = v;
    need(isInt(away.seatSeconds, 5, 3600), '掉线回到观战席的时间只能是 5–3600 秒');
    need(isInt(away.leaveSeconds, 5, 3600), '掉线移出房间的时间只能是 5–3600 秒');
    need((away.leaveSeconds as number) >= (away.seatSeconds as number), '移出房间的时间不能比回到观战席早');
    need(isInt(away.autoSeconds, 5, 3600), '掉线托管的时间只能是 5–3600 秒');
    for (const k of ['autoLevel', 'manualLevel', 'premiumLevel']) need((BOT_LEVELS as readonly unknown[]).includes(away[k]), '托管难度只能是 1–5');
    need(typeof away.manual === 'boolean' && typeof away.premium === 'boolean', '托管开关不对');
    need(isInt(away.unlimitedLoseSeconds, 10, 3600), '步时不限时掉线判负的时间只能是 10–3600 秒');

    const cp = { ...DEFAULT_SITE_CONFIG.customPuzzle };
    const rawCp = isObj(raw.customPuzzle) ? raw.customPuzzle : {};
    const cpLimits: Record<keyof SiteConfig['customPuzzle'], [string, number, number]> = {
      perDay: ['每人每天出题数', 0, 100],
      titleMax: ['标题字数', 1, 40],
      noteMax: ['描述字数', 1, 200],
      triesPerPuzzle: ['每题作答次数', 1, 20],
      maxMoves: ['答案和批改手数', 1, 100],
      cleanupEveryDays: ['清理间隔天数', 0, 365],
      cleanupOlderThanDays: ['清理多久以前的题', 0, 3650],
    };
    for (const k of Object.keys(cpLimits) as (keyof typeof cpLimits)[]) {
      const v = rawCp[k] ?? cp[k];
      const [name, lo, hi] = cpLimits[k];
      need(isInt(v, lo, hi), `自己出题的${name}只能是 ${lo}–${hi}`);
      cp[k] = v as number;
    }

    const ch = isObj(raw.chat) ? raw.chat : {};
    const rawPhrases = ch.phrases ?? DEFAULT_SITE_CONFIG.chat.phrases;
    need(Array.isArray(rawPhrases) && rawPhrases.length <= MAX_QUICK_PHRASES, `快捷短语最多 ${MAX_QUICK_PHRASES} 句`);
    const seen = new Set<string>();
    const phrases: QuickPhrase[] = rawPhrases.map((p, i) => {
      const at = `第 ${i + 1} 句快捷短语`;
      need(isObj(p) && typeof p.text === 'string', `${at}格式不对`);
      const text = p.text.trim();
      need(text && [...text].length <= MAX_QUICK_PHRASE_LEN, `${at}不能为空，最多 ${MAX_QUICK_PHRASE_LEN} 字`);
      need(!seen.has(text), `快捷短语“${text}”重复了`);
      seen.add(text);
      need(p.voice === undefined || p.voice === '' || (typeof p.voice === 'string' && VOICE_FILE_RE.test(p.voice)), `${at}的语音文件不对`);
      need(p.group === undefined || (typeof p.group === 'string' && [...p.group.trim()].length <= 8), `${at}的分类最多 8 字`);
      const group = typeof p.group === 'string' && p.group.trim() && p.group.trim() !== COMMON_PHRASE_GROUP ? p.group.trim() : undefined;
      return { text, ...(p.voice ? { voice: p.voice as string } : {}), ...(group ? { group } : {}) };
    });
    const gap = Number(ch.voiceGapSeconds ?? DEFAULT_SITE_CONFIG.chat.voiceGapSeconds);
    const chat: SiteConfig['chat'] = { phrases, voiceGapSeconds: Number.isFinite(gap) ? Math.min(600, Math.max(0, Math.round(gap))) : DEFAULT_SITE_CONFIG.chat.voiceGapSeconds };

    const spRaw = isObj(raw.speech) ? raw.speech : {};
    need(spRaw.lesson === undefined || typeof spRaw.lesson === 'boolean', '讲解朗读开关格式不对');
    need(spRaw.roomChat === undefined || typeof spRaw.roomChat === 'boolean', '房间聊天朗读开关格式不对');
    const speech: SiteConfig['speech'] = {
      lesson: spRaw.lesson ?? DEFAULT_SITE_CONFIG.speech.lesson,
      roomChat: spRaw.roomChat ?? DEFAULT_SITE_CONFIG.speech.roomChat,
    };

    const fxRaw = isObj(raw.fx) ? raw.fx : {};
    const fx = { ...DEFAULT_SITE_CONFIG.fx };
    for (const k of Object.keys(FX_SWITCHES) as FxSwitch[]) {
      const v = fxRaw[k];
      need(v === undefined || typeof v === 'boolean', `特效开关“${FX_SWITCHES[k]}”不对`);
      if (typeof v === 'boolean') fx[k] = v;
    }

    return { ok: true, config: { ...(raw as object), balancedCounts: undefined, rulesVersion: RULES_VERSION, edgePoints: fixEdgePoints(raw.edgePoints), openingLabels, openingGrades, balancedWinrate, rules, ruleGroups, openingMethods, defaults, options, bots, texts, minigame, web, app: { minVersion: minVersion as number }, away: away as unknown as SiteConfig['away'], customPuzzle: cp, gif: normalizeGifTiming(raw.gif), match: normalizeMatch(raw.match), packs: normalizePacks(raw.packs), startSfx: fixStartSfx(raw.startSfx), fair: normalizeFair(raw.fair), economy: normalizeEconomy(raw.economy), duo: fixDuoConfig(raw.duo), chat, speech, fx, roomBar: fixRoomBar(raw.roomBar), roomLayout: checkRoomLayout(raw.roomLayout), simple: checkSimple(raw.simple), pickPresets: fixPickPresets(raw.pickPresets), home: normalizeHome(raw.home), splash: normalizeSplash(raw.splash) } };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

/** 修改记录里的一句话摘要：哪几块变了 */
export function summarizeChange(before: SiteConfig, after: SiteConfig): string {
  const parts: string[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!same(before.rules, after.rules)) {
    const bk = new Map(before.rules.map((r) => [r.key, r]));
    const ak = new Set(after.rules.map((r) => r.key));
    const added = after.rules.filter((r) => !bk.has(r.key)).map((r) => r.name);
    const removed = before.rules.filter((r) => !ak.has(r.key)).map((r) => r.name);
    const changed = after.rules.filter((r) => bk.has(r.key) && !same(bk.get(r.key), r)).map((r) => r.name);
    const bits = [
      added.length ? `新增 ${added.join('、')}` : '',
      removed.length ? `删除 ${removed.join('、')}` : '',
      changed.length ? `修改 ${changed.join('、')}` : '',
    ].filter(Boolean);
    parts.push(`规则${bits.length ? '（' + bits.join('；') + '）' : '（调整顺序）'}`);
  }
  if (!same(before.ruleGroups, after.ruleGroups)) parts.push('规则分类');
  if (!same(before.openingMethods, after.openingMethods)) parts.push('开局方式');
  if (!same(before.openingLabels, after.openingLabels)) parts.push('开局标注');
  if (!same(before.openingGrades, after.openingGrades)) parts.push('开局结论类型');
  if (!same(before.balancedWinrate, after.balancedWinrate)) parts.push('平衡开局胜率范围');
  const { roomIdleMinutes: idle0, posterThemes: poster0, ...options0 } = before.options;
  const { roomIdleMinutes: idle1, posterThemes: poster1, ...options1 } = after.options;
  if (!same([before.defaults, options0], [after.defaults, options1])) parts.push('完整模式');
  const { roomLayout: layout0, ...simple0 } = before.simple;
  const { roomLayout: layout1, ...simple1 } = after.simple;
  if (!same(simple0, simple1)) parts.push('简易模式');
  if (!same(layout0, layout1)) parts.push(layout1 ? '简易模式房间布局（调试台发布）' : '简易模式房间布局恢复默认');
  const { debugMode: debug0, ...bots0 } = before.bots;
  const { debugMode: debug1, ...bots1 } = after.bots;
  if (!same(bots0, bots1)) parts.push('机器人与分析');
  if (debug0 !== debug1) parts.push(debug1 ? '打开调试模式' : '关掉调试模式');
  if (!same(before.minigame, after.minigame)) parts.push('小游戏');
  if (!same(before.web, after.web)) parts.push('网页功能开关');
  if (!same([before.away, idle0], [after.away, idle1])) parts.push('掉线与托管');
  if (!same(poster0, poster1)) parts.push('邀请海报');
  if (!same(before.customPuzzle, after.customPuzzle)) parts.push('自己出题');
  if (!same(before.match, after.match)) parts.push('匹配');
  if (!same(before.fair, after.fair)) parts.push('排位防刷');
  if (!same(before.economy, after.economy)) parts.push('金币和商城');
  if (!same(before.duo, after.duo)) parts.push('搅局');
  if (!same(before.chat, after.chat)) parts.push('快捷短语');
  if (!same(before.fx, after.fx)) parts.push('特效总开关');
  if (!same(before.roomBar, after.roomBar)) parts.push('房间底栏顺序');
  if (!same(before.home, after.home)) parts.push('首页');
  if (!same(before.splash, after.splash)) parts.push('开屏');
  if (!same(before.gif, after.gif)) parts.push('整盘动图');
  if (!same(before.roomLayout, after.roomLayout)) parts.push(after.roomLayout ? '房间布局（调试台发布）' : '房间布局恢复默认');
  if (!same(before.texts, after.texts)) {
    parts.push(after.texts.announcement.version !== before.texts.announcement.version ? '文案（公告重新弹出）' : '文案');
  }
  return parts.length ? `改了：${parts.join('、')}` : '没有变化';
}
