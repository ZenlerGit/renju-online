import { getRule, type RuleId } from './rules/index.ts';
/**
 * 机器人成员：坐在座位上的特殊成员，轮到它时服务器请房间里玩家的设备替它算一步。
 * id 形如 `bot:3:k9x2`（3 = 难度），难度写在 id 里，服务重启后从对局记录恢复也知道它多强。
 */

export const BOT_LEVELS = [1, 2, 3, 4, 5, 6] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];

export const BOT_LEVEL_NAMES: Record<BotLevel, string> = { 1: '入门', 2: '简单', 3: '中等', 4: '困难', 5: '大师', 6: '拟人' };

/**
 * 1–3 用简易算法（任何规则都能用，计算量很小）；4–5 用强引擎（只会标准五子棋）；6 是拟人（human.ts），也用强引擎。
 * 趣味规则只能选 1–3。
 */
export const LOCAL_BOT_LEVELS: readonly BotLevel[] = [1, 2, 3];
/** 困难、大师：按后台的计算量走 Rapfi 最好的点 */
export type StrongBotLevel = 4 | 5;
/** 拟人：像中等水平的真人那样选点、有快有慢 */
export const HUMAN_BOT_LEVEL = 6 satisfies BotLevel;

/** 这套规则下能选的难度 */
export function botLevelsForRule(rule: RuleId): BotLevel[] {
  return getRule(rule).strongEngine ? [...BOT_LEVELS] : [...LOCAL_BOT_LEVELS];
}

export function isBotLevel(v: unknown): v is BotLevel {
  return typeof v === 'number' && (BOT_LEVELS as readonly number[]).includes(v);
}

export function isBotId(id: string | null | undefined): boolean {
  return !!id && id.startsWith('bot:');
}

/** 机器人的难度；不是机器人返回 null */
export function botLevelOf(id: string | null | undefined): BotLevel | null {
  if (!id) return null;
  const m = /^bot:(\d):/.exec(id);
  const lv = m ? Number(m[1]) : NaN;
  return isBotLevel(lv) ? lv : null;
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
