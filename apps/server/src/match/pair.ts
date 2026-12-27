import { matchRange, newRating, ratingMode, type MatchConfig, type MatchPerson, type MatchSize, type MatchSpeed, type MatchWant, type Rating } from '@renju/core';

/** 配对：给在等的人分组，纯计算。谁等得久先给谁找 */

export interface Ticket extends MatchPerson {
  want: MatchWant;
  /** 我的分，键见 ratingMode；没下过的没有 */
  ratings: Record<string, Rating>;
  since: number;
}

export interface Group {
  rule: string;
  speed: MatchSpeed;
  size: MatchSize;
  players: Ticket[];
  /** 真人不够，用几个机器人补 */
  bots: number;
}

export const ticketRating = (t: Ticket, g: Pick<Group, 'rule' | 'size'>, cfg: MatchConfig): Rating => t.ratings[ratingMode(g.rule, g.size)] ?? newRating(cfg.rating);

/** 合不合适：都接受这个组合；段位匹配还要分差在范围里，范围按等得久的那个人算 */
function fits(a: Ticket, b: Ticket, g: Pick<Group, 'rule' | 'speed' | 'size'>, cfg: MatchConfig, now: number): boolean {
  if (!b.want.rules.includes(g.rule) || !b.want.speeds.includes(g.speed) || !b.want.sizes.includes(g.size)) return false;
  return cfg.style !== 'rank' || gap(a, b, g, cfg) <= matchRange(cfg, now - Math.min(a.since, b.since));
}

const gap = (a: Ticket, b: Ticket, g: Pick<Group, 'rule' | 'size'>, cfg: MatchConfig) => Math.abs(ticketRating(a, g, cfg).score - ticketRating(b, g, cfg).score);

/**
 * 现在能开的局。应战台不自动配真人，只在到点时补机器人。
 * 一个人等满 botAfterSeconds 还凑不齐，就拿合适的人先凑上，差的用机器人补。
 */
export function pairUp(tickets: readonly Ticket[], cfg: MatchConfig, now: number): Group[] {
  const left = [...tickets].sort((a, b) => a.since - b.since);
  const groups: Group[] = [];
  const start = (g: Group) => {
    groups.push(g);
    for (const p of g.players) left.splice(left.indexOf(p), 1);
  };
  for (const a of [...left]) {
    if (!left.includes(a)) continue;
    const options = a.want.rules.flatMap((rule) =>
      a.want.speeds.flatMap((speed) =>
        a.want.sizes.map((size) => {
          const others = cfg.style === 'board' ? [] : left.filter((b) => b !== a && fits(a, b, { rule, speed, size }, cfg, now));
          if (cfg.style === 'rank') others.sort((x, y) => gap(a, x, { rule, size }, cfg) - gap(a, y, { rule, size }, cfg));
          const players = [a, ...others.slice(0, size * 2 - 1)];
          return { rule, speed, size, players, bots: size * 2 - players.length };
        }),
      ),
    );
    const full = options.find((g) => g.bots === 0);
    if (full) start(full);
    else if (cfg.bot && now - a.since >= cfg.botAfterSeconds * 1000 && options.length) {
      start(options.reduce((best, g) => (g.players.length > best.players.length ? g : best)));
    }
  }
  return groups;
}

/** 分到两队：按分从高到低，最高的带最低的，两队差不多强；差的位置是 null（机器人），当最低的 */
export function splitTeams(g: Group, cfg: MatchConfig): [(Ticket | null)[], (Ticket | null)[]] {
  const teams: [(Ticket | null)[], (Ticket | null)[]] = [[], []];
  const order = [...g.players].sort((a, b) => ticketRating(b, g, cfg).score - ticketRating(a, g, cfg).score);
  for (let i = 0; i < g.size * 2; i++) teams[([0, 1, 1, 0] as const)[i % 4]!].push(order[i] ?? null);
  return teams;
}
