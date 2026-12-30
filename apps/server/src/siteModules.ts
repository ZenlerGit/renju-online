import type { SiteConfig } from '@renju/core';
/**
 * 站点配置按模块导出、导入。
 * 模块只是把 SiteConfig 的顶层字段分组，方便后台勾选；字段是导入时的最小单位。
 * 不含玩家数据、机器人令牌（令牌在数据库 meta 表）。
 */

export const SITE_MODULE_FORMAT = 'renju-site-modules';
export const SITE_MODULE_FORMAT_VERSION = 1;

export type SiteKey = keyof SiteConfig;

export interface SiteModule {
  id: string;
  name: string;
  desc: string;
  keys: SiteKey[];
}

export const SITE_MODULES: SiteModule[] = [
  { id: 'rules', name: '规则与开局', desc: '规则列表和分类、开局方式、边角开局、开局标注、结论类型、平衡开局胜率', keys: ['rules', 'ruleGroups', 'openingMethods', 'edgePoints', 'openingLabels', 'openingLabelsVersion', 'openingGrades', 'rulesVersion', 'balancedWinrate'] },
  { id: 'defaults', name: '新房间默认值', desc: '建房默认选的规则、颜色、时间、悔棋、聊天，新用户的个人设置默认值，新玩家选的游玩方式', keys: ['defaults', 'pickPresets'] },
  { id: 'options', name: '房间选项', desc: '局时、步时、加秒的可选列表，最大人数和悔棋数，闲置解散时间，海报样式', keys: ['options'] },
  { id: 'bots', name: '机器人', desc: '机器人等级、默认等级、复盘分析开关、最短落子间隔、调试模式', keys: ['bots'] },
  { id: 'duo', name: '双人成棋', desc: '开放的模式、默认局时步时、干扰点和 ♥ 个数、禁点方案', keys: ['duo'] },
  { id: 'chat', name: '聊天', desc: '快捷短语和语音间隔（素材包的语音也在这里）', keys: ['chat'] },
  { id: 'fx', name: '特效与房间底栏', desc: '特效总开关、房间底栏按钮顺序、房间布局、开局音效、素材包（表情道具）', keys: ['fx', 'roomBar', 'roomLayout', 'startSfx', 'packs'] },
  { id: 'web', name: '网页功能与首页', desc: '网页版功能开关、首页轮播、快捷入口、资讯', keys: ['web', 'home'] },
  { id: 'simple', name: '简易模式', desc: '简易模式首页建房、房间页显示什么', keys: ['simple'] },
  { id: 'speech', name: '语音朗读', desc: '讲解课和房间聊天用不用 App 里的离线语音念出来；房间聊天朗读默认关', keys: ['speech'] },
  { id: 'customPuzzle', name: '玩家出题', desc: '玩家出题的上限和定期清理', keys: ['customPuzzle'] },
  { id: 'gif', name: '整盘动图', desc: '整盘动图每一帧的停留时间', keys: ['gif'] },
  { id: 'match', name: '匹配', desc: '匹配开关、规则、时间、分身、段位', keys: ['match'] },
  { id: 'fair', name: '排位防刷', desc: '重复对局打折、提前退、定级期，只记录还是生效', keys: ['fair'] },
  { id: 'economy', name: '金币和商城', desc: '签到、任务、对局和残局给多少金币，商品和价格，充值档位', keys: ['economy'] },
  { id: 'away', name: '掉线与托管', desc: '掉线判定、托管、没人时多久解散', keys: ['away'] },
  { id: 'minigame', name: '微信小游戏', desc: '小游戏单独的配置', keys: ['minigame'] },
  { id: 'texts', name: '文案与海报', desc: '首页标语、水印、公告、邀请海报', keys: ['texts'] },
  { id: 'app', name: '安卓 App', desc: 'App 最低版本号和开屏', keys: ['app', 'splash'] },
];

export type ModuleBodies = Record<string, Record<string, unknown>>;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const cfgRecord = (c: SiteConfig) => c as unknown as Record<string, unknown>;
const MAX_SHOW = 4000;

export function exportSiteModules(site: SiteConfig, ids: string[]): { format: string; formatVersion: number; exportedAt: string; modules: ModuleBodies } {
  const modules: ModuleBodies = {};
  for (const mod of SITE_MODULES) {
    if (!ids.includes(mod.id)) continue;
    const body: Record<string, unknown> = {};
    for (const k of mod.keys) body[k] = cfgRecord(site)[k];
    modules[mod.id] = body;
  }
  return { format: SITE_MODULE_FORMAT, formatVersion: SITE_MODULE_FORMAT_VERSION, exportedAt: new Date().toISOString(), modules };
}

export type ParsedModules = { ok: true; modules: ModuleBodies } | { ok: false; error: string };

/** 检查上传的文件：格式、版本、模块和字段都要属于站点配置 */
export function parseSiteModules(raw: unknown): ParsedModules {
  const bad = (error: string): ParsedModules => ({ ok: false, error });
  if (!isObj(raw) || raw.format !== SITE_MODULE_FORMAT) return bad('不是站点配置的模块文件');
  if (raw.formatVersion !== SITE_MODULE_FORMAT_VERSION) return bad('文件版本不对');
  if (!isObj(raw.modules)) return bad('文件里没有模块');
  const modules: ModuleBodies = {};
  for (const [id, body] of Object.entries(raw.modules)) {
    const mod = SITE_MODULES.find((m) => m.id === id);
    if (!mod) return bad(`未知模块：${id}`);
    if (!isObj(body)) return bad(`模块 ${mod.name} 的内容格式不对`);
    for (const k of Object.keys(body)) {
      if (!mod.keys.includes(k as SiteKey)) return bad(`模块 ${mod.name} 里有不属于它的字段：${k}`);
    }
    modules[id] = body;
  }
  return { ok: true, modules };
}

export interface FieldDiff {
  key: string;
  changed: boolean;
  before: string;
  after: string;
}

export interface ModuleDiff {
  id: string;
  name: string;
  fields: FieldDiff[];
}

const show = (v: unknown): string => {
  const s = JSON.stringify(v, null, 2) ?? 'undefined';
  return s.length > MAX_SHOW ? `${s.slice(0, MAX_SHOW)}\n…（太长，已截断）` : s;
};

/** 每个模块、每个字段：当前值和导入值是否不同 */
export function diffSiteModules(site: SiteConfig, modules: ModuleBodies): ModuleDiff[] {
  return SITE_MODULES.filter((mod) => modules[mod.id]).map((mod) => {
    const body = modules[mod.id]!;
    const fields = Object.keys(body).map((key) => {
      const before = cfgRecord(site)[key];
      const after = body[key];
      return { key, changed: JSON.stringify(before) !== JSON.stringify(after), before: show(before), after: show(after) };
    });
    return { id: mod.id, name: mod.name, fields };
  });
}

/** 把选中的字段换进当前配置，得到候选配置（之后仍要过 validateSiteConfig） */
export function applySiteModules(site: SiteConfig, modules: ModuleBodies, picks: Record<string, string[]>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...cfgRecord(site) };
  for (const [id, keys] of Object.entries(picks)) {
    const body = modules[id];
    if (!body) continue;
    for (const k of keys) if (k in body) next[k] = body[k];
  }
  return next;
}
