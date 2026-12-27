import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  matchRange,
  matchRules,
  newRating,
  rankLabel,
  rankOf,
  ratingMode,
  ruleReady,
  sanitizeAvatar,
  sanitizeNickname,
  type BalancedCounts,
  type MatchInfo,
  type MatchReply,
  type MatchSize,
  type MatchSpeed,
  type MatchWant,
  type RoomMatchView,
  type SiteRule,
} from '@renju/core';
import { balancedCounts } from '../balancedPool.ts';
import type { AccountService, JsonFn } from '../account/routes.ts';
import type { Store } from '../db.ts';
import type { MatchDone } from '../room.ts';
import type { RoomManager } from '../rooms.ts';
import { currentSite } from '../site.ts';
import { pairUp, splitTeams, ticketRating, type Group, type Ticket } from './pair.ts';
import { rateGame } from './rate.ts';

/** 这么久没再来问就当作走了 */
const GONE_MS = 8_000;
/** 开局库有几条，隔这么久重新数 */
const COUNTS_MS = 10_000;

/** 从收到的数组里挑出认识的，一个都没有就用 or */
function picks<T>(raw: unknown, known: readonly T[], or: T[]): T[] {
  const list = Array.isArray(raw) ? known.filter((x) => raw.includes(x)) : [];
  return list.length ? list : or;
}

/**
 * 匹配：玩家每秒来问一次就是在排队，配上了告诉他房间号，进房后由房间等人到齐、开局。
 * 排队的人只在内存里，服务重启后网页接着问就又排上了。
 */
export class MatchService {
  private readonly queue = new Map<string, Ticket & { seen: number }>();
  /** 每个人最近配到的房间 */
  private readonly rooms = new Map<string, string>();
  private counts: { at: number; n: BalancedCounts } | null = null;
  private readonly timer: NodeJS.Timeout;
  private readonly store: Store;
  private readonly manager: RoomManager;
  private readonly account: AccountService;

  constructor(store: Store, manager: RoomManager, account: AccountService) {
    this.store = store;
    this.manager = manager;
    this.account = account;
    this.timer = setInterval(() => this.tick(), 1_000);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** 现在能匹配的规则：开不了局的（开局库空着、边角点没标）不算 */
  private rules(): SiteRule[] {
    const site = currentSite();
    const now = Date.now();
    if (!this.counts || now - this.counts.at > COUNTS_MS) this.counts = { at: now, n: balancedCounts(this.store) };
    const full = { ...site, balancedCounts: this.counts.n };
    return matchRules(site.match, site.rules).filter((r) => ruleReady(full, r));
  }

  /** 按现在的做法收拾他想要的：一键全都行，段位选一个规则、一种人数，应战台选一个规则，这三种都是快棋；自己挑照他勾的 */
  private want(raw: unknown): MatchWant {
    const w = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof MatchWant, unknown>>;
    const all = this.rules().map((r) => r.key);
    const { style } = currentSite().match;
    if (style === 'pick') return { rules: picks(w.rules, all, all), speeds: picks<MatchSpeed>(w.speeds, ['fast', 'slow'], ['fast']), sizes: picks<MatchSize>(w.sizes, [1, 2], [1]) };
    return { rules: style === 'quick' ? all : picks(w.rules, all, all).slice(0, 1), speeds: ['fast'], sizes: style === 'rank' ? picks<MatchSize>(w.sizes, [1, 2], [1]).slice(0, 1) : [1] };
  }

  /** 没下完的匹配局 */
  private held(userId: string): string | null {
    const id = this.rooms.get(userId);
    if (id && this.manager.get(id)?.matchHolds(userId)) return id;
    this.rooms.delete(userId);
    return null;
  }

  private ticket(userId: string, body: { nickname?: unknown; avatar?: unknown; want?: unknown }, now: number): Ticket {
    const want = this.want(body.want);
    const ratings = this.store.match.ratings(userId);
    const avatar = sanitizeAvatar(body.avatar);
    const { style, rating } = currentSite().match;
    const rank = style === 'rank' ? rankLabel(ratings[ratingMode(want.rules[0]!, want.sizes[0]!)] ?? newRating(rating), rating) : undefined;
    return { userId, nickname: sanitizeNickname(body.nickname) ?? '棋手', ...(avatar ? { avatar } : {}), ...(rank ? { rank } : {}), want, ratings, since: this.queue.get(userId)?.since ?? now };
  }

  /** 排队，或者告诉服务器我还在等 */
  poll(userId: string, body: { nickname?: unknown; avatar?: unknown; want?: unknown }): MatchReply {
    const now = Date.now();
    const at = this.held(userId);
    if (at) return { state: 'found', roomId: at };
    const mine = { ...this.ticket(userId, body, now), seen: now };
    this.queue.set(userId, mine);
    this.tick();
    const room = this.held(userId);
    if (room) return { state: 'found', roomId: room };
    const cfg = currentSite().match;
    const waitedMs = now - mine.since;
    const score = ticketRating(mine, { rule: mine.want.rules[0]!, size: mine.want.sizes[0]! }, cfg).score;
    const r = matchRange(cfg, waitedMs);
    return { state: 'waiting', waitedMs, others: this.queue.size - 1, ...(cfg.style === 'rank' ? { range: [rankOf(score - r, cfg.rating).name, rankOf(score + r, cfg.rating).name] as [string, string] } : {}) };
  }

  /** 应战：直接和台上这个人开局。他已经走了或在下了返回 null */
  take(userId: string, foeId: string, body: { nickname?: unknown; avatar?: unknown }): string | null {
    const foe = this.queue.get(foeId);
    if (!foe || foeId === userId) return null;
    const me = this.ticket(userId, body, Date.now());
    return this.open({ rule: foe.want.rules[0]!, speed: 'fast', size: 1, players: [foe, me], bots: 0 });
  }

  /** 不等了 */
  cancel(userId: string): void {
    const t = this.queue.get(userId);
    if (!t) return;
    this.queue.delete(userId);
    this.store.match.add({ style: currentSite().match.style, rule: t.want.rules[0] ?? '', size: t.want.sizes[0]!, players: [userId], bots: 0, waitedMs: Date.now() - t.since, roomId: null });
  }

  info(userId: string | null): MatchInfo {
    const { style } = currentSite().match;
    const now = Date.now();
    const others = [...this.queue.values()].filter((t) => t.userId !== userId);
    return {
      waiting: others.length,
      ratings: userId && style === 'rank' ? Object.fromEntries(Object.entries(this.store.match.ratings(userId)).map(([k, r]) => [k, { score: r.score, games: r.games }])) : {},
      offers: style === 'board' ? others.map((t) => ({ userId: t.userId, nickname: t.nickname, ...(t.avatar ? { avatar: t.avatar } : {}), rule: t.want.rules[0]!, waitedMs: now - t.since })) : [],
      roomId: userId ? this.held(userId) : null,
    };
  }

  private tick(): void {
    const now = Date.now();
    for (const t of this.queue.values()) if (now - t.seen > GONE_MS) this.cancel(t.userId);
    const { match } = currentSite();
    if (!match.enabled) return this.queue.clear();
    for (const g of pairUp([...this.queue.values()], match, now)) this.open(g);
  }

  /** 开房间，把人和机器人安排进去 */
  private open(g: Group): string | null {
    const site = currentSite();
    const cfg = site.match;
    const rule = site.rules.find((r) => r.key === g.rule);
    const clock = cfg.clock[g.speed];
    const room =
      rule &&
      this.manager.create(g.players[0]!.userId, {
        name: '匹配对局',
        rule: rule.rule,
        opening: rule.opening,
        teamSizes: [g.size, g.size],
        firstTeam: Math.random() < 0.5 ? 0 : 1,
        clock: { gameSeconds: clock.minutes * 60, moveSeconds: clock.moveSeconds, incrementSeconds: 0 },
        undoLimit: 0,
        autoStart: false,
      });
    if (!room) return null;
    const now = Date.now();
    const waitedMs = g.players.reduce((sum, p) => sum + now - p.since, 0) / g.players.length;
    const matchId = this.store.match.add({ style: cfg.style, rule: g.rule, size: g.size, players: g.players.map((p) => p.userId), bots: g.bots, waitedMs, roomId: room.id });
    const rated = g.bots === 0 || cfg.rating.botCounts;
    room.seatMatch(splitTeams(g, cfg), {
      joinMs: cfg.joinSeconds * 1000,
      done: (game) => {
        this.store.match.finish(matchId, game.id);
        return rated ? this.rate(g, game) : undefined;
      },
    });
    for (const p of g.players) {
      this.queue.delete(p.userId);
      this.rooms.set(p.userId, room.id);
    }
    return room.id;
  }

  /** 记分，四种做法都记；只有段位匹配把变化告诉玩家 */
  private rate(g: Group, { roster, result }: Parameters<MatchDone>[0]): RoomMatchView['changes'] {
    const { style, rating: c } = currentSite().match;
    const mode = ratingMode(g.rule, g.size);
    const people = new Set(g.players.map((p) => p.userId));
    const bot = { ...newRating(c), score: c.botScore, rd: c.minSpread };
    const team = (ids: string[]) => ids.map((id) => (people.has(id) ? (this.store.match.ratings(id)[mode] ?? newRating(c)) : bot));
    const before = [team(roster[0]), team(roster[1])].flat();
    const after = rateGame([team(roster[0]), team(roster[1])], result.kind === 'draw' ? 0.5 : result.winner === 0 ? 1 : 0, c).flat();
    const changes: NonNullable<RoomMatchView['changes']> = {};
    roster.flat().forEach((id, i) => {
      if (!people.has(id)) return;
      const [was, now] = [before[i]!, after[i]!];
      this.store.match.saveRating(id, mode, now);
      changes[id] = { from: rankLabel(was, c), to: rankLabel(now, c), ...(was.games >= c.placement ? { delta: Math.round(now.score) - Math.round(was.score) } : {}) };
    });
    return style === 'rank' ? changes : undefined;
  }

  async handle(req: IncomingMessage, res: ServerResponse, url: URL, json: JsonFn, readBody: (limit?: number) => Promise<unknown>): Promise<boolean> {
    if (!/^\/api\/rooms\/match(\/(take|cancel))?$/.test(url.pathname)) return false;
    const userId = this.account.authUserId(req);
    if (req.method === 'GET') return json(res, 200, this.info(userId)), true;
    if (!userId) return json(res, 401, { error: '请刷新页面再试' }), true;
    const body = (await readBody()) as Record<string, unknown>;
    if (url.pathname.endsWith('/cancel')) return this.cancel(userId), json(res, 200, { ok: true }), true;
    if (!currentSite().match.enabled || !this.rules().length) return json(res, 403, { error: '匹配现在没开' }), true;
    if (url.pathname.endsWith('/take')) {
      const roomId = this.held(userId) ?? this.take(userId, String(body.userId), body);
      return roomId ? json(res, 200, { state: 'found', roomId }) : json(res, 409, { error: '他已经下上了' }), true;
    }
    return json(res, 200, this.poll(userId, body)), true;
  }
}
