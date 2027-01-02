// 特效配方：纯数据，解析时校验并夹紧数值，不接受任何代码
export type Range = [number, number];
export type Rgb = [number, number, number];

export interface Emitter {
  delay: number;
  count: number;
  rate: number;
  span: number;
  origin: 'at' | 'top' | 'bottom';
  jitter: Range;
  angle: Range;
  speed: Range;
  rise: boolean;
  gravity: number;
  drag: number;
  wind: number;
  sway: Range;
  life: Range;
  size: Range;
  sizeCurve: number[];
  alpha: number[];
  colors: Rgb[][];
  spin: Range;
  onDeath: number;
}

export interface Recipe {
  id: string;
  name: string;
  blend: 'add' | 'alpha';
  texture: string;
  emitters: Emitter[];
}

export const BUILTIN_TEXTURES = ['dot', 'petal', 'star', 'ring', 'strip'];
const MAX_EMITTERS = 8;
const MAX_COUNT = 400;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function num(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
  return Math.min(max, Math.max(min, n));
}

function range(v: unknown, def: Range, min: number, max: number): Range {
  if (typeof v === 'number') return [num(v, def[0], min, max), num(v, def[0], min, max)];
  if (!Array.isArray(v) || v.length !== 2) return def;
  const a = num(v[0], def[0], min, max);
  const b = num(v[1], def[1], min, max);
  return a <= b ? [a, b] : [b, a];
}

function curve(v: unknown, def: number[], min: number, max: number): number[] {
  if (typeof v === 'number') return [num(v, 1, min, max)];
  if (!Array.isArray(v) || v.length === 0 || v.length > 8) return def;
  return v.map((x) => num(x, 1, min, max));
}

export function parseColor(s: unknown): Rgb {
  const m = typeof s === 'string' ? /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s) : null;
  if (!m) return [1, 1, 1];
  let h = m[1]!;
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// 颜色可写一条渐变 ["#fff","#f00"]，也可写多条渐变（每个粒子或每次爆开随机选一条）
function colors(v: unknown): Rgb[][] {
  if (!Array.isArray(v) || v.length === 0) return [[[1, 1, 1]]];
  const list = typeof v[0] === 'string' ? [v] : v;
  return list.slice(0, 8).map((g) => (Array.isArray(g) && g.length > 0 ? g.slice(0, 6).map(parseColor) : [[1, 1, 1] as Rgb]));
}

// 贴图：内置名，或 data:image / 相对路径 / https 图片地址
function texture(v: unknown): string {
  if (typeof v !== 'string') return 'dot';
  if (BUILTIN_TEXTURES.includes(v)) return v;
  if (/^(data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+|https:\/\/[^\s]+|\/[^\s/][^\s]*)$/.test(v) && v.length < 200000) return v;
  return 'dot';
}

function parseEmitter(raw: unknown, index: number, total: number): Emitter {
  if (!isObj(raw)) throw new Error(`emitters[${index}] 不是对象`);
  const origin = raw.origin === 'top' || raw.origin === 'bottom' ? raw.origin : 'at';
  const onDeath = typeof raw.onDeath === 'number' ? Math.floor(raw.onDeath) : -1;
  if (onDeath !== -1 && (onDeath <= index || onDeath >= total)) throw new Error(`emitters[${index}].onDeath 只能指向后面的发射器`);
  return {
    delay: num(raw.delay, 0, 0, 30),
    count: Math.floor(num(raw.count, 0, 0, MAX_COUNT)),
    rate: num(raw.rate, 0, 0, 200),
    span: num(raw.span, 0, 0, 30),
    origin,
    jitter: range(raw.jitter, [0, 0], 0, 2000),
    angle: range(raw.angle, [0, 360], -720, 720),
    speed: range(raw.speed, [0, 0], 0, 3000),
    rise: raw.rise === true,
    gravity: num(raw.gravity, 0, -3000, 3000),
    drag: num(raw.drag, 0, 0, 20),
    wind: num(raw.wind, 0, -1000, 1000),
    sway: range(raw.sway, [0, 1], 0, 1000),
    life: range(raw.life, [1, 1], 0.05, 30),
    size: range(raw.size, [8, 8], 0.5, 300),
    sizeCurve: curve(raw.sizeCurve, [1], 0, 10),
    alpha: curve(raw.alpha, [1, 0], 0, 1),
    colors: colors(raw.colors),
    spin: range(raw.spin, [0, 0], -3600, 3600),
    onDeath,
  };
}

const parsed = new WeakSet<object>();

/** 已经解析过的配方原样返回，否则解析 */
export function toRecipe(raw: unknown): Recipe {
  return isObj(raw) && parsed.has(raw) ? (raw as unknown as Recipe) : parseRecipe(raw);
}

export function parseRecipe(raw: unknown): Recipe {
  if (!isObj(raw)) throw new Error('配方不是对象');
  if (!Array.isArray(raw.emitters) || raw.emitters.length === 0 || raw.emitters.length > MAX_EMITTERS) throw new Error('emitters 要 1～8 项');
  const total = raw.emitters.length;
  const recipe: Recipe = {
    id: typeof raw.id === 'string' ? raw.id.slice(0, 40) : '',
    name: typeof raw.name === 'string' ? raw.name.slice(0, 40) : '',
    blend: raw.blend === 'alpha' ? 'alpha' : 'add',
    texture: texture(raw.texture),
    emitters: raw.emitters.map((e, i) => parseEmitter(e, i, total)),
  };
  parsed.add(recipe);
  return recipe;
}
