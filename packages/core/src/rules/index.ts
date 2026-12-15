import { freestyle } from './freestyle.ts';
import { renju } from './renju.ts';
import { reverse } from './reverse.ts';
import { six } from './six.ts';
import type { RuleId, RuleSet } from './types.ts';

export * from './types.ts';
export * from './forced.ts';

const RULES: Record<RuleId, RuleSet> = { freestyle, renju, reverse, six };

export const RULE_IDS = Object.keys(RULES) as RuleId[];

export function getRule(id: RuleId): RuleSet {
  return RULES[id];
}

export function listRules(): RuleSet[] {
  return Object.values(RULES);
}
