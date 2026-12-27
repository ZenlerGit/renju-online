import { getRule, type RuleId } from './rules/index.ts';
/**
 * 机器人成员：坐在座位上的特殊成员，轮到它时服务器请房间里玩家的设备替它算一步。
 * id 形如 `bot:3:k9x2`（3 = 难度），难度写在 id 里，服务重启后从对局记录恢复也知道它多强。
 */

/** 能选的难度：添加机器人、托管、后台都从这里挑 */
export const BOT_LEVELS = [1, 2, 3, 4, 5] as const;
/** 拟人：像中等水平的真人那样选点、有快有慢。留给以后匹配时当机器人玩家，不在可选难度里 */
export const HUMAN_BOT_LEVEL = 6;
export type BotLevel = (typeof BOT_LEVELS)[number] | typeof HUMAN_BOT_LEVEL;

export const BOT_LEVEL_NAMES: Record<BotLevel, string> = { 1: '入门', 2: '简单', 3: '中等', 4: '困难', 5: '大师', 6: '拟人' };

/**
 * 1–3 用简易算法（任何规则都能用，计算量很小）；4–5 和拟人（human.ts）用强引擎（只会标准五子棋），
 * 反向五子棋只有简单、中等、困难三档，都用自己写的小引擎。别的趣味规则只能选 1–3。
 */
export const LOCAL_BOT_LEVELS: readonly BotLevel[] = [1, 2, 3];
const REVERSE_BOT_LEVELS: readonly BotLevel[] = [2, 3, 4];
/** 困难、大师：按后台的计算量走 Rapfi 最好的点 */
export type StrongBotLevel = 4 | 5;

/** 这套规则下能选的难度 */
export function botLevelsForRule(rule: RuleId): BotLevel[] {
  if (rule === 'reverse') return [...REVERSE_BOT_LEVELS];
  return getRule(rule).strongEngine ? [...BOT_LEVELS] : [...LOCAL_BOT_LEVELS];
}

/** 是不是能选的难度（玩家发来的） */
export function isBotLevel(v: unknown): v is BotLevel {
  return typeof v === 'number' && (BOT_LEVELS as readonly number[]).includes(v);
}

export function isBotId(id: string | null | undefined): boolean {
  return !!id && id.startsWith('bot:');
}

/** 机器人的难度；不是机器人返回 null */
export function botLevelOf(id: string | null | undefined): BotLevel | null {
  if (!id) return null;
  const m = /^bot:([1-6]):/.exec(id);
  return m ? (Number(m[1]) as BotLevel) : null;
}

export function makeBotId(level: BotLevel, suffix: string): string {
  return `bot:${level}:${suffix}`;
}

export function botNickname(level: BotLevel): string {
  return `机器人·${BOT_LEVEL_NAMES[level]}`;
}

/**
 * 队名（胜负结算里用）：有真人用第一个真人名字的前三个字 + 队（AI 不当队长）；
 * 全是机器人用难度名 + AI队（如“入门AI队”）；没人就用 fallback（黑方 / 白方）。
 */
export function teamLabel(seats: readonly (string | null | undefined)[], nameOf: (id: string) => string, fallback: string): string {
  const human = seats.find((id) => !!id && !isBotId(id));
  if (human) return `${Array.from(nameOf(human)).slice(0, 3).join('')}队`;
  const bot = seats.find((id) => isBotId(id));
  const lv = botLevelOf(bot);
  return lv ? `${BOT_LEVEL_NAMES[lv]}AI队` : fallback;
}
