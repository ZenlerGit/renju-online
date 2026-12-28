import { matchRange, newRating, ratingMode, type MatchConfig, type MatchPerson, type MatchSize, type MatchWant, type Rating } from '@renju/core';

/** 配对：给在等的人分组，纯计算。谁等得久先给谁找 */

export interface Ticket extends MatchPerson {
  want: MatchWant;
  /** 现在能匹配的全部规则：快速开局等久了，没选的也能配 */
  allRules: string[];
  /** 我的分，键见 ratingMode；没下过的没有 */
  ratings: Record<string, Rating>;
  since: number;
  /** 到这时还没凑齐就让分身上场 */
  helpAt: number;
}

export interface Group {
  mode: MatchWant['mode'];
  rule: string;
  size: MatchSize;
  players: Ticket[];
  /** 真人不够，差几个用分身补 */
  bots: number;
}

export const ratingOf = (p: Pick<Ticket, 'ratings'>, size: MatchSize, cfg: MatchConfig): Rating => p.ratings[ratingMode(size)] ?? newRating(cfg.rating);

const gap = (a: Ticket, b: Ticket, cfg: MatchConfig) => Math.abs(ratingOf(a, a.want.size, cfg).score - ratingOf(b, a.want.size, cfg).score);

/** 合不合适：玩法、人数一样；排位还要分差在范围里，范围按等得久的那个人算 */
function fits(a: Ticket, b: Ticket, cfg: MatchConfig, now: number): boolean {
  if (a.want.mode !== b.want.mode || a.want.size !== b.want.size) return false;
  return a.want.mode !== 'rank' || gap(a, b, cfg) <= matchRange(cfg, now - Math.min(a.since, b.since));
}

/** 现在能接受的规则，自己选的在前 */
function accepts(t: Ticket, { anyRuleSeconds: s }: MatchConfig['quick'], now: number): string[] {
  return t.want.mode === 'quick' && s && now - t.since >= s * 1000 ? [...new Set([...t.want.rules, ...t.allRules])] : t.want.rules;
}

/** 现在能开的局：匹配和快速开局先来先配，排位挑分最近的；等到 helpAt 还凑不齐，就拿合适的人先凑上，差的用分身补 */
export function pairUp(tickets: readonly Ticket[], cfg: MatchConfig, now: number): Group[] {
  const left = [...tickets].sort((a, b) => a.since - b.since);
  const groups: Group[] = [];
  const start = (g: Group) => {
    groups.push(g);
    for (const p of g.players) left.splice(left.indexOf(p), 1);
  };
  for (const a of [...left]) {
    if (!left.includes(a)) continue;
    const { mode, size } = a.want;
    const near = left.filter((b) => b !== a && fits(a, b, cfg, now));
    if (mode === 'rank') near.sort((x, y) => gap(a, x, cfg) - gap(a, y, cfg));
    const options = accepts(a, cfg.quick, now).map((rule): Group => {
      const players = [a, ...near.filter((b) => accepts(b, cfg.quick, now).includes(rule)).slice(0, size * 2 - 1)];
      return { mode, rule, size, players, bots: size * 2 - players.length };
    });
    const full = options.find((g) => g.bots === 0);
    if (full) start(full);
    else if (cfg.bot && now >= a.helpAt && options.length) start(options.reduce((best, g) => (g.bots < best.bots ? g : best)));
  }
  return groups;
}

/** 分到两队：按分从高到低，最高的带最低的，两队差不多强 */
export function splitTeams<P extends Pick<Ticket, 'ratings'>>(players: readonly P[], size: MatchSize, cfg: MatchConfig): [P[], P[]] {
  const teams: [P[], P[]] = [[], []];
  const order = [...players].sort((a, b) => ratingOf(b, size, cfg).score - ratingOf(a, size, cfg).score);
  order.forEach((p, i) => teams[([0, 1, 1, 0] as const)[i % 4]!].push(p));
  return teams;
}
