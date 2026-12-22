import { BAR_ITEMS, type BarItem, type BarState, type SiteConfig } from '@renju/core';

export type SlotName = 'top' | 'ruleLeft' | 'ruleRight' | 'card' | 'under' | 'bar';
export type ActionStyle = 'big' | 'icon';
export type ActionTone = 'dark' | 'light' | 'go' | 'cancel' | 'warn';

export type RoomActionId =
  | BarItem
  | 'ready'
  | 'stand'
  | 'join0'
  | 'join1'
  /** 加入游戏：坐到人少一队的空位（简易模式用） */
  | 'join'
  | 'share'
  | 'settings'
  /** 空位：占一个按钮的位置、不显示，用来把按钮固定在「左 1 / 左 2 / 右 1 / 右 2」这样的格子里；可以放多个 */
  | 'gap';

export interface SlotItem {
  id: RoomActionId;
  style?: ActionStyle;
  tone?: ActionTone;
  label?: string;
}

export interface OpeningBoxPos {
  /** 相对于棋盘舞台宽度的百分比 (0..100) */
  x: number;
  /** 相对于棋盘舞台高度的百分比 (0..100) */
  y: number;
  /** 缩放倍率 (0.4..2.0) */
  scale: number;
}

export interface OpeningLayoutConfig {
  splash: OpeningBoxPos;
  badge: OpeningBoxPos;
  /** 最后 10 秒大号读秒：相对于当前行动方的队伍框（x、y 为队伍框宽高百分比） */
  countdown: OpeningBoxPos;
  /** 交换 / 不交换悬浮按钮：相对于棋盘舞台（默认底部居中偏下） */
  swap?: OpeningBoxPos;
  /** 清空 / 确定悬浮按钮：相对于棋盘舞台（默认底部居中偏下） */
  openingBtns?: OpeningBoxPos;
  /** 添加 AI 机器人按钮：相对于队伍框 */
  aiBtn?: OpeningBoxPos;
  /** 角标自定义样式与文案模板（留空用精简默认：{opening} / {opening} · {coord} / {point}） */
  badgeFormat?: string;
  badgeFont?: number;
  badgePadX?: number;
  badgePadY?: number;
}

export const DEFAULT_OPENING_LAYOUT: OpeningLayoutConfig = {
  // 开局名大图：棋盘下半部分中间（中心点），可在 /debug/room 拖动/缩放微调
  splash: { x: 50, y: 72, scale: 0.9 },
  // 缩小角标：棋盘左下角、和水印同一行（左边缘位置），可在 /debug/room 拖动/缩放/改文案格式
  badge: { x: 2, y: 102, scale: 1 },
  // 大号读秒：当前行动方队伍框正中
  countdown: { x: 50, y: 50, scale: 1 },
  // 交换 / 不交换按钮：居中偏下，比角落更顺手
  swap: { x: 50, y: 84, scale: 1.08 },
  // 清空 / 确定按钮：居中聚拢、加大一点，可拖拽调节
  openingBtns: { x: 50, y: 88, scale: 1 },
  // 添加 AI 机器人按钮：队伍框右上内侧，不再被顶栏挡住
  aiBtn: { x: 96, y: 10, scale: 1 },
  badgeFormat: '',
  badgeFont: 10.5,
  badgePadX: 7,
  badgePadY: 2,
};

export function defaultOpeningLayout(): OpeningLayoutConfig {
  return JSON.parse(JSON.stringify(DEFAULT_OPENING_LAYOUT)) as OpeningLayoutConfig;
}

export type RoomLayoutConfig = Record<BarState, Record<SlotName, SlotItem[]>>;

export const ROOM_STATE_ORDER: BarState[] = ['seat', 'seatReview', 'preWatch', 'watchReview', 'play', 'watch'];

export const ROOM_STATE_LABELS: Record<BarState, string> = {
  seat: '开局前 · 座位上',
  seatReview: '开局前 · 座位看棋盘',
  preWatch: '开局前 · 观众',
  watchReview: '开局前 · 观众看棋盘',
  play: '对局中 · 选手',
  watch: '对局中 · 观众',
};

export const SLOT_ORDER: SlotName[] = ['top', 'ruleLeft', 'ruleRight', 'card', 'under', 'bar'];

export const SLOT_LABELS: Record<SlotName, string> = {
  top: '顶栏右侧',
  ruleLeft: '规则栏左侧',
  ruleRight: '规则栏右侧',
  card: '棋盘中（规则下）',
  under: '棋盘下方操作栏',
  bar: '底栏',
};

export const TONE_LABELS: Record<ActionTone, string> = {
  dark: '深主色',
  light: '浅白',
  go: '绿色',
  cancel: '红色',
  warn: '橙警',
};

export interface RoomActionMeta {
  name: string;
  defaultStyle: ActionStyle;
  defaultTone: ActionTone;
  states: readonly BarState[];
  guide?: string;
}

const ALL_STATES: readonly BarState[] = ['seat', 'seatReview', 'preWatch', 'watchReview', 'play', 'watch'];
const SEAT_PRE: readonly BarState[] = ['seat', 'seatReview'];
const WATCH_PRE: readonly BarState[] = ['preWatch', 'watchReview'];

export const ROOM_ACTIONS: Record<RoomActionId, RoomActionMeta> = {
  ready: { name: '准备/取消', defaultStyle: 'big', defaultTone: 'go', states: ['seat', 'seatReview'] },
  stand: { name: '下来观战', defaultStyle: 'big', defaultTone: 'light', states: SEAT_PRE },
  join0: { name: '加入黑方', defaultStyle: 'big', defaultTone: 'dark', states: WATCH_PRE },
  join1: { name: '加入白方', defaultStyle: 'big', defaultTone: 'light', states: WATCH_PRE },
  join: { name: '加入游戏', defaultStyle: 'big', defaultTone: 'dark', states: WATCH_PRE },
  view: { name: '查看棋盘', defaultStyle: 'big', defaultTone: 'light', states: ['seat', 'preWatch'], guide: 'free' },
  unreview: { name: '返回准备规则', defaultStyle: 'big', defaultTone: 'dark', states: ['seatReview', 'watchReview'] },
  bwd: { name: '后退', defaultStyle: 'big', defaultTone: 'light', states: ['seatReview'] },
  fwd: { name: '前进', defaultStyle: 'big', defaultTone: 'light', states: ['seatReview'] },
  reset: { name: '回到终局', defaultStyle: 'icon', defaultTone: 'light', states: ['seatReview'] },
  rules: { name: '换规则', defaultStyle: 'big', defaultTone: 'dark', states: SEAT_PRE },
  undo: { name: '悔棋', defaultStyle: 'big', defaultTone: 'light', states: ['play'] },
  resign: { name: '认输', defaultStyle: 'big', defaultTone: 'warn', states: ['play'] },
  draw: { name: '求和', defaultStyle: 'big', defaultTone: 'light', states: ['play'] },
  auto: { name: '托管', defaultStyle: 'icon', defaultTone: 'light', states: ['play'] },
  chat: { name: '聊天', defaultStyle: 'icon', defaultTone: 'light', states: ALL_STATES, guide: 'chat' },
  hist: { name: '历史对局', defaultStyle: 'icon', defaultTone: 'light', states: ALL_STATES, guide: 'history' },
  emote: { name: '表情', defaultStyle: 'icon', defaultTone: 'light', states: ALL_STATES },
  voice: { name: '语音包', defaultStyle: 'icon', defaultTone: 'light', states: ALL_STATES },
  guide: { name: '新手指引', defaultStyle: 'icon', defaultTone: 'light', states: ['seat', 'seatReview', 'preWatch', 'watchReview'] },
  share: { name: '分享', defaultStyle: 'icon', defaultTone: 'light', states: ALL_STATES, guide: 'share' },
  settings: { name: '设置', defaultStyle: 'icon', defaultTone: 'light', states: ALL_STATES, guide: 'settings' },
  gap: { name: '空位', defaultStyle: 'big', defaultTone: 'light', states: ALL_STATES },
};

export const ALL_ACTION_IDS = Object.keys(ROOM_ACTIONS) as RoomActionId[];

function defaultTools(st: BarState): SlotItem[] {
  const base: SlotItem[] = [
    { id: 'chat', style: 'icon', tone: 'light' },
    { id: 'hist', style: 'icon', tone: 'light' },
    { id: 'emote', style: 'icon', tone: 'light' },
    { id: 'voice', style: 'icon', tone: 'light' },
  ];
  if (st === 'play') base.push({ id: 'auto', style: 'icon', tone: 'light' });
  if (st === 'seatReview') base.push({ id: 'reset', style: 'icon', tone: 'light' });
  if (st !== 'play' && st !== 'watch') base.push({ id: 'guide', style: 'icon', tone: 'light' });
  return base;
}

/** 出厂布局。底栏顺序跟后台「底栏顺序」走（已经放进规则栏、棋盘下的按钮不再重复放进底栏） */
export function createDefaultRoomLayout(siteRoomBar?: Record<BarState, BarItem[]>): RoomLayoutConfig {
  const out = {} as RoomLayoutConfig;
  for (const st of ROOM_STATE_ORDER) {
    out[st] = {
      top: [
        { id: 'share', style: 'icon', tone: 'light' },
        { id: 'settings', style: 'icon', tone: 'light' },
      ],
      ruleLeft: [],
      ruleRight:
        st === 'seat' || st === 'seatReview'
          ? [{ id: 'rules', style: 'big', tone: 'dark', label: '换规则' }]
          : [],
      card:
        st === 'seat'
          ? [
              { id: 'stand', style: 'big', tone: 'light', label: '下来观战' },
              { id: 'ready', style: 'big', tone: 'go' },
            ]
          : st === 'preWatch'
            ? [
                { id: 'join0', style: 'big', tone: 'dark' },
                { id: 'join1', style: 'big', tone: 'light' },
              ]
            : [],
      // 棋盘下固定 4 格：左 1、左 2、右 1、右 2（空格用「空位」占住）
      under:
        st === 'play'
          ? [
              { id: 'undo', style: 'big', tone: 'light', label: '悔棋' },
              { id: 'gap' },
              { id: 'resign', style: 'big', tone: 'warn', label: '认输' },
              { id: 'draw', style: 'big', tone: 'light', label: '求和' },
            ]
          : st === 'seatReview'
            ? [
                { id: 'unreview', style: 'big', tone: 'go', label: '返回准备' },
                { id: 'bwd', style: 'big', tone: 'light', label: '后退' },
                { id: 'fwd', style: 'big', tone: 'light', label: '前进' },
                { id: 'gap' },
              ]
            : st === 'watchReview'
              ? [{ id: 'gap' }, { id: 'unreview', style: 'big', tone: 'go', label: '返回准备' }, { id: 'gap' }, { id: 'gap' }]
              : [],
      bar: [],
    };
    const placed = new Set<RoomActionId>(SLOT_ORDER.filter((x) => x !== 'bar').flatMap((x) => out[st][x].map((i) => i.id)));
    out[st].bar = siteRoomBar?.[st] ? siteRoomBar[st].filter((id) => !placed.has(id)).map((id) => ({ id })) : defaultTools(st);
  }
  return out;
}

/** 简易模式的出厂布局：棋盘中间只有加入游戏、下来观战和准备，对局中悔棋、认输、求和，底栏只有聊天和历史对局 */
export function createDefaultSimpleLayout(): RoomLayoutConfig {
  const out = {} as RoomLayoutConfig;
  const bar: SlotItem[] = [
    { id: 'chat', style: 'icon', tone: 'light' },
    { id: 'hist', style: 'icon', tone: 'light' },
  ];
  for (const st of ROOM_STATE_ORDER) {
    const seat = st === 'seat' || st === 'seatReview';
    const watch = st === 'preWatch' || st === 'watchReview';
    out[st] = {
      top: [],
      ruleLeft: [],
      ruleRight: [],
      card: seat
        ? [
            { id: 'stand', style: 'big', tone: 'light', label: '下来观战' },
            { id: 'ready', style: 'big', tone: 'go' },
          ]
        : watch
          ? [{ id: 'join', style: 'big', tone: 'dark', label: '加入游戏' }]
          : [],
      under:
        st === 'play'
          ? [
              { id: 'undo', style: 'big', tone: 'light', label: '悔棋' },
              { id: 'resign', style: 'big', tone: 'warn', label: '认输' },
              { id: 'draw', style: 'big', tone: 'light', label: '求和' },
            ]
          : [],
      bar: bar.map((x) => ({ ...x })),
    };
  }
  return out;
}

/** 简易模式房间用的布局：后台发布过简易布局就用它，否则用出厂的 */
export function simpleRoomLayout(published: unknown): RoomLayoutConfig {
  const base = createDefaultSimpleLayout();
  return published ? sanitizeRoomLayout(published, base) : base;
}

export function cloneLayout(cfg: RoomLayoutConfig): RoomLayoutConfig {
  return JSON.parse(JSON.stringify(cfg)) as RoomLayoutConfig;
}

export function sanitizeRoomLayout(raw: unknown, fallback: RoomLayoutConfig): RoomLayoutConfig {
  if (!raw || typeof raw !== 'object') return cloneLayout(fallback);
  const obj = raw as Record<string, unknown>;
  const out = {} as RoomLayoutConfig;
  for (const st of ROOM_STATE_ORDER) {
    const srcState = (obj[st] && typeof obj[st] === 'object' ? obj[st] : {}) as Record<string, unknown>;
    out[st] = { top: [], ruleLeft: [], ruleRight: [], card: [], under: [], bar: [] };
    for (const slot of SLOT_ORDER) {
      const list = Array.isArray(srcState[slot]) ? srcState[slot] : fallback[st][slot];
      const seen = new Set<RoomActionId>();
      out[st][slot] = (list as unknown[])
        .map((x): SlotItem | null => {
          if (!x || typeof x !== 'object') return null;
          const r = x as Record<string, unknown>;
          const id = r.id as RoomActionId;
          if (!(id in ROOM_ACTIONS) || seen.has(id)) return null;
          if (id === 'gap') return { id };
          seen.add(id);
          const meta = ROOM_ACTIONS[id];
          const style: ActionStyle = r.style === 'big' || r.style === 'icon' ? r.style : meta.defaultStyle;
          const tone: ActionTone =
            r.tone === 'dark' || r.tone === 'light' || r.tone === 'go' || r.tone === 'cancel' || r.tone === 'warn'
              ? r.tone
              : meta.defaultTone;
          const label = typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 12) : undefined;
          return label ? { id, style, tone, label } : { id, style, tone };
        })
        .filter((x): x is SlotItem => x !== null);
    }
  }
  return out;
}

export function sanitizeOpeningLayout(raw: unknown): OpeningLayoutConfig {
  const clamp = (v: unknown, min: number, max: number, dft: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v * 100) / 100)) : dft;
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const sp = obj.splash && typeof obj.splash === 'object' ? (obj.splash as Record<string, unknown>) : {};
  const bd = obj.badge && typeof obj.badge === 'object' ? (obj.badge as Record<string, unknown>) : {};
  const cd = obj.countdown && typeof obj.countdown === 'object' ? (obj.countdown as Record<string, unknown>) : {};
  const sw = obj.swap && typeof obj.swap === 'object' ? (obj.swap as Record<string, unknown>) : {};
  const ob = obj.openingBtns && typeof obj.openingBtns === 'object' ? (obj.openingBtns as Record<string, unknown>) : {};
  const ab = obj.aiBtn && typeof obj.aiBtn === 'object' ? (obj.aiBtn as Record<string, unknown>) : {};
  const dSwap = DEFAULT_OPENING_LAYOUT.swap!;
  const dOb = DEFAULT_OPENING_LAYOUT.openingBtns!;
  const dAb = DEFAULT_OPENING_LAYOUT.aiBtn!;
  return {
    splash: {
      x: clamp(sp.x, 0, 100, DEFAULT_OPENING_LAYOUT.splash.x),
      y: clamp(sp.y, 0, 115, DEFAULT_OPENING_LAYOUT.splash.y),
      scale: clamp(sp.scale, 0.35, 2, DEFAULT_OPENING_LAYOUT.splash.scale),
    },
    badge: {
      x: clamp(bd.x, 0, 100, DEFAULT_OPENING_LAYOUT.badge.x),
      y: clamp(bd.y, 0, 110, DEFAULT_OPENING_LAYOUT.badge.y),
      scale: clamp(bd.scale, 0.5, 2.2, DEFAULT_OPENING_LAYOUT.badge.scale),
    },
    countdown: {
      x: clamp(cd.x, -20, 120, DEFAULT_OPENING_LAYOUT.countdown.x),
      y: clamp(cd.y, -60, 160, DEFAULT_OPENING_LAYOUT.countdown.y),
      scale: clamp(cd.scale, 0.3, 2.5, DEFAULT_OPENING_LAYOUT.countdown.scale),
    },
    swap: {
      x: clamp(sw.x, 0, 100, dSwap.x),
      y: clamp(sw.y, 0, 115, dSwap.y),
      scale: clamp(sw.scale, 0.5, 2.2, dSwap.scale),
    },
    openingBtns: {
      x: clamp(ob.x, 0, 100, dOb.x),
      y: clamp(ob.y, 0, 115, dOb.y),
      scale: clamp(ob.scale, 0.5, 2.2, dOb.scale),
    },
    aiBtn: {
      x: clamp(ab.x, -20, 120, dAb.x),
      y: clamp(ab.y, -40, 140, dAb.y),
      scale: clamp(ab.scale, 0.5, 2.2, dAb.scale),
    },
    badgeFormat: typeof obj.badgeFormat === 'string' ? obj.badgeFormat.slice(0, 60) : DEFAULT_OPENING_LAYOUT.badgeFormat,
    badgeFont: clamp(obj.badgeFont, 8, 24, DEFAULT_OPENING_LAYOUT.badgeFont ?? 10.5),
    badgePadX: clamp(obj.badgePadX, 0, 28, DEFAULT_OPENING_LAYOUT.badgePadX ?? 7),
    badgePadY: clamp(obj.badgePadY, 0, 20, DEFAULT_OPENING_LAYOUT.badgePadY ?? 2),
  };
}

const KEY_DEBUG_LAYOUT = 'renju.debug.roomLayout.v2';
const KEY_DEBUG_OPENING = 'renju.debug.openingLayout.v2';
const KEY_APPLY_ROOM = 'renju.debug.applyRoomLayout.v1';

export function isLocalDebugHost(): boolean {
  return import.meta.env.DEV || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
}

export function loadDebugRoomLayout(fallback: RoomLayoutConfig): RoomLayoutConfig {
  try {
    const raw = localStorage.getItem(KEY_DEBUG_LAYOUT);
    return raw ? sanitizeRoomLayout(JSON.parse(raw), fallback) : cloneLayout(fallback);
  } catch {
    return cloneLayout(fallback);
  }
}

export function saveDebugRoomLayout(cfg: RoomLayoutConfig): void {
  try {
    localStorage.setItem(KEY_DEBUG_LAYOUT, JSON.stringify(cfg));
  } catch {}
}

export function clearDebugRoomLayout(): void {
  try {
    localStorage.removeItem(KEY_DEBUG_LAYOUT);
    localStorage.removeItem(KEY_DEBUG_OPENING);
  } catch {}
}

export function loadDebugOpeningLayout(fallback: OpeningLayoutConfig): OpeningLayoutConfig {
  try {
    const raw = localStorage.getItem(KEY_DEBUG_OPENING);
    return raw ? sanitizeOpeningLayout(JSON.parse(raw)) : JSON.parse(JSON.stringify(fallback));
  } catch {
    return JSON.parse(JSON.stringify(fallback)) as OpeningLayoutConfig;
  }
}

export function saveDebugOpeningLayout(cfg: OpeningLayoutConfig): void {
  try {
    localStorage.setItem(KEY_DEBUG_OPENING, JSON.stringify(cfg));
  } catch {}
}

/** 只有在调试台里打开过「套用到我这台浏览器的真实房间」才会是 true，只影响这台浏览器 */
export function isApplyDebugLayoutEnabled(): boolean {
  try {
    return localStorage.getItem(KEY_APPLY_ROOM) === '1';
  } catch {
    return false;
  }
}

export function setApplyDebugLayoutEnabled(on: boolean): void {
  try {
    localStorage.setItem(KEY_APPLY_ROOM, on ? '1' : '0');
  } catch {}
}

/** 已发布的房间布局（后台站点配置里的），没发布过就是出厂布局 */
export function publishedRoomLayout(site: SiteConfig): RoomLayoutConfig {
  const base = createDefaultRoomLayout(site.roomBar);
  return site.roomLayout?.layout ? sanitizeRoomLayout(site.roomLayout.layout, base) : base;
}

export function publishedOpeningLayout(site: SiteConfig): OpeningLayoutConfig {
  return site.roomLayout?.opening ? sanitizeOpeningLayout(site.roomLayout.opening) : defaultOpeningLayout();
}

/** 房间实际用的布局：这台浏览器开了「套用调试台布局」就用调试台里还没发布的，否则用已发布的 */
export function getEffectiveRoomLayout(site: SiteConfig): RoomLayoutConfig {
  const pub = publishedRoomLayout(site);
  return isApplyDebugLayoutEnabled() ? loadDebugRoomLayout(pub) : pub;
}

export function getEffectiveOpeningLayout(site: SiteConfig): OpeningLayoutConfig {
  const pub = publishedOpeningLayout(site);
  return isApplyDebugLayoutEnabled() ? loadDebugOpeningLayout(pub) : pub;
}

export function itemStyleOf(item: SlotItem): ActionStyle {
  return item.style ?? ROOM_ACTIONS[item.id].defaultStyle;
}

export function itemToneOf(item: SlotItem): ActionTone {
  return item.tone ?? ROOM_ACTIONS[item.id].defaultTone;
}

export function itemLabelOf(item: SlotItem): string {
  return item.label || ROOM_ACTIONS[item.id].name;
}

/** 底栏宽度计算：大按钮 74px，图标按钮 46px，间距 4px，放不下的自动进「更多」 */
export function computeBarLayout(
  items: readonly SlotItem[],
  isAvailable: (id: RoomActionId) => boolean,
  pageW: number,
): { shown: SlotItem[]; hidden: SlotItem[] } {
  const order = items.filter((item) => item.id !== 'gap' && isAvailable(item.id));
  const BIG = 74;
  const ICON = 46;
  const GAP = 4;
  const width = Math.min(456, pageW - 24) - 16;
  const w = (item: SlotItem) => (itemStyleOf(item) === 'big' ? BIG : ICON);
  const total = order.reduce((n, item, i) => n + w(item) + (i ? GAP : 0), 0);
  if (total <= width) return { shown: order, hidden: [] };
  const cap = width - ICON - GAP;
  const shown: SlotItem[] = [];
  const hidden: SlotItem[] = [];
  let used = 0;
  for (const item of order) {
    const need = w(item) + (shown.length ? GAP : 0);
    if (used + need <= cap) {
      shown.push(item);
      used += need;
    } else {
      hidden.push(item);
    }
  }
  return { shown, hidden };
}

export function summarizeLayoutDiff(
  base: RoomLayoutConfig,
  cur: RoomLayoutConfig,
  opening?: OpeningLayoutConfig,
): string[] {
  const lines: string[] = [];
  const fmt = (items: SlotItem[]) =>
    items.length === 0
      ? '（空）'
      : items
          .map((x) => {
            const name = itemLabelOf(x);
            const st = itemStyleOf(x) === 'big' ? '大' : '图';
            const tn = TONE_LABELS[itemToneOf(x)];
            return `${name}[${st}/${tn}]`;
          })
          .join(' → ');
  for (const st of ROOM_STATE_ORDER) {
    const diffs: string[] = [];
    for (const slot of SLOT_ORDER) {
      const norm = (arr: SlotItem[]) =>
        JSON.stringify(arr.map((x) => ({ id: x.id, style: itemStyleOf(x), tone: itemToneOf(x), label: x.label || '' })));
      if (norm(base[st][slot]) !== norm(cur[st][slot])) diffs.push(`  - ${SLOT_LABELS[slot]}：${fmt(cur[st][slot])}`);
    }
    if (diffs.length) {
      lines.push(`【${ROOM_STATE_LABELS[st]}】`);
      lines.push(...diffs);
    }
  }
  if (opening && JSON.stringify(opening) !== JSON.stringify(DEFAULT_OPENING_LAYOUT)) {
    lines.push('【开局名称、读秒位置与大小】');
    lines.push(`  - 开局名大图（中心点，相对棋盘）：x=${opening.splash.x}%, y=${opening.splash.y}%, scale=${opening.splash.scale}`);
    lines.push(`  - 开局名角标（左边缘，相对棋盘）：x=${opening.badge.x}%, y=${opening.badge.y}%, scale=${opening.badge.scale}`);
    lines.push(`  - 最后10秒大号读秒（中心点，相对队伍框）：x=${opening.countdown.x}%, y=${opening.countdown.y}%, scale=${opening.countdown.scale}`);
  }
  return lines;
}
