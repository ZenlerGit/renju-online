import type { BalancedCounts, BalancedOpening, RuleId } from '@renju/core';
import type { Store } from './db.ts';

/** 平衡开局库，存在 meta 表里，无禁、有禁各一份 */
export function readBalanced(store: Store, rule: RuleId): BalancedOpening[] {
  try {
    const raw = store.getMeta(`balanced:${rule}`);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as BalancedOpening[]) : [];
  } catch {
    return [];
  }
}

/** 平衡开局库各有几条：按规则、按手数（3 手 / 5 手） */
export function balancedCounts(store: Store): BalancedCounts {
  const by = (rule: RuleId) => {
    const pool = readBalanced(store, rule);
    return { 3: pool.filter((x) => x.stones.length === 3).length, 5: pool.filter((x) => x.stones.length === 5).length };
  };
  return { freestyle: by('freestyle'), renju: by('renju') };
}
