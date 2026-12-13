import { freestyle } from './freestyle.ts';
import { renju } from './renju.ts';
import type { RuleId, RuleSet } from './types.ts';

export * from './types.ts';

const RULES: Record<RuleId, RuleSet> = { freestyle, renju };

export function getRule(id: RuleId): RuleSet {
  return RULES[id];
}

export function listRules(): RuleSet[] {
  return Object.values(RULES);
}
