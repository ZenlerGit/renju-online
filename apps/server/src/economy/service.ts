import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  beijingDay,
  dayStart,
  monthStart,
  normalizeEconomy,
  passLevel,
  platformOf,
  type EconomyConfig,
  type EconomyView,
  type GameRecord,
  type PassSlot,
  type PassView,
  type Platform,
  type Reward,
  type TxKind,
} from '@renju/core';
import type { Store } from '../db.ts';
import { readJson, Refuse, router, send, type Ctx } from '../http.ts';
import { RateLimiter } from '../ratelimit.ts';
import { NotEnough, sysAccount, userAccount, type Leg } from './ledger.ts';
import { fakePay, type PayProvider } from './pay.ts';

const META_KEY = 'economy';
const REQ_RE = /^[\w-]{6,64}$/;
const SLOT_RE = /^[fp]([1-9]\d{0,2})$/;

/** 钱包里每种币的变化 → 账本分录：玩家那边变多少，对面的系统账户反过来 */
function legs(uid: string, sys: string, d: { diamond?: number; points?: number }): Leg[] {
  const out: Leg[] = [];
  for (const c of ['diamond', 'points'] as const) {
    const n = d[c] ?? 0;
    if (n) out.push({ account: userAccount(uid, c), currency: c, amount: n }, { account: sysAccount(sys, c), currency: c, amount: -n });
  }
  return out;
}

/**
 * 经济系统：配置、钱包、商店、兑换、通行证、充值订单，对局结束给积分和经验。
 * 余额只在账本里改（ledger.ts），每件事带幂等键，重复请求、重放的对局结算都只算一次。
 */
export class EconomyService {
  private readonly store: Store;
  private cfg: EconomyConfig;
  private readonly providers = new Map<string, PayProvider>([[fakePay.id, fakePay]]);
  /** 账号的年龄；没接实名前一律不知道（null） */
  ageOf: (uid: string) => number | null = () => null;

  private readonly authUserId: (req: IncomingMessage) => string | null;

  constructor(store: Store, authUserId: (req: IncomingMessage) => string | null) {
    this.store = store;
    this.authUserId = authUserId;
    const raw = store.getMeta(META_KEY);
    this.cfg = normalizeEconomy(raw ? (JSON.parse(raw) as unknown) : undefined);
    store.onGameEnd = (g) => {
      try {
        this.onGameEnd(g);
      } catch (e) {
        console.error('经济结算出错', e);
      }
    };
  }

  get config(): EconomyConfig {
    return this.cfg;
  }

  setConfig(v: unknown): EconomyConfig {
    this.cfg = normalizeEconomy(v);
    this.store.setMeta(META_KEY, JSON.stringify(this.cfg));
    return this.cfg;
  }

  addProvider(p: PayProvider): void {
    this.providers.set(p.id, p);
  }

  private get econ() {
    return this.store.econ;
  }

  wallet(uid: string) {
    const l = this.econ.ledger;
    return { diamond: l.balance(userAccount(uid, 'diamond')), points: l.balance(userAccount(uid, 'points')) };
  }

  canPay(platform: Platform): boolean {
    return this.cfg.on && this.cfg.pay[platform];
  }

  private seasonOpen(now: number): boolean {
    const s = this.cfg.season;
    return this.cfg.passOn && now >= s.startAt && now < s.endAt;
  }

  passView(uid: string, now = Date.now()): PassView | null {
    if (!this.cfg.passOn) return null;
    const s = this.cfg.season;
    const p = this.econ.pass(uid, s.id);
    return {
      season: { id: s.id, name: s.name, startAt: s.startAt, endAt: s.endAt, xpPerLevel: s.xpPerLevel, priceDiamonds: s.priceDiamonds, levels: s.levels },
      xp: p.xp,
      level: passLevel(s, p.xp),
      paid: p.paid,
      claimed: p.claimed,
      todayXp: p.day === beijingDay(now) ? p.dayXp : 0,
    };
  }

  view(uid: string, platform: Platform, now = Date.now()): EconomyView {
    const owned = this.econ.items(uid);
    return {
      on: this.cfg.on,
      wallet: this.wallet(uid),
      canPay: this.canPay(platform),
      pointsPerDiamond: this.cfg.pointsPerDiamond,
      packs: this.cfg.packs.filter((p) => p.on).map((p) => ({ ...p, firstBonusLeft: p.firstBonus > 0 && !this.econ.boughtPack(uid, p.id) })),
      items: this.cfg.items.filter((x) => x.on).map((x) => ({ ...x, owned: owned.get(x.id) ?? 0 })),
      pass: this.passView(uid, now),
      todayPoints: this.econ.ledger.gainedSince(uid, 'earn', 'points', dayStart(now)),
      dailyCap: this.cfg.earn.dailyCap,
    };
  }

  /** 发奖励：钱进账本，东西进背包（到了每人上限的不再给） */
  private give(uid: string, r: Reward, tx: { kind: TxKind; idem: string; note: string; ref?: string; by?: string | null }, sys: string, at: number): boolean {
    return this.econ.ledger.atomic(() => {
      const { dup } = this.econ.ledger.post({ ...tx, userId: uid, at }, legs(uid, sys, { diamond: r.diamonds, points: r.points }));
      if (dup) return false;
      if (r.item) {
        const it = this.cfg.items.find((x) => x.id === r.item);
        const have = this.econ.items(uid).get(r.item) ?? 0;
        if (it && (it.limit === 0 || have < it.limit)) this.econ.addItem(uid, r.item, 1, at);
      }
      return true;
    });
  }

  // ---------- 玩家的操作；出错 throw Refuse，文字给玩家看 ----------

  buy(uid: string, itemId: string, req: string, now = Date.now()): void {
    const it = this.cfg.items.find((x) => x.id === itemId && x.on && !x.passOnly);
    if (!it) throw new Refuse(404, '这件东西下架了');
    const idem = `buy:${uid}:${req}`;
    this.econ.ledger.atomic(() => {
      if (this.econ.ledger.has(idem)) return;
      const have = this.econ.items(uid).get(it.id) ?? 0;
      if (it.limit && have >= it.limit) throw new Refuse(409, '已经有了');
      const { dup } = this.econ.ledger.post({ kind: 'buy', idem, userId: uid, ref: it.id, note: it.name, at: now }, legs(uid, 'shop', { [it.currency]: -it.price }));
      if (!dup) this.econ.addItem(uid, it.id, 1, now);
    });
  }

  exchange(uid: string, diamonds: number, req: string, now = Date.now()): void {
    const rate = this.cfg.pointsPerDiamond;
    if (!rate) throw new Refuse(403, '现在不能兑换');
    if (!Number.isSafeInteger(diamonds) || diamonds < 1 || diamonds > 100_000) throw new Refuse(400, '数量不对');
    const l = this.econ.ledger;
    l.post({ kind: 'exchange', idem: `exchange:${uid}:${req}`, userId: uid, note: `${diamonds} 钻石换 ${diamonds * rate} 积分`, at: now }, [
      ...legs(uid, 'exchange', { diamond: -diamonds }),
      ...legs(uid, 'exchange', { points: diamonds * rate }),
    ]);
  }

  /** 买进阶：每个赛季每人只记一笔，重复点也只扣一次 */
  buyPass(uid: string, platform: Platform, now = Date.now()): void {
    const s = this.cfg.season;
    if (!this.seasonOpen(now)) throw new Refuse(403, '赛季没开着');
    if (!this.canPay(platform)) throw new Refuse(403, '这里不能买', { reason: 'platform' });
    this.econ.ledger.atomic(() => {
      const p = this.econ.pass(uid, s.id);
      if (p.paid) return;
      this.econ.ledger.post({ kind: 'pass', idem: `pass-buy:${uid}:${s.id}`, userId: uid, ref: s.id, note: `${s.name}进阶`, at: now }, legs(uid, 'pass', { diamond: -s.priceDiamonds }));
      this.econ.savePass(uid, s.id, { ...p, paid: true });
    });
  }

  claim(uid: string, slot: string, now = Date.now()): Reward {
    const m = SLOT_RE.exec(slot);
    const s = this.cfg.season;
    if (!this.cfg.passOn || !m || now < s.startAt) throw new Refuse(400, '领不了');
    const n = Number(m[1]);
    const lv = s.levels[n - 1];
    const paidLine = slot[0] === 'p';
    const reward = lv ? (paidLine ? lv.paid : lv.free) : null;
    if (!reward) throw new Refuse(404, '这一格没有奖励');
    return this.econ.ledger.atomic(() => {
      const p = this.econ.pass(uid, s.id);
      if (passLevel(s, p.xp) < n) throw new Refuse(403, '等级还不够');
      if (paidLine && !p.paid) throw new Refuse(403, '要先买进阶');
      if (p.claimed.includes(slot as PassSlot)) throw new Refuse(409, '领过了');
      this.give(uid, reward, { kind: 'pass', idem: `pass-claim:${uid}:${s.id}:${slot}`, note: `${s.name}第 ${n} 级${paidLine ? '进阶' : ''}奖励`, ref: s.id }, 'pass', now);
      this.econ.savePass(uid, s.id, { ...p, claimed: [...p.claimed, slot as PassSlot] });
      return reward;
    });
  }

  /** 未成年人充值限额；没开防沉迷时不管 */
  private checkMinor(uid: string, priceFen: number, now: number): void {
    const m = this.cfg.minor;
    if (!m.on) return;
    const age = this.ageOf(uid);
    if (age === null) throw new Refuse(403, '先实名认证再充值', { reason: 'realname' });
    if (age >= 18) return;
    if (age < 8) throw new Refuse(403, '未满 8 岁不能充值', { reason: 'minor' });
    const lim = age < 16 ? m.under16 : m.under18;
    if (priceFen > lim.once) throw new Refuse(403, '超过未成年人单次充值上限', { reason: 'minor' });
    if (this.econ.paidSince(uid, monthStart(now)) + priceFen > lim.month) throw new Refuse(403, '超过未成年人本月充值上限', { reason: 'minor' });
  }

  /** 下单；假支付直接到账 */
  async order(uid: string, packId: string, platform: Platform, now = Date.now()) {
    const pack = this.cfg.packs.find((p) => p.id === packId && p.on);
    if (!pack) throw new Refuse(404, '这一档下架了');
    if (!this.canPay(platform)) throw new Refuse(403, '这里不能充值', { reason: 'platform' });
    if (!this.cfg.fakePay) throw new Refuse(503, '充值还没开通');
    this.checkMinor(uid, pack.priceFen, now);
    const provider = this.providers.get('fake')!;
    const bonus = this.econ.boughtPack(uid, pack.id) ? 0 : pack.firstBonus;
    const order = { id: `o${now.toString(36)}${randomBytes(5).toString('hex')}`, at: now, userId: uid, packId: pack.id, priceFen: pack.priceFen, diamonds: pack.diamonds + bonus, status: 'created' as const, provider: provider.id, platform, paidAt: null };
    this.econ.addOrder(order);
    const started = await provider.start(order);
    if (started.done) this.completeOrder(order.id, 'fake', now);
    return { order: this.econ.order(order.id)!, params: started.params ?? null };
  }

  /** 渠道说付成了：到账，同一张单只到一次 */
  completeOrder(orderId: string, ref: string, now = Date.now()): boolean {
    return this.econ.ledger.atomic(() => {
      const o = this.econ.order(orderId);
      if (!o || o.status !== 'created') return false;
      const { dup } = this.econ.ledger.post({ kind: 'pay', idem: `order:${o.id}`, userId: o.userId, ref: o.id, note: `充值 ${o.priceFen / 100} 元`, at: now }, legs(o.userId, 'pay', { diamond: o.diamonds }));
      this.econ.setOrder(o.id, 'paid', { paidAt: now, providerRef: ref });
      return !dup;
    });
  }

  /** 退款：把这单的钻石扣回；钻石已经花掉的退不了 */
  refund(orderId: string, by: string, now = Date.now()): void {
    this.econ.ledger.atomic(() => {
      const o = this.econ.order(orderId);
      if (!o || o.status !== 'paid') throw new Refuse(404, '这张单不能退');
      try {
        this.econ.ledger.post({ kind: 'refund', idem: `refund:${o.id}`, userId: o.userId, ref: o.id, note: `退款 ${o.priceFen / 100} 元`, by, at: now }, legs(o.userId, 'pay', { diamond: -o.diamonds }));
      } catch (e) {
        if (e instanceof NotEnough) throw new Refuse(409, '钻石已经花掉了，扣不回来');
        throw e;
      }
      this.econ.setOrder(o.id, 'refunded');
    });
  }

  /** 后台手动加减；减到负数不行 */
  grant(uid: string, d: { diamond: number; points: number }, note: string, req: string, by: string, now = Date.now()): void {
    try {
      this.econ.ledger.post({ kind: 'grant', idem: `grant:${req}`, userId: uid, note, by, at: now }, legs(uid, 'grant', d));
    } catch (e) {
      if (e instanceof NotEnough) throw new Refuse(409, '余额不够扣');
      throw e;
    }
  }

  /** 对局结束：每个真人按输赢给积分（每天有上限），给通行证经验；同一盘只算一次 */
  onGameEnd(g: GameRecord, now = Date.now()): void {
    const c = this.cfg;
    if (!c.on || !g.result || g.actions.length < c.earn.minMoves) return;
    const hasBot = [...g.roster[0], ...g.roster[1]].some((id) => !!id && id.startsWith('bot:'));
    const rate = hasBot ? c.earn.botRate : 1;
    const today = beijingDay(now);
    for (const team of [0, 1] as const) {
      for (const uid of g.roster[team] ?? []) {
        if (!uid || uid.startsWith('bot:')) continue;
        const won = g.result.kind === 'win' && g.result.winner === team;
        const base = g.result.kind === 'draw' ? c.earn.draw : won ? c.earn.win : c.earn.loss;
        const room = Math.max(0, c.earn.dailyCap - this.econ.ledger.gainedSince(uid, 'earn', 'points', dayStart(now)));
        const points = Math.min(room, Math.round(base * rate));
        this.econ.ledger.atomic(() => {
          const { dup } = this.econ.ledger.post({ kind: 'earn', idem: `game:${g.id}:${uid}`, userId: uid, ref: g.id, note: won ? '赢了一盘' : g.result!.kind === 'draw' ? '和棋' : '下完一盘', at: now }, legs(uid, 'earn', { points }));
          if (dup || !this.seasonOpen(now)) return;
          const s = c.season;
          const p = this.econ.pass(uid, s.id);
          const fresh = p.day !== today;
          const dayXp = fresh ? 0 : p.dayXp;
          const dayWin = fresh ? false : p.dayWin;
          const want = Math.round((c.xp.game + (won ? c.xp.win : 0)) * rate) + (won && !dayWin ? c.xp.firstWin : 0);
          const add = Math.max(0, Math.min(want, c.xp.dailyCap - dayXp));
          this.econ.savePass(uid, s.id, { ...p, xp: p.xp + add, day: today, dayXp: dayXp + add, dayWin: dayWin || won });
        });
      }
    }
  }

  // ---------- 接口 ----------

  private platform(c: Ctx): Platform {
    return platformOf(c.req.header('user-agent') ?? '', c.req.header('x-client'));
  }

  private me(c: Ctx): string {
    const uid = this.authUserId(c.env.incoming);
    if (!uid) throw new Refuse(401, '先登录');
    if (!this.cfg.on) throw new Refuse(404, '商城没开');
    return uid;
  }

  routes() {
    const limiter = new RateLimiter(60, 60_000);
    const r = router();
    r.use('/api/econ/*', async (c, next) => {
      const uid = this.authUserId(c.env.incoming) ?? 'anon';
      if (!limiter.hit(uid)) return send(c, 429, { error: '点太快了，等一下' });
      await next();
    });
    r.get('/api/econ', (c) => {
      const uid = this.authUserId(c.env.incoming);
      if (!this.cfg.on || !uid) return send(c, 200, { on: false });
      return send(c, 200, this.view(uid, this.platform(c)));
    });
    r.get('/api/econ/ledger', (c) => {
      const uid = this.me(c);
      const before = Number(c.req.query('before')) || undefined;
      return send(c, 200, { rows: this.econ.ledger.history(uid, { before, limit: 30 }) });
    });
    const body = async (c: Ctx) => (await readJson(c)) as Record<string, unknown>;
    const reqOf = (b: Record<string, unknown>): string => {
      if (typeof b.req !== 'string' || !REQ_RE.test(b.req)) throw new Refuse(400, '请求不对');
      return b.req;
    };
    const refuseNotEnough = <T>(fn: () => T): T => {
      try {
        return fn();
      } catch (e) {
        if (e instanceof NotEnough) throw new Refuse(409, e.currency === 'diamond' ? '钻石不够' : '积分不够', { reason: `not-enough-${e.currency}` });
        throw e;
      }
    };
    r.post('/api/econ/buy', async (c) => {
      const uid = this.me(c);
      const b = await body(c);
      refuseNotEnough(() => this.buy(uid, String(b.item), reqOf(b)));
      return send(c, 200, this.view(uid, this.platform(c)));
    });
    r.post('/api/econ/exchange', async (c) => {
      const uid = this.me(c);
      const b = await body(c);
      refuseNotEnough(() => this.exchange(uid, Number(b.diamonds), reqOf(b)));
      return send(c, 200, this.view(uid, this.platform(c)));
    });
    r.post('/api/econ/pass/buy', async (c) => {
      const uid = this.me(c);
      refuseNotEnough(() => this.buyPass(uid, this.platform(c)));
      return send(c, 200, this.view(uid, this.platform(c)));
    });
    r.post('/api/econ/pass/claim', async (c) => {
      const uid = this.me(c);
      const b = await body(c);
      const reward = this.claim(uid, String(b.slot));
      return send(c, 200, { reward, view: this.view(uid, this.platform(c)) });
    });
    r.post('/api/econ/order', async (c) => {
      const uid = this.me(c);
      const b = await body(c);
      const got = await this.order(uid, String(b.pack), this.platform(c));
      return send(c, 200, { ...got, view: this.view(uid, this.platform(c)) });
    });
    // 真支付渠道的回调：验签后到账
    r.post('/api/econ/pay/notify/:provider', async (c) => {
      const p = this.providers.get(c.req.param('provider'));
      if (!p) return send(c, 404, { error: 'no-provider' });
      const got = await p.verify(await c.req.text(), c.req.header());
      if (!got) return send(c, 400, { error: 'bad-sign' });
      if (got.ok) this.completeOrder(got.orderId, got.ref);
      else this.econ.setOrder(got.orderId, 'failed', { providerRef: got.ref });
      return send(c, 200, { ok: true });
    });
    return r;
  }

  /** 后台：/api/manage/economy 开头，isAuthed 是后台的登录检查 */
  manageRoutes(isAuthed: (c: Ctx) => boolean) {
    const r = router();
    r.use('/api/manage/economy/*', async (c, next) => {
      if (!isAuthed(c)) return send(c, 401, { error: '请先登录' });
      await next();
    });
    r.use('/api/manage/economy', async (c, next) => {
      if (!isAuthed(c)) return send(c, 401, { error: '请先登录' });
      await next();
    });
    r.get('/api/manage/economy', (c) => send(c, 200, this.cfg));
    r.put('/api/manage/economy', async (c) => send(c, 200, this.setConfig(await readJson(c, 256 * 1024))));
    r.get('/api/manage/economy/user', (c) => {
      const q = (c.req.query('q') ?? '').trim();
      const uid = this.store.findUserId(q);
      if (!uid) return send(c, 404, { error: '没找到这个玩家' });
      return send(c, 200, {
        userId: uid,
        nickname: this.store.nicknameOf(uid),
        wallet: this.wallet(uid),
        items: [...this.econ.items(uid)].map(([id, n]) => ({ id, n })),
        pass: this.passView(uid),
        history: this.econ.ledger.history(uid, { limit: 100 }),
        orders: this.econ.orders({ userId: uid, limit: 50 }),
      });
    });
    r.post('/api/manage/economy/grant', async (c) => {
      const b = (await readJson(c)) as Record<string, unknown>;
      const uid = typeof b.userId === 'string' ? this.store.findUserId(b.userId) : null;
      if (!uid) throw new Refuse(404, '没找到这个玩家');
      const diamond = Math.trunc(Number(b.diamond) || 0);
      const points = Math.trunc(Number(b.points) || 0);
      if (!diamond && !points) throw new Refuse(400, '数量是 0');
      if (Math.abs(diamond) > 1_000_000 || Math.abs(points) > 10_000_000) throw new Refuse(400, '数量太大');
      const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 60) : '后台加减';
      if (typeof b.req !== 'string' || !REQ_RE.test(b.req)) throw new Refuse(400, '请求不对');
      this.grant(uid, { diamond, points }, note, b.req, 'admin');
      return send(c, 200, { wallet: this.wallet(uid) });
    });
    r.get('/api/manage/economy/ledger', (c) => {
      const kind = c.req.query('kind') as TxKind | undefined;
      const user = c.req.query('user') || undefined;
      return send(c, 200, { rows: this.econ.ledger.recent({ kind: kind || undefined, userId: user, limit: 300 }) });
    });
    r.get('/api/manage/economy/orders', (c) => send(c, 200, { orders: this.econ.orders({ limit: 300 }) }));
    r.post('/api/manage/economy/refund', async (c) => {
      const b = (await readJson(c)) as Record<string, unknown>;
      this.refund(String(b.orderId), 'admin');
      return send(c, 200, { ok: true });
    });
    r.get('/api/manage/economy/verify', (c) => send(c, 200, { ...this.econ.ledger.verify(), system: this.econ.ledger.systemBalances() }));
    return r;
  }
}
