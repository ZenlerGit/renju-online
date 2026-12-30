import { randomUUID } from 'node:crypto';
import {
  AGE_BANDS,
  beijingDay,
  packCoins,
  rechargeBlock,
  type AgeBand,
  type Channel,
  type EconomyConfig,
  type EconomyView,
  type EnergyPlay,
  type ShopSlot,
  type TaskKind,
} from '@renju/core';
import type { AccountService } from '../account/routes.ts';
import type { Store } from '../db.ts';
import { readJson, Refuse, router, send, type Ctx } from '../http.ts';
import { currentSite } from '../site.ts';
import { fakePay, type PayProvider } from './pay.ts';
import type { EconomyStore, Order } from './store.ts';

const DAY = 86_400_000;
const SHORT = '体力不够';
const POOR = '金币不够';

/** 从哪打开的 */
export function channelOf(ua = '', client = ''): Channel {
  if (client === 'minigame' || /miniProgram/i.test(ua)) return 'minigame';
  return /RenjuApp/.test(ua) ? 'app' : /MicroMessenger/.test(ua) ? 'wechat' : 'web';
}

const dayStart = (day: string) => Date.parse(`${day}T00:00:00+08:00`);

/** 金币和体力：签到、任务、买外观、买体力、看广告、充值，和各玩法开始扣、赢了给 */
export class EconomyService {
  private readonly db: EconomyStore;
  private readonly account: AccountService;
  private readonly provider: PayProvider;
  /** 正在看的广告：看完来领时核对够不够秒数 */
  private readonly ads = new Map<string, { id: string; at: number }>();

  constructor(store: Store, account: AccountService, provider: PayProvider = fakePay(() => currentSite().economy.pay.fake)) {
    this.db = store.economy;
    this.account = account;
    this.provider = provider;
  }

  private get cfg(): EconomyConfig {
    return currentSite().economy;
  }

  // ---------- 体力 ----------

  /** 新人几天内不扣，到什么时候；不是新人返回 null */
  private freeUntil(id: string, now: number): number | null {
    const until = this.db.createdAt(id) + this.cfg.energy.newbieDays * DAY;
    return until > now ? until : null;
  }

  /** 够不够玩一次 */
  canPlay(id: string, play: EnergyPlay, now = Date.now()): boolean {
    const c = this.cfg;
    const { cost } = c.energy.plays[play];
    return !c.enabled || !cost || !!this.freeUntil(id, now) || this.db.wallet(id, c.energy, now).energy.value >= cost;
  }

  /** 开始玩一次，扣体力。同一个 ref 只扣一次；不够返回 false。force：不够也算开始，有多少扣多少 */
  start(id: string, play: EnergyPlay, ref: string, force = false, now = Date.now()): boolean {
    const c = this.cfg;
    if (!c.enabled || this.db.opened(id, play, ref)) return true;
    return this.db.tx(() => {
      const have = this.db.wallet(id, c.energy, now).energy.value;
      const cost = this.freeUntil(id, now) ? 0 : force ? Math.min(have, c.energy.plays[play].cost) : c.energy.plays[play].cost;
      if (cost && this.db.add(id, 'energy', { delta: -cost, reason: 'play', ref: `${play}:${ref}` }, c.energy, now) === 'short') return false;
      this.db.open(id, play, ref, now);
      return true;
    });
  }

  /** 赢了、做对了：退体力、给金币，一天的金币有上限。没开始过的、领过的不算 */
  win(id: string, play: EnergyPlay, ref: string, now = Date.now()): void {
    const c = this.cfg;
    if (!c.enabled) return;
    this.db.tx(() => {
      const day = beijingDay(now);
      if (!this.db.won(id, play, ref, day)) return;
      const { back, coins } = c.energy.plays[play];
      const key = `${play}:${ref}`;
      if (back && this.db.has(id, 'energy', 'play', key)) this.db.add(id, 'energy', { delta: back, reason: 'back', ref: key }, c.energy, now);
      const give = Math.min(coins, c.playCoinsPerDay - this.db.sum(id, 'coin', 'win', day).total);
      if (give > 0) this.db.add(id, 'coin', { delta: give, reason: 'win', ref: key }, c.energy, now);
    });
  }

  // ---------- 看 ----------

  private taskDone(id: string, kind: TaskKind, day: string): number {
    if (kind === 'puzzle') return this.db.wonToday(id, ['puzzle'], day);
    if (kind === 'win') return this.db.wonToday(id, ['rank', 'casual'], day);
    return this.db.gamesSince(id, dayStart(day), this.cfg.minMoves);
  }

  private payOpen(channel: Channel): boolean {
    return this.cfg.pay.on[channel] && this.provider.ready();
  }

  view(id: string, channel: Channel, now = Date.now()): EconomyView {
    const c = this.cfg;
    const day = beijingDay(now);
    const w = this.db.wallet(id, c.energy, now);
    const items = this.db.items(id);
    const worn: Partial<Record<ShopSlot, string>> = {};
    for (const x of items) {
      const slot = x.worn && c.shop.find((s) => s.id === x.id)?.slot;
      if (slot) worn[slot] = x.id;
    }
    return {
      coins: w.coins,
      energy: {
        value: w.energy.value,
        max: c.energy.max,
        nextMs: w.energy.value >= c.energy.max ? 0 : w.energy.at + c.energy.minutes * 60_000 - now,
        freeUntil: this.freeUntil(id, now),
      },
      sign: { rewards: c.sign, count: this.db.sum(id, 'coin', 'sign').n, today: this.db.has(id, 'coin', 'sign', day) },
      tasks: c.tasks.filter((t) => t.on).map((t) => ({ kind: t.kind, need: t.need, coins: t.coins, done: Math.min(t.need, this.taskDone(id, t.kind, day)), got: this.db.has(id, 'coin', 'task', `${day}:${t.kind}`) })),
      packsLeft: Math.max(0, c.energy.packPerDay - this.db.sum(id, 'energy', 'pack', day).n),
      adsLeft: c.ads.on[channel] ? Math.max(0, c.ads.perDay - this.db.sum(id, 'energy', 'ad', day).n) : 0,
      owned: items.map((x) => x.id),
      worn,
      pay: this.payOpen(channel),
    };
  }

  // ---------- 玩家能做的 ----------

  sign(id: string, now = Date.now()): void {
    const n = this.db.sum(id, 'coin', 'sign').n;
    this.db.add(id, 'coin', { delta: this.cfg.sign[n % 7]!, reason: 'sign', ref: beijingDay(now) }, this.cfg.energy, now);
  }

  task(id: string, kind: unknown, now = Date.now()): void {
    const t = this.cfg.tasks.find((x) => x.on && x.kind === kind);
    const day = beijingDay(now);
    if (!t || this.taskDone(id, t.kind, day) < t.need) throw new Refuse(409, '还没做完');
    this.db.add(id, 'coin', { delta: t.coins, reason: 'task', ref: `${day}:${t.kind}` }, this.cfg.energy, now);
  }

  /** 金币换体力。ref 是网页给这次点击起的号，重发不会买两次 */
  buyEnergy(id: string, ref: string, now = Date.now()): void {
    const { energy: e } = this.cfg;
    this.db.tx(() => {
      if (this.db.has(id, 'energy', 'pack', ref)) return;
      if (this.db.sum(id, 'energy', 'pack', beijingDay(now)).n >= e.packPerDay) throw new Refuse(409, '今天换满了');
      if (this.db.add(id, 'coin', { delta: -e.packPrice, reason: 'pack', ref }, e, now) === 'short') throw new Refuse(402, POOR);
      this.db.add(id, 'energy', { delta: e.packSize, reason: 'pack', ref }, e, now);
    });
  }

  buyItem(id: string, itemId: unknown, now = Date.now()): void {
    const item = this.cfg.shop.find((x) => x.id === itemId && x.on);
    if (!item) throw new Refuse(404, '已经下架了');
    this.db.tx(() => {
      if (this.db.items(id).some((x) => x.id === item.id)) return;
      if (this.db.add(id, 'coin', { delta: -item.price, reason: 'shop', ref: item.id, note: item.name }, this.cfg.energy, now) === 'short') throw new Refuse(402, POOR);
      this.db.give(id, item.id, now);
      this.wear(id, item.slot, item.id);
    });
  }

  wear(id: string, slot: unknown, itemId: unknown): void {
    const same = this.cfg.shop.filter((x) => x.slot === slot).map((x) => x.id);
    if (itemId !== null && !(same.includes(String(itemId)) && this.db.items(id).some((x) => x.id === itemId))) throw new Refuse(404, '还没有这件');
    this.db.wear(id, same, itemId as string | null);
  }

  // ---------- 广告 ----------

  adStart(id: string, channel: Channel, now = Date.now()): { ad: string; seconds: number } {
    if (!this.view(id, channel, now).adsLeft) throw new Refuse(409, '今天看完了');
    for (const [k, x] of this.ads) if (now - x.at > 10 * 60_000) this.ads.delete(k);
    const ad = randomUUID();
    this.ads.set(ad, { id, at: now });
    return { ad, seconds: this.cfg.ads.seconds };
  }

  adDone(id: string, ad: unknown, channel: Channel, now = Date.now()): void {
    const x = this.ads.get(String(ad));
    if (!x || x.id !== id || now - x.at < this.cfg.ads.seconds * 1000) throw new Refuse(409, '看完才有体力');
    this.ads.delete(String(ad));
    if (!this.view(id, channel, now).adsLeft) throw new Refuse(409, '今天看完了');
    this.db.add(id, 'energy', { delta: this.cfg.ads.energy, reason: 'ad', ref: String(ad) }, this.cfg.energy, now);
  }

  // ---------- 充值 ----------

  async order(id: string, pack: unknown, channel: Channel, now = Date.now()): Promise<{ order: string; yuan: number; coins: number; pay: Record<string, unknown> }> {
    const c = this.cfg;
    const p = c.pay.packs.find((x) => x.id === pack && x.on);
    if (!p || !this.payOpen(channel)) throw new Refuse(403, '现在不能充值');
    const month = this.db.yuanSince(id, dayStart(`${beijingDay(now).slice(0, 7)}-01`));
    const block = rechargeBlock(c.minors, this.db.wallet(id, c.energy, now).age, p.yuan, month);
    if (block) throw new Refuse(403, block);
    const o: Order = { id: randomUUID(), accountId: id, pack: p.id, yuan: p.yuan, coins: packCoins(p, c.pay.rate), channel, provider: this.provider.id, state: 'new', createdAt: now, paidAt: null };
    this.db.newOrder(o);
    return { order: o.id, yuan: o.yuan, coins: o.coins, pay: await this.provider.start(o) };
  }

  /** 钱到了：发金币。支付平台会重复通知，同一单只发一次；金额对不上不发 */
  paid(orderId: string, provider: string, providerRef: string, yuan: number, now = Date.now()): boolean {
    return this.db.tx(() => {
      const o = this.db.order(orderId);
      if (!o || o.provider !== provider || o.yuan !== yuan) return false;
      if (o.state === 'new' && this.db.paid(o.id, providerRef, now)) this.db.add(o.accountId, 'coin', { delta: o.coins, reason: 'pay', ref: o.id, note: `${o.yuan} 元` }, this.cfg.energy, now);
      return true;
    });
  }

  /** 退款：收回这一单的金币，已经花掉的扣成负数 */
  refund(orderId: string, now = Date.now()): boolean {
    return this.db.tx(() => {
      const o = this.db.order(orderId);
      if (!o || !this.db.refunded(o.id)) return false;
      this.db.add(o.accountId, 'coin', { delta: -o.coins, reason: 'refund', ref: o.id, note: `${o.yuan} 元` }, this.cfg.energy, now);
      return true;
    });
  }

  // ---------- 接口 ----------

  /** /api/rooms/economy：GET 看，POST /api/rooms/economy/<做什么>，做完都返回最新的样子 */
  routes() {
    const r = router();
    const who = (c: Ctx) => {
      const id = this.account.authUserId(c.env.incoming);
      if (!id) throw new Refuse(401, 'auth');
      if (!this.cfg.enabled) throw new Refuse(403, '现在没开');
      return { id, channel: channelOf(c.req.header('user-agent'), c.req.header('x-client')) };
    };
    const ref = (v: unknown): string => {
      if (typeof v !== 'string' || !/^[\w:.-]{1,80}$/.test(v)) throw new Refuse(400, '请求不对');
      return v;
    };
    r.get('/api/rooms/economy', (c) => {
      const { id, channel } = who(c);
      return send(c, 200, this.view(id, channel));
    });
    r.get('/api/rooms/economy/ledger', (c) => {
      const { id } = who(c);
      return send(c, 200, { rows: this.db.ledger(id, 50, Number(c.req.query('before')) || undefined) });
    });
    r.post('/api/rooms/economy/:what', async (c) => {
      const { id, channel } = who(c);
      const b = (await readJson(c)) as Record<string, unknown>;
      const what = c.req.param('what');
      if (what === 'ad-start') return send(c, 200, this.adStart(id, channel));
      if (what === 'order') return send(c, 200, await this.order(id, b.pack, channel));
      if (what === 'sign') this.sign(id);
      else if (what === 'task') this.task(id, b.kind);
      else if (what === 'energy') this.buyEnergy(id, ref(b.ref));
      else if (what === 'ad-done') this.adDone(id, b.ad, channel);
      else if (what === 'buy') this.buyItem(id, b.item);
      else if (what === 'wear') this.wear(id, b.slot, b.item ?? null);
      else if (what === 'play') {
        // 匹配和排位由服务器自己扣，网页只报残局
        if (b.play !== 'puzzle' && b.play !== 'challenge') throw new Refuse(400, '请求不对');
        if (!this.start(id, b.play, ref(b.ref))) throw new Refuse(402, SHORT);
      } else if (what === 'solved') this.win(id, 'puzzle', ref(b.ref));
      else if (what === 'fake-pay') {
        const o = this.db.order(ref(b.order));
        if (!this.cfg.pay.fake || o?.accountId !== id || o.provider !== 'fake') throw new Refuse(403, '现在不能充值');
        this.paid(o.id, 'fake', o.id, o.yuan);
      } else return send(c, 404, { error: 'not found' });
      return send(c, 200, this.view(id, channel));
    });
    return r;
  }

  /** 后台：找人、看流水、加减金币、标年龄、退款、最近进出多少 */
  manageRoutes() {
    const r = router();
    const known = (store: EconomyStore, id: unknown): string => {
      if (typeof id !== 'string' || !store.createdAt(id)) throw new Refuse(404, '没有这个人');
      return id;
    };
    r.get('/api/manage/economy', (c) => send(c, 200, { flow: this.db.flow(Date.now() - 7 * DAY) }));
    r.get('/api/manage/economy/find', (c) => {
      const text = (c.req.query('q') ?? '').trim();
      const now = Date.now();
      return send(c, 200, { list: text ? this.db.find(text).map((p) => ({ ...p, ...this.db.wallet(p.id, this.cfg.energy, now) })) : [] });
    });
    r.get('/api/manage/economy/player', (c) => {
      const id = known(this.db, c.req.query('id'));
      return send(c, 200, { ...this.db.wallet(id, this.cfg.energy, Date.now()), rows: this.db.ledger(id, 100), orders: this.db.orders(id) });
    });
    r.post('/api/manage/economy/adjust', async (c) => {
      const b = (await readJson(c)) as { id?: unknown; kind?: unknown; delta?: unknown; note?: unknown; ref?: unknown };
      const id = known(this.db, b.id);
      const delta = Number(b.delta);
      if ((b.kind !== 'coin' && b.kind !== 'energy') || !Number.isInteger(delta) || !delta || Math.abs(delta) > 1_000_000 || typeof b.ref !== 'string') throw new Refuse(400, '数不对');
      if (this.db.add(id, b.kind, { delta, reason: 'admin', ref: b.ref.slice(0, 80), note: String(b.note ?? '').slice(0, 60) }, this.cfg.energy, Date.now()) === 'short') throw new Refuse(409, '不够扣');
      return send(c, 200, { ok: true });
    });
    r.post('/api/manage/economy/age', async (c) => {
      const b = (await readJson(c)) as { id?: unknown; age?: unknown };
      const id = known(this.db, b.id);
      const age = typeof b.age === 'string' && Object.hasOwn(AGE_BANDS, b.age) ? (b.age as AgeBand) : null;
      this.db.setAge(id, age, this.cfg.energy, Date.now());
      return send(c, 200, { ok: true });
    });
    r.post('/api/manage/economy/refund', async (c) => {
      const b = (await readJson(c)) as { order?: unknown };
      if (!this.refund(String(b.order))) throw new Refuse(409, '这一单不能退');
      return send(c, 200, { ok: true });
    });
    return r;
  }
}
