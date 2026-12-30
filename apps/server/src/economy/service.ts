import { randomUUID } from 'node:crypto';
import {
  beijingDay, getRule, isBotId, LOOKS, packCoins, parseCoord, rechargeBlock, signCoins, VcfJudge, WEAR_SLOTS,
  type EconomyConfig, type GameRecord, type PayClient, type Point, type PuzzleClaim, type Stone, type TaskKind, type WalletView, type WearSlot,
} from '@renju/core';
import type { AccountService } from '../account/routes.ts';
import type { Store } from '../db.ts';
import { readJson, Refuse, router, send, userAgent, type Ctx } from '../http.ts';
import type { SanshouPool } from '../sanshouPool.ts';
import { currentSite } from '../site.ts';
import { verifyLine, type VcfPool } from '../vcfPool.ts';
import { payProvider } from './pay.ts';
import { NotEnough, type EconomyStore } from './store.ts';

const itemPerm = (id: string) => `item:${id}`;
const MONTH = (day: string) => Date.parse(`${day.slice(0, 7)}-01T00:00:00+08:00`);

/** 金币怎么发、怎么花。金额全按后台现在的设置算，客户端只说做了什么 */
export class EconomyService {
  private readonly store: Store;
  private readonly book: EconomyStore;
  private readonly account: AccountService;
  private readonly pools: { vcf: Pick<VcfPool, 'find'>; vct: Pick<SanshouPool, 'find'> };

  constructor(store: Store, account: AccountService, pools: { vcf: Pick<VcfPool, 'find'>; vct: Pick<SanshouPool, 'find'> }) {
    this.store = store;
    this.book = store.economy;
    this.account = account;
    this.pools = pools;
    // 发金币出错不能影响这局棋收尾
    store.onGameEnd = (g) => {
      try {
        this.gameEnd(g);
      } catch (e) {
        console.error(e);
      }
    };
  }

  private get cfg(): EconomyConfig {
    return currentSite().economy;
  }

  /** 一局下完：给在座的真人发金币。分身算真人对手，自己不拿 */
  private gameEnd(g: GameRecord): void {
    const c = this.cfg;
    if (!c.enabled || !g.result) return;
    const played = g.actions.filter((a) => a.type === 'move').length;
    if (played < c.game.minMoves) return;
    const personas = new Set(this.store.personas.list().map((p) => p.id));
    const day = beijingDay();
    this.book.tx(() => {
      for (const t of [0, 1] as const) {
        const won = g.result!.kind === 'win' && g.result!.winner === t;
        // 掉线判负的那边不给
        if (g.result!.kind === 'win' && g.result!.reason === 'away' && !won) continue;
        const foes = g.roster[1 - t]!.filter((id): id is string => !!id && !isBotId(id)).map((id) => this.book.resolve(id)).sort().join(' ');
        for (const raw of new Set(g.roster[t])) {
          if (!raw || isBotId(raw) || personas.has(raw)) continue;
          const id = this.book.resolve(raw);
          if (!this.book.did(id, 'game', g.id, day, foes)) continue;
          if (won) this.book.did(id, 'win', g.id, day);
          const fresh = !foes || this.book.didToday(id, 'game', day, foes) <= c.game.samePerDay;
          const pay = fresh ? (foes ? c.game.human + (won ? c.game.win : 0) : c.game.bot) : 0;
          this.book.post(id, 'game', g.id, Math.min(pay, this.left(id, 'game', c.game.dayMax, day)));
          this.tasks(id, c, day);
        }
      }
    });
  }

  private left(id: string, kind: 'game' | 'puzzle', max: number, day: string): number {
    return Math.max(0, max - this.book.dayTotal(id, kind, day));
  }

  /** 做满的每日任务自动发 */
  private tasks(id: string, c: EconomyConfig, day: string): void {
    for (const t of c.tasks) if (t.on && this.book.didToday(id, t.kind, day) >= t.need) this.book.post(id, 'task', `${day}:${t.id}`, t.coins);
  }

  /** 报上来的每一手在这道题上真能赢 */
  private solved(q: PuzzleClaim): boolean {
    const p = q.kind === 'vcf' ? this.pools.vcf.find(q.id) : this.pools.vct.find(q.id);
    if (!p) return false;
    if (q.kind === 'vcf') return !('error' in verifyLine(p.side, p.black, p.white, q.line));
    const rule = getRule('renju');
    const stones = [...p.black.map((c) => ({ ...parseCoord(c)!, stone: 'black' as Stone })), ...p.white.map((c) => ({ ...parseCoord(c)!, stone: 'white' as Stone }))];
    const { board } = new VcfJudge('renju', stones);
    for (const [i, c] of q.line.entries()) {
      const at: Point | null = parseCoord(c);
      const stone: Stone = (i % 2 === 0) === (p.side === 'black') ? 'black' : 'white';
      if (!at || !board.isEmpty(at.x, at.y) || (stone === 'black' && rule.forbidden(board, at.x, at.y, 'black'))) return false;
      board.place(at.x, at.y, stone);
      if (rule.isWin(board, at.x, at.y, stone)) return i === q.line.length - 1 && i % 2 === 0;
    }
    return false;
  }

  private owned(id: string): string[] {
    return this.store.perms.held(id).filter((p) => p.startsWith('item:')).map((p) => p.slice(5));
  }

  private client(c: Ctx): PayClient {
    const ua = userAgent(c) ?? '';
    return c.req.query('client') === 'minigame' || /miniProgram|minigame/i.test(ua) ? 'minigame' : /RenjuApp/.test(ua) ? 'app' : 'web';
  }

  private wallet(id: string, c: Ctx): WalletView {
    const day = beijingDay();
    const signs = this.book.signs(id);
    const pay = payProvider();
    return {
      coins: this.book.balance(id),
      owned: this.owned(id),
      wear: this.book.wear(id),
      sign: { count: signs.count, today: signs.last === day },
      tasks: this.cfg.tasks.filter((t) => t.on).map(({ on: _, ...t }) => ({ ...t, have: Math.min(t.need, this.book.didToday(id, t.kind as TaskKind, day)) })),
      today: { game: this.book.dayTotal(id, 'game', day), puzzle: this.book.dayTotal(id, 'puzzle', day) },
      recharge: pay && this.cfg.recharge.clients[this.client(c)] ? { test: pay.test } : null,
    };
  }

  /** 钱到了：发金币。渠道可能通知好几次，只发一次；金额对不上不发 */
  paid(orderId: string, providerRef: string, yuan: number): boolean {
    return this.book.tx(() => {
      const o = this.book.getOrder(orderId);
      if (!o || o.yuan !== yuan || !this.book.markPaid(o.id, providerRef)) return false;
      return this.book.post(this.book.resolve(o.accountId), 'recharge', o.id, o.coins, `${o.yuan} 元`);
    });
  }

  /** 实名后的年龄；还没接实名，都不知道 */
  private ageOf(_id: string): number | null {
    return null;
  }

  routes() {
    const r = router();
    const me = (c: Ctx): string => {
      if (!this.cfg.enabled) throw new Refuse(404, '商城还没开');
      const id = this.account.authUserId(c.env.incoming);
      if (!id) throw new Refuse(401, 'auth');
      return id;
    };
    const body = async (c: Ctx) => ((await readJson(c)) ?? {}) as Record<string, unknown>;

    r.get('/api/economy', (c) => send(c, 200, this.wallet(me(c), c)));
    r.get('/api/economy/log', (c) => {
      const before = Number(c.req.query('before'));
      return send(c, 200, { entries: this.book.entries(me(c), Number.isSafeInteger(before) && before > 0 ? before : undefined) });
    });
    // 这一局拿了多少
    r.get('/api/economy/game/:id', (c) => send(c, 200, { coins: this.book.earned(me(c), 'game', c.req.param('id')!) }));

    r.post('/api/economy/sign', (c) => {
      const id = me(c);
      const day = beijingDay();
      this.book.tx(() => {
        const n = this.book.signs(id).count;
        if (this.book.did(id, 'sign', day, day)) this.book.post(id, 'sign', day, signCoins(this.cfg.sign, n));
      });
      return send(c, 200, this.wallet(id, c));
    });

    r.post('/api/economy/puzzle', async (c) => {
      const id = me(c);
      const b = await body(c);
      const line = Array.isArray(b.line) && b.line.length <= 225 && b.line.every((x) => typeof x === 'string') ? (b.line as string[]) : null;
      if (!line || (b.kind !== 'vcf' && b.kind !== 'vct') || typeof b.id !== 'string') throw new Refuse(400, '格式不对');
      const q: PuzzleClaim = { kind: b.kind, id: b.id, line };
      if (!this.solved(q)) throw new Refuse(400, '这题没做对');
      const cfg = this.cfg;
      const day = beijingDay();
      const ref = `${q.kind}:${q.id}`;
      const coins = this.book.tx(() => {
        const before = this.book.balance(id);
        if (this.book.did(id, 'puzzle', ref, day)) {
          this.book.post(id, 'puzzle', ref, Math.min(cfg.puzzle.coins, this.left(id, 'puzzle', cfg.puzzle.dayMax, day)));
          this.tasks(id, cfg, day);
        }
        return this.book.balance(id) - before;
      });
      return send(c, 200, { coins });
    });

    r.post('/api/economy/buy', async (c) => {
      const id = me(c);
      const b = await body(c);
      const it = this.cfg.items.find((x) => x.id === b.item && x.on);
      if (!it) throw new Refuse(404, '这件已经下架了');
      // 价格改过了，玩家看到的还是旧的：不扣，让他重新看
      if (b.price !== it.price) throw new Refuse(409, '价格变了，请再看一眼');
      try {
        this.book.tx(() => {
          if (this.owned(id).includes(it.id)) return;
          this.book.post(id, 'buy', it.id, -it.price, `${LOOKS[it.slot].name}·${it.name}`);
          this.store.perms.give(id, itemPerm(it.id), 'shop', `${id}:${it.id}`);
          if (it.slot !== 'emote') this.book.setWear(id, { ...this.book.wear(id), [it.slot]: it.id });
        });
      } catch (e) {
        if (e instanceof NotEnough) throw new Refuse(402, '金币不够');
        throw e;
      }
      return send(c, 200, this.wallet(id, c));
    });

    r.post('/api/economy/wear', async (c) => {
      const id = me(c);
      const b = await body(c);
      const slot = WEAR_SLOTS.find((s) => s === b.slot) as WearSlot | undefined;
      const it = b.item === null ? null : this.cfg.items.find((x) => x.id === b.item && x.slot === slot);
      if (!slot || it === undefined) throw new Refuse(400, '没有这件');
      if (it && !this.owned(id).includes(it.id)) throw new Refuse(403, '还没买这件');
      this.book.setWear(id, { ...this.book.wear(id), [slot]: it?.id });
      return send(c, 200, this.wallet(id, c));
    });

    r.post('/api/economy/order', async (c) => {
      const id = me(c);
      const b = await body(c);
      const pay = payProvider();
      const client = this.client(c);
      const cfg = this.cfg;
      if (!pay || !cfg.recharge.clients[client]) throw new Refuse(403, '这里不能充值');
      const pack = cfg.recharge.packs.find((p) => p.id === b.pack && p.on);
      if (!pack || typeof b.key !== 'string' || !/^[\w-]{8,64}$/.test(b.key)) throw new Refuse(400, '没有这一档');
      const no = rechargeBlock(cfg.minor, this.ageOf(id), pack.yuan, this.book.paidSince(id, MONTH(beijingDay())));
      if (no) throw new Refuse(403, no);
      const order = this.book.order({ id: randomUUID(), accountId: id, client, yuan: pack.yuan, coins: packCoins(pack, cfg.recharge.rate), provider: pay.id }, b.key);
      return send(c, 200, { order: order.id, yuan: order.yuan, coins: order.coins, test: pay.test, ...(await pay.start(order)) });
    });
    // 假支付：点一下当付过了
    r.post('/api/economy/order/test-pay', async (c) => {
      const id = me(c);
      const o = this.book.getOrder(String((await body(c)).order));
      if (!payProvider()?.test || !o || o.accountId !== id || o.provider !== 'test') throw new Refuse(403, '不能这样付');
      this.paid(o.id, `test-${o.id}`, o.yuan);
      return send(c, 200, this.wallet(id, c));
    });
    return r;
  }

  /** 后台：近 30 天进出、找人、手动加减 */
  manageRoutes() {
    const r = router();
    r.get('/api/manage/economy', (c) => send(c, 200, { ...this.book.report(Date.now() - 30 * 86_400_000), pay: payProvider()?.id ?? null }));
    r.get('/api/manage/economy/find', (c) => send(c, 200, { players: this.book.find((c.req.query('q') ?? '').trim()) }));
    r.get('/api/manage/economy/log', (c) => send(c, 200, { entries: this.book.entries(c.req.query('user') ?? '', undefined, 100) }));
    r.post('/api/manage/economy/adjust', async (c) => {
      const b = (await readJson(c)) as { user?: unknown; coins?: unknown; note?: unknown; key?: unknown };
      const note = typeof b.note === 'string' ? b.note.trim().slice(0, 40) : '';
      if (typeof b.user !== 'string' || !this.store.hasAccount(b.user) || !Number.isInteger(b.coins) || b.coins === 0 || Math.abs(b.coins as number) > 1_000_000 || typeof b.key !== 'string') throw new Refuse(400, '数量要是整数，不能是 0');
      if (!note) throw new Refuse(400, '写一句为什么');
      try {
        this.book.tx(() => this.book.post(b.user as string, 'admin', b.key as string, b.coins as number, note));
      } catch (e) {
        if (e instanceof NotEnough) throw new Refuse(400, '扣得比他有的还多');
        throw e;
      }
      return send(c, 200, { coins: this.book.balance(b.user) });
    });
    return r;
  }
}
