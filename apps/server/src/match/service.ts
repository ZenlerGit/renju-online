import {
  fairWeight,
  matchRange,
  matchRules,
  newRating,
  personaRating,
  rankLabel,
  rankOf,
  rateGame,
  ratingMode,
  ruleReady,
  type FairVerdict,
  sanitizeAvatar,
  sanitizeNickname,
  type BalancedCounts,
  type MatchInfo,
  type MatchReply,
  type Persona,
  type PlayerCard,
  type MatchWant,
  type Rating,
  type RoomMatchView,
  type SiteRule,
} from '@renju/core';
import { balancedCounts } from '../balancedPool.ts';
import type { AccountService } from '../account/routes.ts';
import type { Store } from '../db.ts';
import { readJson, router, send, type Ctx } from '../http.ts';
import type { MatchDone } from '../room.ts';
import type { RoomManager } from '../rooms.ts';
import { currentSite } from '../site.ts';
import { pairUp, ratingOf, splitTeams, type Group, type Ticket } from './pair.ts';
import type { PersonaService } from './personas.ts';

/** 这么久没再来问就当作走了 */
const GONE_MS = 8_000;
/** 开局库有几条，隔这么久重新数 */
const COUNTS_MS = 10_000;

/** 分身 1 对 1、2 对 2 用同一个分 */
const personaRatings = (level: number): Record<string, Rating> => {
  const r = personaRating(level, currentSite().match.rating);
  return { [ratingMode(1)]: r, [ratingMode(2)]: r };
};

/** 一个人的战绩和段位分；排位关着时没有分 */
export function playerCard(store: Store, id: string): PlayerCard {
  const persona = store.personas.list().find((p) => p.id === id);
  const ratings = !currentSite().match.rank ? {} : persona ? personaRatings(persona.level) : store.match.ratings(id);
  return { ...store.getPlayerStats(id), ratings };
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
  private readonly personas: PersonaService;
  /** 每个人上次遇到的分身 */
  private readonly met = new Map<string, string>();

  constructor(store: Store, manager: RoomManager, account: AccountService, personas: PersonaService) {
    this.store = store;
    this.manager = manager;
    this.account = account;
    this.personas = personas;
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

  /** 收拾他想要的：不认识的规则去掉，一个都没有就全都行 */
  private want(raw: unknown): MatchWant {
    const w = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof MatchWant, unknown>>;
    const all = this.rules().map((r) => r.key);
    const rules = Array.isArray(w.rules) ? all.filter((k) => (w.rules as unknown[]).includes(k)) : [];
    return { mode: w.mode === 'rank' && currentSite().match.rank ? 'rank' : 'casual', rules: rules.length ? rules : all, size: w.size === 2 ? 2 : 1 };
  }

  /** 没下完的匹配局 */
  private held(userId: string): string | null {
    const id = this.rooms.get(userId);
    if (id && this.manager.get(id)?.matchHolds(userId)) return id;
    this.rooms.delete(userId);
    return null;
  }

  private ticket(userId: string, body: { nickname?: unknown; avatar?: unknown; want?: unknown }, now: number): Ticket {
    const avatar = sanitizeAvatar(body.avatar);
    const old = this.queue.get(userId);
    const wait = currentSite().match.botAfterSeconds * 1000 * (0.6 + Math.random() * 0.8);
    return {
      userId,
      nickname: sanitizeNickname(body.nickname) ?? '棋手',
      ...(avatar ? { avatar } : {}),
      want: this.want(body.want),
      ratings: this.store.match.ratings(userId),
      since: old?.since ?? now,
      helpAt: old?.helpAt ?? now + wait,
    };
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
    const { score } = ratingOf(mine, mine.want.size, cfg);
    const r = matchRange(cfg, waitedMs);
    return { state: 'waiting', waitedMs, others: this.queue.size - 1, ...(mine.want.mode === 'rank' ? { range: [rankOf(score - r, cfg.rating).name, rankOf(score + r, cfg.rating).name] as [string, string] } : {}) };
  }

  /** 应战：直接和这个在等的人开局。他已经走了或在下了返回 null */
  take(userId: string, foeId: string, body: { nickname?: unknown; avatar?: unknown }): string | null {
    const foe = this.queue.get(foeId);
    if (!foe || foeId === userId || foe.want.mode !== 'casual' || foe.want.size !== 1) return null;
    const me = this.ticket(userId, body, Date.now());
    return this.open({ mode: 'casual', rule: foe.want.rules[0]!, size: 1, players: [foe, me], bots: 0 });
  }

  /** 不等了 */
  cancel(userId: string): void {
    const t = this.queue.get(userId);
    if (!t) return;
    this.queue.delete(userId);
    this.store.match.add({ mode: t.want.mode, rule: t.want.rules[0] ?? '', size: t.want.size, players: [userId], bots: 0, waitedMs: Date.now() - t.since, roomId: null });
  }

  info(userId: string | null): MatchInfo {
    const now = Date.now();
    const others = [...this.queue.values()].filter((t) => t.userId !== userId);
    return {
      waiting: others.length,
      ratings: userId ? playerCard(this.store, userId).ratings : {},
      offers: others.flatMap((t) => (t.want.mode === 'casual' && t.want.size === 1 ? [{ userId: t.userId, nickname: t.nickname, ...(t.avatar ? { avatar: t.avatar } : {}), rules: t.want.rules, waitedMs: now - t.since }] : [])),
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

  /** 挑几个分身补上：不和他刚遇到过的重样；排位挑分近的。不够返回 null */
  private helpers(g: Group): (Persona & Pick<Ticket, 'ratings'>)[] | null {
    const cfg = currentSite().match;
    const want = g.players.reduce((sum, p) => sum + ratingOf(p, g.size, cfg).score, 0) / g.players.length;
    const list = this.personas.spare().map((p) => {
      const one = { ...p, ratings: personaRatings(p.level) };
      const far = g.mode === 'rank' ? Math.abs(ratingOf(one, g.size, cfg).score - want) : 0;
      return { one, cost: far + Math.random() * 150 + (g.players.some((x) => this.met.get(x.userId) === p.id) ? 1e4 : 0) };
    });
    if (list.length < g.bots) return null;
    return list.sort((a, b) => a.cost - b.cost).slice(0, g.bots).map((x) => x.one);
  }

  /** 开房间，把人安排进去；分身不够就先不开，接着等 */
  private open(g: Group): string | null {
    const site = currentSite();
    const cfg = site.match;
    const rule = site.rules.find((r) => r.key === g.rule);
    const helpers = this.helpers(g);
    if (!rule || !helpers) return null;
    const room = this.manager.create(g.players[0]!.userId, {
      name: '匹配对局',
      rule: rule.rule,
      opening: rule.opening,
      teamSizes: [g.size, g.size],
      firstTeam: Math.random() < 0.5 ? 0 : 1,
      clock: { gameSeconds: cfg.clock.minutes * 60, moveSeconds: cfg.clock.moveSeconds, incrementSeconds: 0 },
      undoLimit: 0,
      autoStart: false,
    });
    if (!room) return null;
    const now = Date.now();
    const waitedMs = g.players.reduce((sum, p) => sum + now - p.since, 0) / g.players.length;
    const matchId = this.store.match.add({ mode: g.mode, rule: g.rule, size: g.size, players: g.players.map((p) => p.userId), bots: g.bots, waitedMs, roomId: room.id });
    const everyone = [...g.players, ...helpers.map((p) => ({ userId: p.id, nickname: p.nickname, ...(p.avatar ? { avatar: p.avatar } : {}), ratings: p.ratings }))].map((p) =>
      g.mode === 'rank' ? { ...p, rank: rankLabel(ratingOf(p, g.size, cfg), cfg.rating) } : p,
    );
    const rated = g.mode === 'rank' && g.bots === 0;
    room.seatMatch(splitTeams(everyone, g.size, cfg), {
      joinMs: cfg.joinSeconds * 1000,
      unrated: g.mode === 'rank' && !rated,
      done: (game) => {
        this.store.match.finish(matchId, game.id);
        if (g.mode !== 'rank') return undefined;
        const verdict = this.judge(g, game);
        return rated ? this.rate(g, game, verdict) : undefined;
      },
    });
    for (const p of g.players) {
      this.queue.delete(p.userId);
      this.rooms.set(p.userId, room.id);
      if (helpers[0]) this.met.set(p.userId, helpers[0].id);
    }
    for (const p of helpers) this.personas.send(p, room.id);
    return room.id;
  }

  /** 防刷判断，排位每局下完调一次，有分身的也留记录 */
  private judge(g: Group, game: Parameters<MatchDone>[0]): FairVerdict {
    return this.store.fair.judge(game, g.players.map((p) => p.userId), (id) => this.store.match.ratings(id)[ratingMode(g.size)]?.games ?? 0, currentSite().fair);
  }

  /** 排位记分，防刷生效时按权重打折，权重 0 的人不动；返回每人的段位变化 */
  private rate(g: Group, { roster, result }: Parameters<MatchDone>[0], verdict: FairVerdict): RoomMatchView['changes'] {
    const { match: { rating: c }, fair } = currentSite();
    const mode = ratingMode(g.size);
    const team = (ids: string[]) => ids.map((id) => this.store.match.ratings(id)[mode] ?? newRating(c));
    const teams: [Rating[], Rating[]] = [team(roster[0]), team(roster[1])];
    const before = teams.flat();
    const after = rateGame(teams, result.kind === 'draw' ? 0.5 : result.winner === 0 ? 1 : 0, c).flat();
    return Object.fromEntries(
      roster.flat().map((id, i) => {
        const weight = fairWeight(verdict, id, fair);
        const was = before[i]!;
        const start = Math.round(was.score);
        const now = weight ? { ...after[i]!, score: start + Math.round((after[i]!.score - start) * weight) } : { ...was, score: start };
        if (weight) this.store.match.saveRating(id, mode, now);
        const cut = weight < 1 ? verdict.shares[id]?.why[0] : undefined;
        return [id, { from: rankLabel(was, c), to: rankLabel(now, c), score: now.score, delta: now.score - start, ...(cut ? { cut } : {}) }];
      }),
    );
  }
  /** /api/rooms/match：GET 看情况，POST 排队；/take 接一个在等的人，/cancel 不排了，/player 看一个人的名片 */
  routes() {
    const r = router();
    r.all('/api/rooms/match/player', (c) => send(c, 200, playerCard(this.store, c.req.query('id') ?? '')));
    const handle = async (c: Ctx, what: 'poll' | 'take' | 'cancel') => {
      const userId = this.account.authUserId(c.env.incoming);
      if (c.req.method === 'GET') return send(c, 200, this.info(userId));
      if (!userId) return send(c, 401, { error: '请刷新页面再试' });
      const body = (await readJson(c)) as Record<string, unknown>;
      if (what === 'cancel') {
        this.cancel(userId);
        return send(c, 200, { ok: true });
      }
      if (!currentSite().match.enabled || !this.rules().length) return send(c, 403, { error: '匹配现在没开' });
      if (what === 'take') {
        const roomId = this.held(userId) ?? this.take(userId, String(body.userId), body);
        return roomId ? send(c, 200, { state: 'found', roomId }) : send(c, 409, { error: '他已经下上了' });
      }
      return send(c, 200, this.poll(userId, body));
    };
    r.all('/api/rooms/match', (c) => handle(c, 'poll'));
    r.all('/api/rooms/match/take', (c) => handle(c, 'take'));
    r.all('/api/rooms/match/cancel', (c) => handle(c, 'cancel'));
    return r;
  }
}
