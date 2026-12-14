import { getRule, type RuleId } from './rules/index.ts';
/**
 * 机器人成员：坐在座位上、由服务端引擎代为落子的特殊成员。
 * id 形如 `bot:3:k9x2`（3 = 难度），难度写在 id 里，服务重启后从对局记录恢复也知道它多强。
 */

export const BOT_LEVELS = [1, 2, 3, 4, 5] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];

export const BOT_LEVEL_NAMES: Record<BotLevel, string> = { 1: '入门', 2: '简单', 3: '中等', 4: '困难', 5: '大师' };

/**
 * 1–3 用简易算法（任何规则都能用，计算量很小）；4–5 用强引擎（只会标准五子棋）。
 * 趣味规则只能选 1–3。
 */
export const LOCAL_BOT_LEVELS: readonly BotLevel[] = [1, 2, 3];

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
