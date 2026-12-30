/**
 * 金币和商城：只有一种货币「金币」，没有体力。金币靠签到、每日任务、对局、做残局拿，也能充值；
 * 商城只卖外观，不卖影响胜负的东西。这里是后台配置和前后端共用的算法，账本在 apps/server/src/economy/。
 */

/** 外观分几类，每类要填的内容：颜色，或者表情的编号 */
export const LOOKS = {
  board: { name: '棋盘', fields: { hi: '亮处', fill: '底色', line: '线' } },
  stones: { name: '棋子', fields: { blackHi: '黑子高光', black: '黑子', whiteHi: '白子高光', white: '白子' } },
  frame: { name: '头像框', fields: { a: '颜色一', b: '颜色二' } },
  emote: { name: '表情', fields: { emote: '表情编号' } },
} as const satisfies Record<string, { name: string; fields: Record<string, string> }>;
export type LookSlot = keyof typeof LOOKS;
/** 要用上才显示的；表情买了就能发 */
export type WearSlot = Exclude<LookSlot, 'emote'>;
export const WEAR_SLOTS: readonly WearSlot[] = ['board', 'stones', 'frame'];
export type Wear = Partial<Record<WearSlot, string>>;

export interface ShopItem {
  id: string;
  slot: LookSlot;
  name: string;
  price: number;
  /** 上架；下架后买过的照样能用 */
  on: boolean;
  look: Record<string, string>;
}

/** 每日任务看的事：下完一局、赢一局、做对一道残局 */
export const TASK_KINDS = { game: '下完对局', win: '赢棋', puzzle: '做对残局' } as const;
export type TaskKind = keyof typeof TASK_KINDS;
export interface CoinTask {
  id: string;
  kind: TaskKind;
  need: number;
  coins: number;
  on: boolean;
}

/** 充值按端开关：网页、安卓 App、微信小游戏 */
export const PAY_CLIENTS = { web: '网页', app: '安卓 App', minigame: '微信小游戏' } as const;
export type PayClient = keyof typeof PAY_CLIENTS;
export interface RechargePack {
  id: string;
  /** 几元 */
  yuan: number;
  /** 按兑换比例之外再多送的 */
  bonus: number;
  on: boolean;
}
/** 未满 under 岁：单次、每月最多充几元 */
export interface MinorTier {
  under: number;
  single: number;
  month: number;
}

export interface EconomyConfig {
  enabled: boolean;
  /** 签到：第 1、2、3……次各给多少，走完一轮从头来；漏签不清零 */
  sign: number[];
  game: {
    /** 和人下完一局、赢了再加；和机器人下完一局 */
    human: number;
    win: number;
    bot: number;
    /** 少于几手不给 */
    minMoves: number;
    /** 每天和同一批对手最多几局有金币 */
    samePerDay: number;
    dayMax: number;
  };
  puzzle: { coins: number; dayMax: number };
  tasks: CoinTask[];
  items: ShopItem[];
  recharge: {
    clients: Record<PayClient, boolean>;
    /** 1 元换几个金币 */
    rate: number;
    packs: RechargePack[];
  };
  /** 未成年人充值限额；打开后没实名的一律不能充 */
  minor: { on: boolean; tiers: MinorTier[] };
}

export const ECONOMY_LIMITS = {
  coins: [0, 10_000],
  dayMax: [0, 100_000],
  minMoves: [0, 100],
  samePerDay: [1, 100],
  need: [1, 100],
  price: [1, 1_000_000],
  rate: [1, 10_000],
  yuan: [1, 5000],
  limitYuan: [0, 5000],
  age: [1, 18],
} as const;
export const ECONOMY_NAME_MAX = 8;
export const SHOP_MAX = 200;

const item = (id: string, slot: LookSlot, name: string, price: number, ...colors: string[]): ShopItem => ({
  id, slot, name, price, on: true, look: Object.fromEntries(Object.keys(LOOKS[slot].fields).map((k, i) => [k, colors[i]!])),
});

export const DEFAULT_ECONOMY: EconomyConfig = {
  enabled: false,
  sign: [10, 10, 15, 15, 20, 20, 50],
  game: { human: 8, win: 4, bot: 2, minMoves: 10, samePerDay: 5, dayMax: 60 },
  puzzle: { coins: 3, dayMax: 30 },
  tasks: [
    { id: 'game1', kind: 'game', need: 1, coins: 10, on: true },
    { id: 'win1', kind: 'win', need: 1, coins: 10, on: true },
    { id: 'puzzle3', kind: 'puzzle', need: 3, coins: 10, on: true },
  ],
  items: [
    item('stones-agate', 'stones', '玛瑙', 300, '#a8504a', '#4a1414', '#fffaf2', '#ecd9c0'),
    item('stones-indigo', 'stones', '靛青', 500, '#4f74b8', '#14264f', '#f7fbff', '#c9dcef'),
    item('stones-jade', 'stones', '翠玉', 800, '#3f8f72', '#0d3a2c', '#f4fff8', '#bfe3cd'),
    item('board-paper', 'board', '宣纸', 400, '#fbf6e9', '#efe5cc', '#8a7a5c'),
    item('board-walnut', 'board', '胡桃', 700, '#c99a68', '#a97843', '#4f3015'),
    item('board-lake', 'board', '湖光', 1000, '#cfe6ea', '#9cc7d0', '#2f6572'),
    item('frame-bamboo', 'frame', '竹青', 200, '#7fb069', '#2f6b3c'),
    item('frame-dusk', 'frame', '晚霞', 600, '#ff9a5a', '#b5408f'),
    item('frame-gold', 'frame', '鎏金', 1500, '#ffe08a', '#b8791a'),
  ],
  recharge: {
    clients: { web: true, app: true, minigame: false },
    rate: 100,
    packs: [
      { id: 'y6', yuan: 6, bonus: 0, on: true },
      { id: 'y18', yuan: 18, bonus: 200, on: true },
      { id: 'y30', yuan: 30, bonus: 500, on: true },
      { id: 'y68', yuan: 68, bonus: 1500, on: true },
    ],
  },
  // 国家新闻出版署 2019 年《关于防止未成年人沉迷网络游戏的通知》里的限额
  minor: { on: false, tiers: [{ under: 8, single: 0, month: 0 }, { under: 16, single: 50, month: 200 }, { under: 18, single: 100, month: 400 }] },
};

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

/** 读入后台存的设置：缺的、不合法的用默认，格式不对的条目丢掉 */
export function normalizeEconomy(raw: unknown): EconomyConfig {
  const d = DEFAULT_ECONOMY;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<EconomyConfig>;
  const ok = (v: unknown, k: keyof typeof ECONOMY_LIMITS): v is number => typeof v === 'number' && Number.isInteger(v) && v >= ECONOMY_LIMITS[k][0] && v <= ECONOMY_LIMITS[k][1];
  const int = (v: unknown, k: keyof typeof ECONOMY_LIMITS, or: number) => (ok(v, k) ? v : or);
  const bool = (v: unknown, or: boolean) => (typeof v === 'boolean' ? v : or);
  /** 列表：没有就用默认；每条过一遍检查，编号不能重复 */
  const list = <T extends { id: string }>(v: unknown, or: T[], max: number, fix: (x: T) => T | null): T[] => {
    const seen = new Set<string>();
    return (Array.isArray(v) ? (v as T[]) : or).slice(0, max).flatMap((x) => {
      const one = x && typeof x === 'object' && typeof x.id === 'string' && ID.test(x.id) && !seen.has(x.id) ? fix(x) : null;
      if (one) seen.add(one.id);
      return one ? [one] : [];
    });
  };
  const sign = Array.isArray(r.sign) ? r.sign.filter((n) => ok(n, 'coins')).slice(0, 31) : [];
  const tiers = Array.isArray(r.minor?.tiers) ? r.minor.tiers.filter((t) => t && ok(t.under, 'age') && ok(t.single, 'limitYuan') && ok(t.month, 'limitYuan')) : d.minor.tiers;
  return {
    enabled: bool(r.enabled, d.enabled),
    sign: sign.length ? sign : [...d.sign],
    game: {
      human: int(r.game?.human, 'coins', d.game.human),
      win: int(r.game?.win, 'coins', d.game.win),
      bot: int(r.game?.bot, 'coins', d.game.bot),
      minMoves: int(r.game?.minMoves, 'minMoves', d.game.minMoves),
      samePerDay: int(r.game?.samePerDay, 'samePerDay', d.game.samePerDay),
      dayMax: int(r.game?.dayMax, 'dayMax', d.game.dayMax),
    },
    puzzle: { coins: int(r.puzzle?.coins, 'coins', d.puzzle.coins), dayMax: int(r.puzzle?.dayMax, 'dayMax', d.puzzle.dayMax) },
    tasks: list(r.tasks, d.tasks, 20, (t) => (t.kind in TASK_KINDS && ok(t.need, 'need') && ok(t.coins, 'coins') ? { id: t.id, kind: t.kind, need: t.need, coins: t.coins, on: t.on !== false } : null)),
    items: list(r.items, d.items, SHOP_MAX, (x) => {
      const name = typeof x.name === 'string' ? Array.from(x.name.trim()).slice(0, ECONOMY_NAME_MAX).join('') : '';
      if (!(x.slot in LOOKS) || !name || !ok(x.price, 'price')) return null;
      const look: Record<string, string> = {};
      for (const k of Object.keys(LOOKS[x.slot].fields)) {
        const v = x.look?.[k];
        if (typeof v !== 'string' || !(x.slot === 'emote' ? /^[a-z0-9-]{1,40}$/ : COLOR).test(v)) return null;
        look[k] = v;
      }
      return { id: x.id, slot: x.slot, name, price: x.price, on: x.on !== false, look };
    }),
    recharge: {
      clients: {
        web: bool(r.recharge?.clients?.web, d.recharge.clients.web),
        app: bool(r.recharge?.clients?.app, d.recharge.clients.app),
        minigame: bool(r.recharge?.clients?.minigame, d.recharge.clients.minigame),
      },
      rate: int(r.recharge?.rate, 'rate', d.recharge.rate),
      packs: list(r.recharge?.packs, d.recharge.packs, 12, (p) => (ok(p.yuan, 'yuan') && ok(p.bonus, 'dayMax') ? { id: p.id, yuan: p.yuan, bonus: p.bonus, on: p.on !== false } : null)),
    },
    minor: { on: bool(r.minor?.on, d.minor.on), tiers: tiers.map((t) => ({ under: t.under, single: t.single, month: t.month })).sort((a, b) => a.under - b.under) },
  };
}

/** 一档充值到手几个金币 */
export const packCoins = (p: Pick<RechargePack, 'yuan' | 'bonus'>, rate: number): number => p.yuan * rate + p.bonus;

/** 第几次签到给多少（从 0 数） */
export const signCoins = (sign: readonly number[], n: number): number => sign[n % sign.length] ?? 0;

/** 限额打开时这笔能不能充，不能就说原因；age 是实名后的年龄，没实名是 null */
export function rechargeBlock(c: EconomyConfig['minor'], age: number | null, yuan: number, monthYuan: number): string | null {
  if (!c.on) return null;
  if (age === null) return '实名后才能充值';
  const t = c.tiers.find((x) => age < x.under);
  if (!t) return null;
  if (yuan > t.single) return t.single ? `未满 ${t.under} 岁，一次最多充 ${t.single} 元` : `未满 ${t.under} 岁不能充值`;
  return monthYuan + yuan > t.month ? `未满 ${t.under} 岁，每月最多充 ${t.month} 元` : null;
}

/** 被商城卖着的表情，没买的人发不了、也看不到 */
export function lockedEmotes(c: EconomyConfig, owned: readonly string[]): Set<string> {
  return new Set(c.enabled ? c.items.filter((x) => x.slot === 'emote' && !owned.includes(x.id)).map((x) => x.look.emote!) : []);
}

/** 账本里每笔是怎么来的 */
export const COIN_KINDS = { sign: '签到', game: '对局', puzzle: '残局', task: '每日任务', buy: '商城', recharge: '充值', admin: '系统调整', merge: '合并账号' } as const;
export type CoinKind = keyof typeof COIN_KINDS;
export interface CoinEntry {
  id: number;
  at: number;
  kind: CoinKind;
  delta: number;
  balance: number;
  note: string;
}

/** 残局做对后报上来的：哪一题、从头到尾每一手 */
export interface PuzzleClaim {
  kind: 'vcf' | 'vct';
  id: string;
  line: string[];
}

export interface TaskView {
  id: string;
  kind: TaskKind;
  need: number;
  coins: number;
  have: number;
}

/** 玩家打开商城看到的 */
export interface WalletView {
  coins: number;
  owned: string[];
  wear: Wear;
  /** 一共签过几次、今天签了没 */
  sign: { count: number; today: boolean };
  tasks: TaskView[];
  /** 今天对局、残局已经拿了多少 */
  today: { game: number; puzzle: number };
  /** 能不能充值：这一端开着、也接了支付；test 是假支付 */
  recharge: { test: boolean } | null;
}
