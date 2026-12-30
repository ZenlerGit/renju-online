/**
 * 经济系统：双币 + 赛季通行证。
 * - 钻石：只能充值得到（以后接真支付；现在是假支付和后台加币），买外观和付费通行证。
 * - 积分：只能玩出来（对局、通行证奖励），换普通奖励。
 * - 钻石可以按比例换积分，积分不能换回钻石，两种币都不能转给别人、不能兑现。
 * 所有进出都记在账本里（服务端 economy/），这里只放配置、商品、通行证的格式和算法，前后端共用。
 */

export const CURRENCIES = { diamond: '钻石', points: '积分' } as const;
export type Currency = keyof typeof CURRENCIES;

/** 从哪个端打开：充值和付费通行证按端开关 */
export const PLATFORMS = { web: '浏览器', wechat: '微信里的网页', app: '安卓 App', minigame: '微信小游戏' } as const;
export type Platform = keyof typeof PLATFORMS;

/** 账本里一笔的种类 */
export const TX_KINDS = {
  pay: '充值',
  grant: '后台加减',
  earn: '对局',
  buy: '购买',
  exchange: '兑换',
  pass: '通行证',
  refund: '退款',
} as const;
export type TxKind = keyof typeof TX_KINDS;

export const ITEM_KINDS = { avatarFrame: '头像框', boardSkin: '棋盘', stoneSkin: '棋子', emote: '表情', title: '称号', hint: '提示卡', other: '其他' } as const;
export type ItemKind = keyof typeof ITEM_KINDS;

/** 奖励：几样可以同时有 */
export interface Reward {
  diamonds?: number;
  points?: number;
  /** 商品 id，给一件 */
  item?: string;
}

/** 充值档位 */
export interface PayPack {
  id: string;
  /** 价格，单位分 */
  priceFen: number;
  diamonds: number;
  /** 每个账号第一次买这一档多送的钻石 */
  firstBonus: number;
  on: boolean;
}

export interface ShopItem {
  id: string;
  name: string;
  kind: ItemKind;
  /** 用哪种币买 */
  currency: Currency;
  price: number;
  /** 每人最多买几件；0 不限 */
  limit: number;
  on: boolean;
  /** 只能从通行证拿，商店里不卖 */
  passOnly: boolean;
}

export interface PassLevel {
  free: Reward | null;
  paid: Reward | null;
}

export interface PassSeason {
  /** 换赛季时改 id，玩家的经验从 0 开始 */
  id: string;
  name: string;
  startAt: number;
  endAt: number;
  /** 每升一级要多少经验 */
  xpPerLevel: number;
  /** 付费线的价格（钻石） */
  priceDiamonds: number;
  /** 第 1 级到第 N 级的奖励 */
  levels: PassLevel[];
}

export interface EconomyConfig {
  /** 总开关：关着时玩家看不到商城、钱包和通行证，对局也不给积分和经验 */
  on: boolean;
  /** 哪些端能充值、买付费通行证（小游戏备案无付费，默认关） */
  pay: Record<Platform, boolean>;
  /** 假支付：点了直接到账，没接真支付前测试用 */
  fakePay: boolean;
  /** 1 钻石换几积分；0 不开放兑换 */
  pointsPerDiamond: number;
  packs: PayPack[];
  items: ShopItem[];
  /** 对局给多少积分 */
  earn: {
    win: number;
    loss: number;
    draw: number;
    /** 和机器人下打几折（0～1） */
    botRate: number;
    /** 少于几手的不给 */
    minMoves: number;
    /** 每天最多从对局拿多少积分 */
    dailyCap: number;
  };
  /** 通行证经验 */
  xp: {
    game: number;
    win: number;
    /** 每天第一盘赢多给 */
    firstWin: number;
    dailyCap: number;
  };
  passOn: boolean;
  season: PassSeason;
  /** 未成年人充值限额（防沉迷），先做开关；单位分，按国新出发〔2019〕34号 */
  minor: {
    on: boolean;
    /** 没满 8 岁不能充；8～16 岁、16～18 岁的单次和每月上限 */
    under16: { once: number; month: number };
    under18: { once: number; month: number };
  };
}

const DAY = 86_400_000;
const pack = (id: string, yuan: number, diamonds: number, firstBonus: number): PayPack => ({ id, priceFen: yuan * 100, diamonds, firstBonus, on: true });
const item = (id: string, name: string, kind: ItemKind, currency: Currency, price: number, passOnly = false, limit = 1): ShopItem => ({ id, name, kind, currency, price, limit, on: true, passOnly });

/** 第 n 级（1 开始）的默认奖励：免费线每级小份积分、每 5 级一件；付费线大约是免费线的 3 倍，以外观为主 */
function defaultLevels(): PassLevel[] {
  const out: PassLevel[] = [];
  const freeItems: Record<number, string> = { 10: 'frame-wood', 20: 'emote-thumb', 30: 'title-s1' };
  const paidItems: Record<number, string> = { 1: 'frame-gold', 5: 'stone-jade', 10: 'emote-fire', 15: 'board-night', 20: 'frame-s1', 25: 'stone-s1', 30: 'board-s1' };
  for (let n = 1; n <= 30; n++) {
    const free: Reward = freeItems[n] ? { item: freeItems[n] } : n % 2 === 0 ? { points: 30 } : {};
    const paid: Reward = paidItems[n] ? { item: paidItems[n] } : n % 3 === 0 ? { diamonds: 10 } : { points: 60 };
    out.push({ free: Object.keys(free).length ? free : null, paid });
  }
  return out;
}

export function defaultEconomy(now = Date.UTC(2027, 0, 1) - 8 * 3_600_000): EconomyConfig {
  return {
    on: false,
    pay: { web: true, wechat: true, app: true, minigame: false },
    fakePay: true,
    pointsPerDiamond: 10,
    packs: [pack('p6', 6, 60, 60), pack('p30', 30, 300, 300), pack('p68', 68, 680, 680), pack('p128', 128, 1280, 1280)],
    items: [
      item('frame-wood', '木纹头像框', 'avatarFrame', 'points', 300),
      item('frame-gold', '金边头像框', 'avatarFrame', 'diamond', 60),
      item('board-night', '夜色棋盘', 'boardSkin', 'diamond', 120),
      item('stone-jade', '玉石棋子', 'stoneSkin', 'diamond', 120),
      item('emote-thumb', '点赞表情', 'emote', 'points', 200),
      item('emote-fire', '火焰表情', 'emote', 'diamond', 30),
      item('hint-1', '复盘提示卡', 'hint', 'points', 50, false, 0),
      item('title-s1', '第一赛季纪念称号', 'title', 'points', 0, true),
      item('frame-s1', '第一赛季头像框', 'avatarFrame', 'diamond', 0, true),
      item('stone-s1', '第一赛季棋子', 'stoneSkin', 'diamond', 0, true),
      item('board-s1', '第一赛季棋盘', 'boardSkin', 'diamond', 0, true),
    ],
    earn: { win: 20, loss: 8, draw: 12, botRate: 0.5, minMoves: 10, dailyCap: 200 },
    xp: { game: 20, win: 10, firstWin: 30, dailyCap: 150 },
    passOn: true,
    season: { id: 's1', name: '第一赛季', startAt: now, endAt: now + 56 * DAY, xpPerLevel: 100, priceDiamonds: 180, levels: defaultLevels() },
    minor: { on: false, under16: { once: 5000, month: 20000 }, under18: { once: 10000, month: 40000 } },
  };
}

const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const int = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const str = (v: unknown, max: number, d: string): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const MAX = 1_000_000;

function fixReward(v: unknown, items: Set<string>): Reward | null {
  const o = obj(v);
  const r: Reward = {};
  const d = int(o.diamonds, 0, MAX, 0);
  const p = int(o.points, 0, MAX, 0);
  if (d) r.diamonds = d;
  if (p) r.points = p;
  if (typeof o.item === 'string' && items.has(o.item)) r.item = o.item;
  return Object.keys(r).length ? r : null;
}

/** 后台存的或传来的配置：缺的补默认，越界的拉回来，重复 id 和对不上的商品去掉 */
export function normalizeEconomy(v: unknown): EconomyConfig {
  const d = defaultEconomy();
  const o = obj(v);
  const seen = new Set<string>();
  const uniq = (id: unknown): id is string => typeof id === 'string' && ID_RE.test(id) && !seen.has(id) && !!seen.add(id);

  const packs = Array.isArray(o.packs)
    ? o.packs.map(obj).filter((p) => uniq(p.id)).map((p): PayPack => ({ id: p.id as string, priceFen: int(p.priceFen, 1, 1_000_000, 600), diamonds: int(p.diamonds, 1, MAX, 60), firstBonus: int(p.firstBonus, 0, MAX, 0), on: bool(p.on, true) }))
    : d.packs;
  seen.clear();
  const items = Array.isArray(o.items)
    ? o.items.map(obj).filter((x) => uniq(x.id)).map((x): ShopItem => ({
        id: x.id as string,
        name: str(x.name, 20, x.id as string),
        kind: typeof x.kind === 'string' && x.kind in ITEM_KINDS ? (x.kind as ItemKind) : 'other',
        currency: x.currency === 'points' ? 'points' : 'diamond',
        price: int(x.price, 0, MAX, 0),
        limit: int(x.limit, 0, 999, 1),
        on: bool(x.on, true),
        passOnly: bool(x.passOnly, false),
      }))
    : d.items;
  const itemIds = new Set(items.map((x) => x.id));

  const pay = obj(o.pay);
  const earn = obj(o.earn);
  const xp = obj(o.xp);
  const s = obj(o.season);
  const startAt = int(s.startAt, 0, 8e15, d.season.startAt);
  const levels = Array.isArray(s.levels) ? s.levels.slice(0, 100).map(obj).map((l) => ({ free: fixReward(l.free, itemIds), paid: fixReward(l.paid, itemIds) })) : d.season.levels;
  const m = obj(o.minor);
  const limits = (x: unknown, dd: { once: number; month: number }) => ({ once: int(obj(x).once, 0, 1_000_000, dd.once), month: int(obj(x).month, 0, 10_000_000, dd.month) });

  return {
    on: bool(o.on, d.on),
    pay: Object.fromEntries((Object.keys(PLATFORMS) as Platform[]).map((k) => [k, bool(pay[k], d.pay[k])])) as Record<Platform, boolean>,
    fakePay: bool(o.fakePay, d.fakePay),
    pointsPerDiamond: int(o.pointsPerDiamond, 0, 10_000, d.pointsPerDiamond),
    packs,
    items,
    earn: {
      win: int(earn.win, 0, 10_000, d.earn.win),
      loss: int(earn.loss, 0, 10_000, d.earn.loss),
      draw: int(earn.draw, 0, 10_000, d.earn.draw),
      botRate: num(earn.botRate, 0, 1, d.earn.botRate),
      minMoves: int(earn.minMoves, 0, 225, d.earn.minMoves),
      dailyCap: int(earn.dailyCap, 0, MAX, d.earn.dailyCap),
    },
    xp: {
      game: int(xp.game, 0, 10_000, d.xp.game),
      win: int(xp.win, 0, 10_000, d.xp.win),
      firstWin: int(xp.firstWin, 0, 10_000, d.xp.firstWin),
      dailyCap: int(xp.dailyCap, 0, MAX, d.xp.dailyCap),
    },
    passOn: bool(o.passOn, d.passOn),
    season: {
      id: typeof s.id === 'string' && ID_RE.test(s.id) ? s.id : d.season.id,
      name: str(s.name, 20, d.season.name),
      startAt,
      endAt: Math.max(startAt + DAY, int(s.endAt, 0, 8e15, d.season.endAt)),
      xpPerLevel: int(s.xpPerLevel, 1, 100_000, d.season.xpPerLevel),
      priceDiamonds: int(s.priceDiamonds, 0, MAX, d.season.priceDiamonds),
      levels: levels.length ? levels : d.season.levels,
    },
    minor: { on: bool(m.on, d.minor.on), under16: limits(m.under16, d.minor.under16), under18: limits(m.under18, d.minor.under18) },
  };
}

/** 经验对应第几级（0 是还没到第 1 级），封顶最高级 */
export function passLevel(season: Pick<PassSeason, 'xpPerLevel' | 'levels'>, xp: number): number {
  return Math.min(season.levels.length, Math.floor(Math.max(0, xp) / season.xpPerLevel));
}

/** 通行证一格奖励的键：f3 是免费线第 3 级，p3 是付费线第 3 级 */
export type PassSlot = `${'f' | 'p'}${number}`;

/** 按北京时间算的日期，比如 2026-12-31；每日上限按它算 */
export function econDay(at: number): string {
  return new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** 北京时间当天 0 点和下个月 1 日 0 点 */
export function dayStart(at: number): number {
  return Date.parse(`${econDay(at)}T00:00:00+08:00`);
}
export function monthStart(at: number): number {
  return Date.parse(`${econDay(at).slice(0, 7)}-01T00:00:00+08:00`);
}

/** 按 UA（和小游戏带的 x-client 头）判断从哪个端打开 */
export function platformOf(ua: string, client?: string | null): Platform {
  if (client && client in PLATFORMS) return client as Platform;
  if (/miniProgram|MiniGame/i.test(ua)) return 'minigame';
  if (/\bRenjuApp\b|RenjuEngine/.test(ua)) return 'app';
  if (/MicroMessenger/i.test(ua)) return 'wechat';
  return 'web';
}

/** 价格显示：600 分 → ¥6 */
export const yuan = (fen: number): string => `¥${fen % 100 ? (fen / 100).toFixed(2) : fen / 100}`;

// ---------- 接口的返回格式 ----------

export interface WalletView {
  diamond: number;
  points: number;
}

export interface PassView {
  season: { id: string; name: string; startAt: number; endAt: number; xpPerLevel: number; priceDiamonds: number; levels: PassLevel[] };
  xp: number;
  level: number;
  paid: boolean;
  claimed: PassSlot[];
  /** 今天已经拿了多少经验 */
  todayXp: number;
}

/** 玩家打开商城时拿到的：自己的余额、能买的、通行证、这个端能不能付钱 */
export interface EconomyView {
  on: boolean;
  wallet: WalletView;
  /** 这个端能充值和买付费通行证 */
  canPay: boolean;
  pointsPerDiamond: number;
  packs: (PayPack & { firstBonusLeft: boolean })[];
  items: (ShopItem & { owned: number })[];
  pass: PassView | null;
  /** 对局积分：今天拿了多少、上限 */
  todayPoints: number;
  dailyCap: number;
}

export interface LedgerRow {
  id: number;
  at: number;
  kind: TxKind;
  /** 这一笔里这个玩家每种币变了多少 */
  diamond: number;
  points: number;
  note: string;
  ref: string | null;
  by: string | null;
}

export interface OrderRow {
  id: string;
  at: number;
  userId: string;
  packId: string;
  priceFen: number;
  diamonds: number;
  status: 'created' | 'paid' | 'failed' | 'refunded';
  provider: string;
  platform: Platform;
  paidAt: number | null;
}
