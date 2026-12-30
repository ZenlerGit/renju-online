/** 金币和体力：后台配置、体力怎么恢复、充值限额，前后端共用。账本在 apps/server/src/economy/，说明见 docs/规划-金币与体力.md */

/** 会用到体力的玩法。好友房、机器人、学习、复盘、做过的题都不在里面，永远不扣 */
export const ENERGY_PLAYS = {
  rank: '排位',
  casual: '匹配',
  puzzle: '残局新题',
  challenge: '限时挑战',
} as const;
export type EnergyPlay = keyof typeof ENERGY_PLAYS;

export interface PlayCost {
  /** 开始时扣多少体力 */
  cost: number;
  /** 赢了、做对了退回多少体力 */
  back: number;
  /** 赢了、做对了给多少金币 */
  coins: number;
}

export const TASK_KINDS = { puzzle: '做对残局题', game: '下完对局', win: '匹配或排位赢棋' } as const;
export type TaskKind = keyof typeof TASK_KINDS;
export interface EconomyTask {
  kind: TaskKind;
  need: number;
  coins: number;
  on: boolean;
}

/** 从哪打开的：充值和广告按这个分开开关 */
export const CHANNELS = { web: '浏览器', wechat: '微信里', app: '安卓 App', minigame: '微信小游戏' } as const;
export type Channel = keyof typeof CHANNELS;

/** 外观的位置和各要几个颜色 */
export const SHOP_SLOTS = {
  board: { name: '棋盘', colors: ['亮处', '暗处', '线条'] },
  stone: { name: '棋子', colors: ['黑子亮处', '黑子暗处', '白子亮处', '白子暗处'] },
  frame: { name: '头像框', colors: ['颜色一', '颜色二'] },
} as const;
export type ShopSlot = keyof typeof SHOP_SLOTS;
export interface ShopItem {
  id: string;
  slot: ShopSlot;
  name: string;
  price: number;
  colors: string[];
  /** 下架后不能再买，买过的照样能用 */
  on: boolean;
}

export interface CoinPack {
  id: string;
  yuan: number;
  /** 按兑换比例算出来以外多送的金币 */
  bonus: number;
  on: boolean;
}

export const AGE_BANDS = { child: '不满 8 岁', young: '8 到 15 岁', teen: '16、17 岁', adult: '成年' } as const;
export type AgeBand = keyof typeof AGE_BANDS;

export interface EconomyConfig {
  enabled: boolean;
  energy: {
    max: number;
    /** 几分钟恢复 1 点 */
    minutes: number;
    /** 注册后几天内不扣体力 */
    newbieDays: number;
    /** 金币买一次给多少、多少金币、一天几次 */
    packSize: number;
    packPrice: number;
    packPerDay: number;
    plays: Record<EnergyPlay, PlayCost>;
  };
  ads: { on: Record<Channel, boolean>; energy: number; perDay: number; seconds: number };
  /** 签到第 1 到 7 次各给多少，签满从头来，断了不清零 */
  sign: number[];
  tasks: EconomyTask[];
  /** 一天里赢棋、做对题最多拿多少金币 */
  playCoinsPerDay: number;
  /** 不到这么多手的对局不给金币、不退体力、不算任务 */
  minMoves: number;
  shop: ShopItem[];
  pay: {
    /** 充值入口按端开关 */
    on: Record<Channel, boolean>;
    /** 1 元换多少金币 */
    rate: number;
    packs: CoinPack[];
    /** 测试用：点一下就当付过了，不真收钱 */
    fake: boolean;
  };
  /** 未成年人充值限额，单位元；打开后没有年龄信息的人不能充值 */
  minors: { on: boolean; young: { once: number; month: number }; teen: { once: number; month: number } };
}

const play = (cost: number, back: number, coins: number): PlayCost => ({ cost, back, coins });
const item = (id: string, slot: ShopSlot, name: string, price: number, ...colors: string[]): ShopItem => ({ id, slot, name, price, colors, on: true });

export const DEFAULT_ECONOMY_CONFIG: EconomyConfig = {
  enabled: false,
  energy: {
    max: 20,
    minutes: 10,
    newbieDays: 3,
    packSize: 10,
    packPrice: 50,
    packPerDay: 5,
    plays: { rank: play(3, 1, 10), casual: play(0, 0, 5), puzzle: play(1, 0, 2), challenge: play(2, 0, 0) },
  },
  ads: { on: { web: false, wechat: false, app: false, minigame: false }, energy: 5, perDay: 3, seconds: 15 },
  sign: [20, 20, 30, 30, 40, 40, 80],
  tasks: [
    { kind: 'puzzle', need: 5, coins: 20, on: true },
    { kind: 'game', need: 2, coins: 20, on: true },
    { kind: 'win', need: 1, coins: 30, on: true },
  ],
  playCoinsPerDay: 100,
  minMoves: 10,
  shop: [
    item('board-bamboo', 'board', '竹影', 800, '#e6e3b4', '#c9c98a', '#5d6b2f'),
    item('board-ink', 'board', '水墨', 1200, '#f3f1ea', '#d9d5c8', '#4a4a4a'),
    item('board-lacquer', 'board', '朱漆', 2000, '#d98a6a', '#b85c42', '#5a1f14'),
    item('stone-jade', 'stone', '墨玉白玉', 800, '#4d7a66', '#0f2a20', '#ffffff', '#cfe3d4'),
    item('stone-night', 'stone', '星夜', 1200, '#5b6fa8', '#10162e', '#fff7dd', '#e3c77a'),
    item('stone-cinnabar', 'stone', '朱砂', 2000, '#a63b32', '#3a0c0a', '#fffaf4', '#eccfbd'),
    item('frame-bronze', 'frame', '青铜', 300, '#d8a56a', '#7a4a22'),
    item('frame-jade', 'frame', '翠玉', 800, '#a8e0c0', '#1a6440'),
    item('frame-gold', 'frame', '鎏金', 2000, '#ffe9a6', '#c98a12'),
  ],
  pay: {
    on: { web: false, wechat: false, app: false, minigame: false },
    rate: 100,
    packs: [
      { id: 'p1', yuan: 1, bonus: 0, on: true },
      { id: 'p6', yuan: 6, bonus: 60, on: true },
      { id: 'p30', yuan: 30, bonus: 500, on: true },
      { id: 'p68', yuan: 68, bonus: 1500, on: true },
    ],
    fake: false,
  },
  minors: { on: false, young: { once: 50, month: 200 }, teen: { once: 100, month: 400 } },
};

/** 每一项能填的范围，后台表单和校验共用 */
export const ECONOMY_LIMITS = {
  max: [1, 200],
  minutes: [1, 240],
  newbieDays: [0, 90],
  energy: [0, 200],
  price: [0, 1_000_000],
  coins: [0, 100_000],
  perDay: [0, 50],
  seconds: [0, 60],
  need: [1, 50],
  minMoves: [0, 100],
  yuan: [1, 648],
  rate: [1, 10_000],
  limit: [0, 10_000],
} as const;
const HEX = /^#[0-9a-f]{6}$/i;
const ID = /^[\w-]{1,40}$/;
const MAX_LIST = 60;

/** 读入后台存的设置：缺的、不合法的用默认 */
export function normalizeEconomy(raw: unknown): EconomyConfig {
  const d = DEFAULT_ECONOMY_CONFIG;
  type Loose = Record<string, unknown>;
  const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});
  const int = (v: unknown, k: keyof typeof ECONOMY_LIMITS, or: number) => (typeof v === 'number' && Number.isInteger(v) && v >= ECONOMY_LIMITS[k][0] && v <= ECONOMY_LIMITS[k][1] ? v : or);
  const bool = (v: unknown, or: boolean) => (typeof v === 'boolean' ? v : or);
  const list = <T>(v: unknown, or: T[], read: (x: Loose) => T | null): T[] => (Array.isArray(v) ? v.slice(0, MAX_LIST).flatMap((x) => read(obj(x)) ?? []) : or);
  const channels = (v: unknown, or: Record<Channel, boolean>) => Object.fromEntries((Object.keys(CHANNELS) as Channel[]).map((c) => [c, bool(obj(v)[c], or[c])])) as Record<Channel, boolean>;
  const once = <T extends { id: string }>(l: T[]) => l.filter((x, i) => l.findIndex((y) => y.id === x.id) === i);
  const name = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 8) : '');

  const r = obj(raw);
  const e = obj(r.energy);
  const a = obj(r.ads);
  const p = obj(r.pay);
  const m = obj(r.minors);
  const plays = Object.fromEntries(
    (Object.keys(ENERGY_PLAYS) as EnergyPlay[]).map((k) => {
      const x = obj(obj(e.plays)[k]);
      const y = d.energy.plays[k];
      const cost = int(x.cost, 'energy', y.cost);
      return [k, { cost, back: Math.min(cost, int(x.back, 'energy', y.back)), coins: int(x.coins, 'coins', y.coins) }];
    }),
  ) as Record<EnergyPlay, PlayCost>;
  const band = (k: 'young' | 'teen') => ({ once: int(obj(m[k]).once, 'limit', d.minors[k].once), month: int(obj(m[k]).month, 'limit', d.minors[k].month) });
  return {
    enabled: r.enabled === true,
    energy: {
      max: int(e.max, 'max', d.energy.max),
      minutes: int(e.minutes, 'minutes', d.energy.minutes),
      newbieDays: int(e.newbieDays, 'newbieDays', d.energy.newbieDays),
      packSize: int(e.packSize, 'max', d.energy.packSize),
      packPrice: int(e.packPrice, 'price', d.energy.packPrice),
      packPerDay: int(e.packPerDay, 'perDay', d.energy.packPerDay),
      plays,
    },
    ads: { on: channels(a.on, d.ads.on), energy: int(a.energy, 'max', d.ads.energy), perDay: int(a.perDay, 'perDay', d.ads.perDay), seconds: int(a.seconds, 'seconds', d.ads.seconds) },
    sign: Array.from({ length: 7 }, (_, i) => int(Array.isArray(r.sign) ? r.sign[i] : undefined, 'coins', d.sign[i]!)),
    tasks: list(r.tasks, d.tasks, (x) => (typeof x.kind === 'string' && Object.hasOwn(TASK_KINDS, x.kind) ? { kind: x.kind as TaskKind, need: int(x.need, 'need', 1), coins: int(x.coins, 'coins', 0), on: bool(x.on, true) } : null)).filter((t, i, l) => l.findIndex((y) => y.kind === t.kind) === i),
    playCoinsPerDay: int(r.playCoinsPerDay, 'coins', d.playCoinsPerDay),
    minMoves: int(r.minMoves, 'minMoves', d.minMoves),
    shop: once(
      list(r.shop, d.shop, (x) => {
        if (typeof x.id !== 'string' || !ID.test(x.id) || typeof x.slot !== 'string' || !Object.hasOwn(SHOP_SLOTS, x.slot)) return null;
        const slot = x.slot as ShopSlot;
        const colors = SHOP_SLOTS[slot].colors.map((_, i) => (Array.isArray(x.colors) && typeof x.colors[i] === 'string' && HEX.test(x.colors[i]) ? (x.colors[i] as string) : '#888888'));
        return { id: x.id, slot, name: name(x.name) || SHOP_SLOTS[slot].name, price: int(x.price, 'price', 1000), colors, on: bool(x.on, true) };
      }),
    ),
    pay: {
      on: channels(p.on, d.pay.on),
      rate: int(p.rate, 'rate', d.pay.rate),
      packs: once(list(p.packs, d.pay.packs, (x) => (typeof x.id === 'string' && ID.test(x.id) ? { id: x.id, yuan: int(x.yuan, 'yuan', 1), bonus: int(x.bonus, 'coins', 0), on: bool(x.on, true) } : null))),
      fake: p.fake === true,
    },
    minors: { on: m.on === true, young: band('young'), teen: band('teen') },
  };
}

/** 存下来的体力：at 时有 value 点，之后的恢复现算 */
export interface EnergyState {
  value: number;
  at: number;
}

/** 算到 now：没满每过 minutes 分钟加 1，满了就停；买来的能超过上限，超过时不恢复 */
export function energyAt(s: EnergyState, now: number, c: Pick<EconomyConfig['energy'], 'max' | 'minutes'>): EnergyState {
  if (s.value >= c.max) return { value: s.value, at: now };
  const step = c.minutes * 60_000;
  const n = Math.max(0, Math.floor((now - s.at) / step));
  return s.value + n >= c.max ? { value: c.max, at: now } : { value: s.value + n, at: s.at + n * step };
}

/** 这一档给多少金币 */
export const packCoins = (p: CoinPack, rate: number): number => p.yuan * rate + p.bonus;

/** 能不能充这一笔，不能就说为什么。month 是这个月已经充了多少元 */
export function rechargeBlock(c: EconomyConfig['minors'], age: AgeBand | null, yuan: number, month: number): string | null {
  if (!c.on || age === 'adult') return null;
  if (!age) return '要先完成实名认证';
  if (age === 'child') return '不满 8 岁不能充值';
  const lim = c[age];
  if (yuan > lim.once) return `未成年人一次最多充 ${lim.once} 元`;
  return month + yuan > lim.month ? `未成年人一个月最多充 ${lim.month} 元` : null;
}

export interface TaskView {
  kind: TaskKind;
  need: number;
  coins: number;
  done: number;
  got: boolean;
}

/** GET /api/rooms/economy：我的金币、体力和今天还能领什么 */
export interface EconomyView {
  coins: number;
  /** nextMs 是离下 1 点还有多久，满了是 0；freeUntil 之前不扣体力 */
  energy: { value: number; max: number; nextMs: number; freeUntil: number | null };
  sign: { rewards: number[]; count: number; today: boolean };
  tasks: TaskView[];
  packsLeft: number;
  adsLeft: number;
  owned: string[];
  worn: Partial<Record<ShopSlot, string>>;
  /** 这一端能不能充值 */
  pay: boolean;
}

export const LEDGER_REASONS = {
  sign: '签到',
  task: '每日任务',
  win: '赢棋、做对题',
  shop: '买外观',
  pack: '金币换体力',
  ad: '看广告',
  play: '开始玩',
  back: '赢了退回',
  regen: '自然恢复',
  start: '初始体力',
  pay: '充值',
  refund: '退款',
  admin: '后台调整',
  merge: '并号',
} as const;
export type LedgerReason = keyof typeof LEDGER_REASONS;
export interface LedgerRow {
  id: number;
  kind: 'coin' | 'energy';
  delta: number;
  balance: number;
  reason: LedgerReason;
  ref: string | null;
  note: string;
  at: number;
}
