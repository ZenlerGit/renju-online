import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  MATCH_MODES,
  matchRange,
  matchRules,
  newRating,
  quickLevel,
  rankLabel,
  rankOf,
  ratingMode,
  recordLabel,
  ruleReady,
  sanitizeAvatar,
  sanitizeNickname,
  type BalancedCounts,
  type MatchConfig,
  type MatchInfo,
  type MatchMode,
  type MatchReply,
  type Persona,
  type PlayerCard,
  type MatchWant,
  type Rating,
  type RoomMatchView,
  type SiteRule,
} from '@renju/core';
import { balancedCounts } from '../balancedPool.ts';
import type { AccountService, JsonFn } from '../account/routes.ts';
import type { Store } from '../db.ts';
import type { MatchDone } from '../room.ts';
import type { RoomManager } from '../rooms.ts';
import { currentSite } from '../site.ts';
import { pairUp, ratingOf, splitTeams, type Group, type Ticket } from './pair.ts';
import type { PersonaService } from './personas.ts';
import { rateGame } from './rate.ts';

/** 这么久没再来问就当作走了 */
const GONE_MS = 8_000;
/** 开局库有几条，隔这么久重新数 */
const COUNTS_MS = 10_000;

/** 分身差一级，挑人时算差多少分：一个段位 */
const LEVEL_COST = 75;

const modeOn = (cfg: MatchConfig, mode: MatchMode) => (mode === 'quick' ? cfg.quick.enabled : cfg.enabled);

/** 一个人的战绩和段位分 */
export function playerCard(store: Store, id: string): PlayerCard {
  const ratings = Object.fromEntries(Object.entries(store.match.ratings(id)).map(([k, r]) => [k, { score: r.score, games: r.games }]));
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
    return { mode: typeof w.mode === 'string' && Object.hasOwn(MATCH_MODES, w.mode) ? (w.mode as MatchMode) : 'casual', rules: rules.length ? rules : all, size: w.size === 2 ? 2 : 1 };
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
    const cfg = currentSite().match;
    const want = this.want(body.want);
    const wait = (want.mode === 'quick' ? cfg.quick : cfg).botAfterSeconds * 1000 * (0.6 + Math.random() * 0.8);
    return {
      userId,
      nickname: sanitizeNickname(body.nickname) ?? '棋手',
      ...(avatar ? { avatar } : {}),
      want,
      allRules: this.rules().map((r) => r.key),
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
      record: userId ? this.store.getPlayerStats(userId) : { total: 0, wins: 0 },
    };
  }

  private tick(): void {
    const now = Date.now();
    for (const t of this.queue.values()) if (now - t.seen > GONE_MS) this.cancel(t.userId);
    const { match } = currentSite();
    for (const t of this.queue.values()) if (!modeOn(match, t.want.mode)) this.queue.delete(t.userId);
    for (const g of pairUp([...this.queue.values()], match, now)) this.open(g);
  }

  /** 挑几个分身补上：不和他刚遇到过的重样；排位挑分近的，分差超过最宽范围的不要；快速开局按最近的输赢挑强弱差不多的。不够返回 null */
  private helpers(g: Group): (Persona & Pick<Ticket, 'ratings'>)[] | null {
    const cfg = currentSite().match;
    const want = g.players.reduce((sum, p) => sum + ratingOf(p, g.size, cfg).score, 0) / g.players.length;
    const level = g.mode === 'quick' ? g.players.reduce((sum, p) => sum + quickLevel(this.store.match.quickResults(p.userId), cfg.quick.startLevel), 0) / g.players.length : null;
    const list = this.personas.spare().flatMap((p) => {
      const one = { ...p, ratings: this.store.match.ratings(p.id) };
      const far = g.mode === 'rank' ? Math.abs(ratingOf(one, g.size, cfg).score - want) : 0;
      if (far > cfg.range.max) return [];
      return [{ one, cost: far + (level === null ? 0 : Math.abs(p.level - level) * LEVEL_COST) + Math.random() * 150 + (g.players.some((x) => this.met.get(x.userId) === p.id) ? 1e4 : 0) }];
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
      g.mode === 'casual' ? p : { ...p, rank: g.mode === 'rank' ? rankLabel(ratingOf(p, g.size, cfg), cfg.rating) : recordLabel(this.store.getPlayerStats(p.userId)) },
    );
    room.seatMatch(splitTeams(everyone, g.size, cfg), {
      mode: g.mode,
      joinMs: cfg.joinSeconds * 1000,
      done: (game) => {
        this.store.match.finish(matchId, game.id);
        return g.mode === 'rank' ? this.rate(g, game) : undefined;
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

  /** 排位记分，分身也一样涨跌；返回每人的段位变化 */
  private rate(g: Group, { roster, result }: Parameters<MatchDone>[0]): RoomMatchView['changes'] {
    const c = currentSite().match.rating;
    const mode = ratingMode(g.size);
    const team = (ids: string[]) => ids.map((id) => this.store.match.ratings(id)[mode] ?? newRating(c));
    const teams: [Rating[], Rating[]] = [team(roster[0]), team(roster[1])];
    const before = teams.flat();
    const after = rateGame(teams, result.kind === 'draw' ? 0.5 : result.winner === 0 ? 1 : 0, c).flat();
    return Object.fromEntries(
      roster.flat().map((id, i) => {
        const [was, now] = [before[i]!, after[i]!];
        this.store.match.saveRating(id, mode, now);
        return [id, { from: rankLabel(was, c), to: rankLabel(now, c), ...(was.games >= c.placement ? { delta: Math.round(now.score) - Math.round(was.score) } : {}) }];
      }),
    );
  }

  async handle(req: IncomingMessage, res: ServerResponse, url: URL, json: JsonFn, readBody: (limit?: number) => Promise<unknown>): Promise<boolean> {
    if (!/^\/api\/rooms\/match(\/(take|cancel|player))?$/.test(url.pathname)) return false;
    if (url.pathname.endsWith('/player')) return json(res, 200, playerCard(this.store, url.searchParams.get('id') ?? '')), true;
    const userId = this.account.authUserId(req);
    if (req.method === 'GET') return json(res, 200, this.info(userId)), true;
    if (!userId) return json(res, 401, { error: '请刷新页面再试' }), true;
    const body = (await readBody()) as Record<string, unknown>;
    if (url.pathname.endsWith('/cancel')) return this.cancel(userId), json(res, 200, { ok: true }), true;
    const take = url.pathname.endsWith('/take');
    if (!modeOn(currentSite().match, take ? 'casual' : this.want(body.want).mode) || !this.rules().length) return json(res, 403, { error: '匹配现在没开' }), true;
    if (take) {
      const roomId = this.held(userId) ?? this.take(userId, String(body.userId), body);
      return roomId ? json(res, 200, { state: 'found', roomId }) : json(res, 409, { error: '他已经下上了' }), true;
    }
    return json(res, 200, this.poll(userId, body)), true;
  }
}
