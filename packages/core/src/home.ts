/**
 * 首页（完整模式）的三块：轮播大图、快捷入口、资讯。轮播和快捷入口存在站点配置 `home` 里，资讯存在服务端的 news 表。
 * 每条都能设上下架时间、给谁看、点了去哪；后台「内容 → 首页」里改。规格见 docs/规划-首页推广位.md。
 */

/** 条目给谁看（界面模式） */
export interface HomeAudience {
  full: boolean;
  simple: boolean;
}

/** 站内画好的插画，图在前端 HomeArt.tsx */
export const HOME_ART = { master: '大师机器人' } as const;
export type HomeArtName = keyof typeof HOME_ART;

/** 配图：用局面代码画胡桃木小棋盘（也认带棋盘大小的趣味 VCF 代码）、站内插画，或后台上传的图片（服务端文件名） */
export type HomePicture = { kind: 'board'; code: string } | { kind: 'art'; name: HomeArtName } | { kind: 'image'; file: string };

/** 站内能跳去的页面：后台下拉和前端跳转都只认这张表 */
export const HOME_TARGETS = {
  home: { name: '首页', path: '/', params: [] },
  battle: { name: '好友对战', path: '/battle', params: [] },
  create: { name: '建房（可预选规则）', path: '/battle?create=1', params: ['rule'] },
  master: { name: '挑战大师（直接和大师机器人开一局）', path: '/battle?master=1', params: [] },
  join: { name: '加入房间（输房间号）', path: '/battle?join=1', params: [] },
  endgame: { name: '残局主页', path: '/endgame', params: [] },
  vcf: { name: '残局 · VCF 练习', path: '/endgame?s=vcf_practice', params: [] },
  sanshou: { name: '残局 · 三手胜', path: '/endgame?s=sanshou', params: [] },
  plaza: { name: '题目广场', path: '/plaza', params: [] },
  customPuzzle: { name: '自己出题', path: '/p/new', params: [] },
  textPuzzle: { name: '自己出题 · 根据文字出题', path: '/p/new?kind=vcf&style=fun', params: [] },
  study: { name: '复盘推演（可带局面）', path: '/study', params: ['code'] },
  practice: { name: '练习 tab', path: '/practice', params: [] },
  learn: { name: '学习 tab', path: '/learn', params: [] },
  learnBasics: { name: '学习 · 基础知识', path: '/learn/basics', params: [] },
  learnBook: { name: '学习 · 棋谱学习', path: '/learn/book', params: [] },
  me: { name: '我的 tab', path: '/me', params: [] },
  records: { name: '我的 · 战绩', path: '/me/records', params: [] },
  games: { name: '我的 · 我的棋谱', path: '/me/games', params: [] },
  favorites: { name: '我的 · 收藏', path: '/me/favorites', params: [] },
  wrongBook: { name: '我的 · 错题本', path: '/me/puzzles', params: [] },
  myPuzzles: { name: '我的 · 我出的题', path: '/me/puzzles?tab=mine', params: [] },
  news: { name: '资讯列表', path: '/news', params: [] },
} as const satisfies Record<string, { name: string; path: string; params: readonly string[] }>;
export type HomeTarget = keyof typeof HOME_TARGETS;

/** 「点了去哪」：站内页面（带参数）、站内任意网址（某一课、某道题、某个房间）、某条资讯、站外链接（只许 https） */
export type HomeLink =
  | { kind: 'page'; target: HomeTarget; params?: Record<string, string> }
  | { kind: 'path'; path: string }
  | { kind: 'news'; id: string }
  | { kind: 'url'; url: string };

/** 角标：「新」在这台设备点开过一次后就不显示 */
export type HomeBadge = 'none' | 'new' | 'hot' | 'limited';
export const HOME_BADGE_NAMES: Record<HomeBadge, string> = { none: '不加', new: '新', hot: '热门', limited: '限时' };

/** 轮播底色：几种品牌渐变，颜色在前端 CSS 里定，后台只选名字 */
export const HOME_THEMES = { walnut: '胡桃', ink: '墨', green: '墨绿', wood: '木棕', indigo: '靛蓝' } as const;
export type HomeTheme = keyof typeof HOME_THEMES;

export interface CarouselItem {
  /** 随机生成，不变（「新」角标按它记点没点过） */
  id: string;
  enabled: boolean;
  /** 左上小标签，空就不显示 */
  tag: string;
  title: string;
  /** 一句话，可以分两行 */
  sub: string;
  /** 按钮文字；空就不画按钮，整张可点 */
  button: string;
  badge: HomeBadge;
  picture: HomePicture | null;
  theme: HomeTheme;
  link: HomeLink;
  audience: HomeAudience;
  /** 毫秒时间戳；null = 马上上架 / 一直放着 */
  startAt: number | null;
  endAt: number | null;
}

export const QUICK_ICONS = { robot: '机器人', enter: '进门', book: '书', grid: '棋盘', plaza: '广场', trophy: '奖杯', spark: '星光', chat: '对话' } as const;
export type QuickIcon = keyof typeof QUICK_ICONS;

export interface QuickEntry {
  id: string;
  enabled: boolean;
  name: string;
  icon: { kind: 'builtin'; name: QuickIcon } | { kind: 'image'; file: string };
  link: HomeLink;
  /** 右上角：不加、红点、「新」 */
  corner: 'none' | 'dot' | 'new';
  audience: HomeAudience;
}

export const NEWS_COLORS = { amber: '琥珀底', outline: '描边', ink: '墨底', red: '红底' } as const;
export type NewsColor = keyof typeof NEWS_COLORS;

export interface NewsCategory {
  key: string;
  name: string;
  color: NewsColor;
}

export interface HomeConfig {
  /** intervalSeconds：自动切换间隔，0 不自动切；items 按显示顺序 */
  carousel: { intervalSeconds: number; items: CarouselItem[] };
  /** 按显示顺序；首页一行 4 个，最多显示 QUICK_MAX 个 */
  quick: QuickEntry[];
  /** homeCount：首页显示几条资讯；categories 按显示顺序 */
  news: { homeCount: number; categories: NewsCategory[] };
}

/** 一条资讯（服务端 news 表一行） */
export interface NewsItem {
  id: string;
  enabled: boolean;
  /** NewsCategory.key */
  category: string;
  title: string;
  /** 「全部」列表里标题下面的一行 */
  summary: string;
  cover: HomePicture | null;
  /** 点了看正文，还是直接跳 link */
  open: 'body' | 'link';
  /** 正文：空行分段，**加粗**，单独一行「[棋盘 局面代码]」画小棋盘，「[图片 文件名]」放上传的图片 */
  body: string;
  /** 正文底部按钮 */
  button: { text: string; link: HomeLink } | null;
  link: HomeLink | null;
  badge: HomeBadge;
  audience: HomeAudience;
  /** 到这个时间才对玩家显示（毫秒时间戳） */
  publishAt: number;
  /** 后台拖动的顺序，小的在前 */
  sort: number;
  createdAt: number;
  updatedAt: number;
}

/** 列表里不带正文 */
export type NewsSummary = Omit<NewsItem, 'body'>;

export const HOME_LIMITS = {
  tag: 6,
  title: 10,
  sub: 28,
  button: 6,
  quickName: 4,
  newsTitle: 30,
  newsSummary: 40,
  newsBody: 5000,
  categoryName: 4,
  carouselItems: 10,
  quickItems: 16,
  categories: 8,
  maxInterval: 30,
  maxHomeCount: 10,
} as const;
/** 首页最多显示几个快捷入口（两行） */
export const QUICK_MAX = 8;

const ALL: HomeAudience = { full: true, simple: false };
const page = (target: HomeTarget, params?: Record<string, string>): HomeLink => (params ? { kind: 'page', target, params } : { kind: 'page', target });

export const DEFAULT_HOME_CONFIG: HomeConfig = {
  carousel: {
    intervalSeconds: 5,
    items: [
      { id: 'c-pair', enabled: true, tag: '新玩法', title: '双人成棋', sub: '两人一队，对战或一起闯关', button: '去试试', badge: 'new', picture: { kind: 'board', code: 'h8i9j8i7i8' }, theme: 'walnut', link: page('battle'), audience: ALL, startAt: null, endAt: null },
      { id: 'c-master', enabled: true, tag: '人机', title: '挑战大师', sub: '挑战顶级难度电脑', button: '去挑战', badge: 'new', picture: { kind: 'art', name: 'master' }, theme: 'ink', link: page('master'), audience: ALL, startAt: null, endAt: null },
      { id: 'c-custom', enabled: true, tag: '新功能', title: '自己出题', sub: '摆个局面，看谁能解\n根据文字出题', button: '去出题', badge: 'new', picture: { kind: 'board', code: '13x13;b:h10i10j10k10f10b9k9f9f8c7b6b5i5f5h4j4;w:b10l10b8k8b7d7j7e7f7i6f6b4i4k4f4l4' }, theme: 'green', link: page('textPuzzle'), audience: ALL, startAt: null, endAt: null },
      { id: 'c-dapu', enabled: true, tag: '新功能', title: '打谱学习', sub: '跟着名谱一手一手下', button: '去学', badge: 'new', picture: { kind: 'board', code: 'h8h9i9j10' }, theme: 'wood', link: page('study'), audience: ALL, startAt: null, endAt: null },
      { id: 'c-openings', enabled: true, tag: '新规则', title: '更多开局', sub: '比赛规则和平衡开局都能选', button: '去开房', badge: 'none', picture: null, theme: 'indigo', link: page('create'), audience: ALL, startAt: null, endAt: null },
    ],
  },
  quick: [
    { id: 'q-create', enabled: true, name: '创建房间', icon: { kind: 'builtin', name: 'robot' }, link: page('create'), corner: 'none', audience: ALL },
    { id: 'q-join', enabled: true, name: '加入房间', icon: { kind: 'builtin', name: 'enter' }, link: page('join'), corner: 'none', audience: ALL },
    { id: 'q-endgame', enabled: true, name: '残局挑战', icon: { kind: 'builtin', name: 'book' }, link: page('endgame'), corner: 'none', audience: ALL },
    { id: 'q-study', enabled: true, name: '复盘推演', icon: { kind: 'builtin', name: 'grid' }, link: page('study'), corner: 'none', audience: ALL },
  ],
  news: {
    homeCount: 3,
    categories: [
      { key: 'feature', name: '新功能', color: 'amber' },
      { key: 'update', name: '更新', color: 'outline' },
      { key: 'notice', name: '公告', color: 'ink' },
      { key: 'event', name: '活动', color: 'red' },
    ],
  },
};

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown, max: number, fallback = ''): string => (typeof x === 'string' ? x.trim().slice(0, max) : fallback);
const bool = (x: unknown, fallback: boolean): boolean => (typeof x === 'boolean' ? x : fallback);
const time = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.floor(x) : null);
const oneOf = <T extends string>(x: unknown, keys: readonly T[], fallback: T): T => (typeof x === 'string' && (keys as readonly string[]).includes(x) ? (x as T) : fallback);
const BADGES = Object.keys(HOME_BADGE_NAMES) as HomeBadge[];
const THEMES = Object.keys(HOME_THEMES) as HomeTheme[];
const ICONS = Object.keys(QUICK_ICONS) as QuickIcon[];
const COLORS = Object.keys(NEWS_COLORS) as NewsColor[];

/** 上传的图片文件名：内容哈希 + 扩展名 */
export const HOME_IMAGE_FILE = /^[0-9a-f]{16}\.(png|jpg|webp)$/;
/** 条目 id：后台生成，字母数字和横线 */
const ID = /^[\w-]{1,40}$/;

export function homeImageUrl(file: string): string {
  return `/api/home/image/${file}`;
}

export function fixAudience(x: unknown): HomeAudience {
  const a = isObj(x) ? x : {};
  return { full: bool(a.full, true), simple: bool(a.simple, false) };
}

export function fixPicture(x: unknown): HomePicture | null {
  if (!isObj(x)) return null;
  if (x.kind === 'board' && typeof x.code === 'string' && x.code.trim()) return { kind: 'board', code: x.code.trim().slice(0, 600) };
  if (x.kind === 'art' && typeof x.name === 'string' && x.name in HOME_ART) return { kind: 'art', name: x.name as HomeArtName };
  if (x.kind === 'image' && typeof x.file === 'string' && HOME_IMAGE_FILE.test(x.file)) return { kind: 'image', file: x.file };
  return null;
}

/** 站内网址：/ 开头，不收后台、调试台和接口的 */
const SITE_PATH = /^\/(?![/\\]|(?:manage|debug|api)(?![\w-]))[^\s\\]*$/;
/** 带的参数最长多少字 */
const PARAM_MAX: Record<string, number> = { code: 700 };

/** 认不出的跳转返回 null（条目跟着丢掉或不跳） */
export function fixLink(x: unknown): HomeLink | null {
  if (!isObj(x)) return null;
  if (x.kind === 'page' && typeof x.target === 'string' && x.target in HOME_TARGETS) {
    const target = x.target as HomeTarget;
    const allowed: readonly string[] = HOME_TARGETS[target].params;
    const params: Record<string, string> = {};
    if (isObj(x.params)) for (const k of allowed) if (typeof x.params[k] === 'string' && x.params[k]) params[k] = (x.params[k] as string).trim().slice(0, PARAM_MAX[k] ?? 40);
    return Object.keys(params).length ? { kind: 'page', target, params } : { kind: 'page', target };
  }
  if (x.kind === 'path' && typeof x.path === 'string' && x.path.length <= 800 && SITE_PATH.test(x.path)) return { kind: 'path', path: x.path };
  if (x.kind === 'news' && typeof x.id === 'string' && ID.test(x.id)) return { kind: 'news', id: x.id };
  if (x.kind === 'url' && typeof x.url === 'string' && /^https:\/\/[^\s]+$/.test(x.url)) return { kind: 'url', url: x.url.slice(0, 500) };
  return null;
}

function fixCarouselItem(x: unknown): CarouselItem | null {
  if (!isObj(x) || typeof x.id !== 'string' || !ID.test(x.id)) return null;
  const link = fixLink(x.link);
  const title = str(x.title, HOME_LIMITS.title);
  if (!link || !title) return null;
  return {
    id: x.id,
    enabled: bool(x.enabled, true),
    tag: str(x.tag, HOME_LIMITS.tag),
    title,
    sub: str(x.sub, HOME_LIMITS.sub),
    button: str(x.button, HOME_LIMITS.button),
    badge: oneOf(x.badge, BADGES, 'none'),
    picture: fixPicture(x.picture),
    theme: oneOf(x.theme, THEMES, 'walnut'),
    link,
    audience: fixAudience(x.audience),
    startAt: time(x.startAt),
    endAt: time(x.endAt),
  };
}

function fixQuickEntry(x: unknown): QuickEntry | null {
  if (!isObj(x) || typeof x.id !== 'string' || !ID.test(x.id)) return null;
  const link = fixLink(x.link);
  const name = str(x.name, HOME_LIMITS.quickName);
  if (!link || !name) return null;
  const ic = isObj(x.icon) ? x.icon : {};
  const icon: QuickEntry['icon'] =
    ic.kind === 'image' && typeof ic.file === 'string' && HOME_IMAGE_FILE.test(ic.file) ? { kind: 'image', file: ic.file } : { kind: 'builtin', name: oneOf(ic.name, ICONS, 'grid') };
  return { id: x.id, enabled: bool(x.enabled, true), name, icon, link, corner: oneOf(x.corner, ['none', 'dot', 'new'] as const, 'none'), audience: fixAudience(x.audience) };
}

function fixCategories(x: unknown): NewsCategory[] {
  if (!Array.isArray(x)) return DEFAULT_HOME_CONFIG.news.categories;
  const out: NewsCategory[] = [];
  for (const c of x) {
    if (!isObj(c) || typeof c.key !== 'string' || !ID.test(c.key) || out.some((y) => y.key === c.key)) continue;
    const name = str(c.name, HOME_LIMITS.categoryName);
    if (name) out.push({ key: c.key, name, color: oneOf(c.color, COLORS, 'outline') });
  }
  return out.slice(0, HOME_LIMITS.categories);
}

const clampInt = (x: unknown, min: number, max: number, fallback: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : fallback);

/** 补齐、截断、丢掉认不出的条目；没存过就用出厂的 */
export function normalizeHome(raw: unknown): HomeConfig {
  const d = DEFAULT_HOME_CONFIG;
  if (!isObj(raw)) return structuredClone(d);
  const c = isObj(raw.carousel) ? raw.carousel : {};
  const n = isObj(raw.news) ? raw.news : {};
  const uniq = <T extends { id: string }>(list: (T | null)[]): T[] => list.filter((x, i, all): x is T => !!x && all.findIndex((y) => y?.id === x.id) === i);
  return {
    carousel: {
      intervalSeconds: clampInt(c.intervalSeconds, 0, HOME_LIMITS.maxInterval, d.carousel.intervalSeconds),
      items: Array.isArray(c.items) ? uniq(c.items.map(fixCarouselItem)).slice(0, HOME_LIMITS.carouselItems) : structuredClone(d.carousel.items),
    },
    quick: Array.isArray(raw.quick) ? uniq(raw.quick.map(fixQuickEntry)).slice(0, HOME_LIMITS.quickItems) : structuredClone(d.quick),
    news: { homeCount: clampInt(n.homeCount, 0, HOME_LIMITS.maxHomeCount, d.news.homeCount), categories: fixCategories(n.categories) },
  };
}

/** 后台提交的一条资讯：校验并补齐（id、时间、顺序由服务端定） */
export function normalizeNewsInput(raw: unknown): Omit<NewsItem, 'id' | 'sort' | 'createdAt' | 'updatedAt'> | null {
  if (!isObj(raw)) return null;
  const title = str(raw.title, HOME_LIMITS.newsTitle);
  if (!title) return null;
  const link = fixLink(raw.link);
  const open = raw.open === 'link' && link ? 'link' : 'body';
  const b = isObj(raw.button) ? raw.button : null;
  const bLink = b ? fixLink(b.link) : null;
  const bText = b ? str(b.text, HOME_LIMITS.button) : '';
  return {
    enabled: bool(raw.enabled, true),
    category: typeof raw.category === 'string' && ID.test(raw.category) ? raw.category : 'feature',
    title,
    summary: str(raw.summary, HOME_LIMITS.newsSummary),
    cover: fixPicture(raw.cover),
    open,
    body: typeof raw.body === 'string' ? raw.body.slice(0, HOME_LIMITS.newsBody) : '',
    button: bLink && bText ? { text: bText, link: bLink } : null,
    link,
    badge: oneOf(raw.badge, BADGES, 'none'),
    audience: fixAudience(raw.audience),
    publishAt: time(raw.publishAt) ?? Date.now(),
  };
}

/** 现在这个时间、这个模式下该不该显示 */
export function homeVisible(x: { enabled: boolean; audience: HomeAudience; startAt?: number | null; endAt?: number | null }, mode: 'full' | 'simple', now = Date.now()): boolean {
  if (!x.enabled || !x.audience[mode]) return false;
  if (x.startAt && now < x.startAt) return false;
  if (x.endAt && now >= x.endAt) return false;
  return true;
}

/** 站内跳转的地址（站外链接和资讯另外处理） */
export function homePagePath(link: Extract<HomeLink, { kind: 'page' }>): string {
  const t = HOME_TARGETS[link.target];
  const q = new URLSearchParams(link.params ?? {}).toString();
  if (!q) return t.path;
  return t.path + (t.path.includes('?') ? '&' : '?') + q;
}

/** 正文拆成段落、小棋盘和图片；**加粗** 留给前端渲染 */
export type NewsBlock = { kind: 'p'; text: string } | { kind: 'board'; code: string } | { kind: 'image'; file: string };
export function parseNewsBody(body: string): NewsBlock[] {
  const out: NewsBlock[] = [];
  for (const part of body.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines: string[] = [];
    const flush = () => {
      if (lines.length) out.push({ kind: 'p', text: lines.join('\n') });
      lines.length = 0;
    };
    for (const line of part.split('\n')) {
      const t = line.trim();
      const board = /^\[棋盘\s+([^\]]+)\]$/.exec(t);
      const img = /^\[图片\s+([^\]]+)\]$/.exec(t);
      if (board) {
        flush();
        out.push({ kind: 'board', code: board[1]!.trim() });
      } else if (img && HOME_IMAGE_FILE.test(img[1]!.trim())) {
        flush();
        out.push({ kind: 'image', file: img[1]!.trim() });
      } else if (t) lines.push(t);
    }
    flush();
  }
  return out;
}
