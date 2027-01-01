import { otherStone, STANDARD_OPENING_LABELS, type Point, type PersonaStyle, type Position } from '@renju/core';
import { bookMoves, type Book } from './book.ts';
import { Kill } from './kill.ts';
import { BACK, FAR, MID, newSpots, readSpots, scoreSpots, valueOf, type SideNet, type ValueNet } from './net.ts';

/**
 * 分身选点，不用引擎：能成五就成五，对方要成五就挡；看得见的连续冲四、冲四活三的杀会走；
 * 开局照真人开局库，之后照棋形模型打分：一份学真人会下哪，一份学 Rapfi 标的好棋，强弱越高越照好棋那份；
 * 强的会把前几个点摆上去，用局面分那份看下完自己胜率多少；下之前看一眼对方会不会因此有杀。
 * 强弱由每级一组「看多深、看漏多少、挑得多随便」的数管（模型文件里 levels，用 Rapfi 量着真人各档校准过）；
 * 风格（进攻性、冲四习惯、爱下的开局）在模型给的分上加减。
 */

/** 一级强弱怎么下 */
export interface PersonaLevel {
  /** 抽样温度：越小越只走模型最看好的点 */
  heat: number;
  /** 只在模型前几个点里挑 */
  top: number;
  /** 自己的连续冲四最多冲几次、看得见的机会 */
  vcf: number;
  vcfSee: number;
  /** 自己冲四活三的杀最多走几手（0 不看）、看得见的机会 */
  threat: number;
  threatSee: number;
  /** 下之前看对方会不会因此有杀的机会；对方冲四活三的杀看几手（0 只看连续冲四） */
  guard: number;
  guardThreat: number;
  /** 照好棋那份的比重 0–1，0 全照真人 */
  mix: number;
  /** 摆上去看局面分的点数（0 不看），局面分（胜率的对数几率）乘多少加进去 */
  look: number;
  lookWeight: number;
}

/** 模型文件里没有 levels 时用的：强弱 1–9 */
export const DEFAULT_LEVELS: PersonaLevel[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((l) => ({
  heat: 1.2 - 0.1 * l,
  top: 12,
  vcf: Math.min(7, 1 + Math.round(l * 0.7)),
  vcfSee: 0.6 + 0.04 * l,
  threat: l < 3 ? 0 : Math.min(5, l - 2),
  threatSee: 0.4 + 0.06 * l,
  guard: 0.5 + 0.05 * l,
  guardThreat: l < 5 ? 0 : 3,
  mix: 0,
  look: 0,
  lookWeight: 0,
}));

export interface PersonaModel {
  black: SideNet;
  white: SideNet;
  book: Book;
  levels: PersonaLevel[];
  /** 学 Rapfi 好棋的那份；没有就全照真人 */
  good: { black: SideNet; white: SideNet } | null;
  /** 局面好坏那份：black 是轮到黑走的局面；没有就不看 */
  value: { black: ValueNet; white: ValueNet } | null;
}

export interface PersonaMove {
  move: Point;
  /** 怎么想到的：five 成五、block 挡成五、kill 看见杀、book 照开局库、think 自己挑的 */
  kind: 'five' | 'block' | 'kill' | 'book' | 'think';
  /** 有多难选，0–1：几个点差不多就高，只有一个像样的就低 */
  hard: number;
}

/** 下棋用到的设定；风格几项没给按 0、1、不挑开局 */
export type PersonaPlay = Pick<PersonaStyle, 'level' | 'tricky'> & Partial<Pick<PersonaStyle, 'attack' | 'four' | 'openings'>> & {
  /** 刚悔掉的点，不再下 */
  avoid?: readonly number[];
  /** 自己以前在这个局面下过这个点的心得：正数下着好，负数吃过亏 */
  lesson?: (cell: number) => number;
};

/** 冲四、活三的点加的分：进攻性 0 时的，和每一级再加的 */
const FORCING_BONUS = -0.3;
const ATTACK_BONUS = 0.3;
/** 冲四习惯 0–3 给白冲的四加的分 */
const IDLE_FOUR_BONUS = [-4, -1.5, -0.5, 0.4];
/** 心得在开局库里、在自己挑点时各乘多少 */
const LESSON_BOOK = 3;
const LESSON_PICK = 1;
/** 能下成爱下的开局的点加的分 */
const OPENING_BONUS = 2;

const pt = (c: number): Point => ({ x: c % 15, y: Math.floor(c / 15) });
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function draw(weights: readonly number[], random: () => number): number {
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length - 1; i++) if ((r -= weights[i]!) < 0) return i;
  return weights.length - 1;
}

/** 看难不难选时分差按多少算「差不多」 */
const HARD_HEAT = 0.5;
/** 一串权重有多平均，0–1：只有一个大是 0，全一样是 1 */
function spread(w: readonly number[]): number {
  if (w.length < 2) return 0;
  const sum = w.reduce((a, b) => a + b, 0);
  return -w.reduce((a, x) => a + (x > 0 ? (x / sum) * Math.log(x / sum) : 0), 0) / Math.log(w.length);
}

const SYMS = [(x: number, y: number) => [x, y], (x: number, y: number) => [-x, y], (x: number, y: number) => [x, -y], (x: number, y: number) => [-x, -y], (x: number, y: number) => [y, x], (x: number, y: number) => [-y, x], (x: number, y: number) => [y, -x], (x: number, y: number) => [-y, -x]];
/** 标准开局：「白 2 相对黑 1|黑 3 相对黑 1」→ 名字，8 个方向都记 */
const OPENINGS = new Map<string, string>();
/** 白 2 相对黑 1 → 能下成哪些开局 */
const OPENING_WHITE = new Map<string, Set<string>>();
for (const o of STANDARD_OPENING_LABELS) {
  const [, w, b] = o.pattern;
  if (!w || !b) continue;
  for (const f of SYMS) {
    const ww = f(w[0], w[1]).join(',');
    OPENINGS.set(`${ww}|${f(b[0], b[1]).join(',')}`, o.name);
    let s = OPENING_WHITE.get(ww);
    if (!s) OPENING_WHITE.set(ww, (s = new Set()));
    s.add(o.name);
  }
}

/** 第 2、3 手下在 c 能不能成爱下的开局 */
function likedOpening(cells: number[], c: number, liked: readonly string[]): boolean {
  if (!liked.length || cells.length < 1 || cells.length > 2) return false;
  const rel = (a: number) => `${(a % 15) - (cells[0]! % 15)},${Math.floor(a / 15) - Math.floor(cells[0]! / 15)}`;
  if (cells.length === 1) return liked.some((n) => OPENING_WHITE.get(rel(c))?.has(n));
  const name = OPENINGS.get(`${rel(cells[1]!)}|${rel(c)}`);
  return name !== undefined && liked.includes(name);
}

/** 下一步；没有能下的点返回 null */
export function personaMove(pos: Position, model: PersonaModel, style: PersonaPlay, random: () => number = Math.random): PersonaMove | null {
  const L = model.levels[clamp(Math.round(style.level), 1, model.levels.length) - 1]!;
  const skill = (style.level - 5) / 2;
  const me = pos.toMove;
  const foe = otherStone(me);
  if (!pos.stones.length) return { move: { x: 7, y: 7 }, kind: 'book', hard: 0 };

  const kill = new Kill(pos);
  const legal = (c: number) => kill.legal(c, me);
  const five = kill.fives(me)[0];
  if (five !== undefined) return { move: pt(five), kind: 'five', hard: 0 };
  const block = kill.fives(foe).find(legal);
  if (block !== undefined) return { move: pt(block), kind: 'block', hard: 0 };
  if (random() < L.vcfSee) {
    const seen = kill.find(me, L.vcf, 1_000, 15);
    if (seen !== null) return { move: pt(seen), kind: 'kill', hard: 0.3 };
  }
  if (L.threat && random() < L.threatSee) {
    const seen = kill.findThreat(me, L.threat, 2_000, 12);
    if (seen !== null) return { move: pt(seen), kind: 'kill', hard: 0.5 };
  }

  const cells = pos.stones.map((s) => s.y * 15 + s.x);
  const liked = style.openings ?? [];
  const usable = (c: number) => legal(c) && !style.avoid?.includes(c);
  const lesson = style.lesson ?? (() => 0);
  const known = bookMoves(model.book, cells).filter((m) => usable(m.cell));
  if (known.length) {
    // 骗招：下的人少、赢得多的点，喜欢骗招的人更常选；爱下的开局多选
    const w = known.map((m) => m.n * Math.exp((m.won - 0.5) * 12 * style.tricky + (likedOpening(cells, m.cell, liked) ? OPENING_BONUS : 0) + lesson(m.cell) * LESSON_BOOK));
    const i = draw(w, random);
    return { move: pt(known[i]!.cell), kind: 'book', hard: spread(w) };
  }

  const grid = new Uint8Array(226);
  grid[225] = 3;
  for (const s of pos.stones) grid[s.y * 15 + s.x] = s.stone === me ? 1 : 2;
  const spots = readSpots(grid, cells, cells.length, newSpots());
  const scores = new Float32Array(225);
  // 无禁手没有不能下的点，两方都用不受禁手约束的白方那份
  const pick = (m: { black: SideNet; white: SideNet }) => (pos.rule === 'renju' && me === 'black' ? m.black : m.white);
  scoreSpots(pick(model), spots, skill, scores);
  if (model.good && L.mix > 0) {
    const good = new Float32Array(225);
    scoreSpots(pick(model.good), spots, 0, good);
    for (let i = 0; i < spots.n; i++) scores[i] = (1 - L.mix) * scores[i]! + L.mix * good[i]!;
  }
  const pool = Array.from({ length: spots.n }, (_, i) => ({ cell: spots.cells[i]!, s: scores[i]! })).filter((c) => usable(c.cell));
  if (!pool.length) {
    for (let c = 0; c < 225; c++) if (legal(c)) return { move: pt(c), kind: 'think', hard: 0.5 };
    return null;
  }
  // 风格：只给模型前 20 个点加减，太后的点真人不会考虑
  pool.sort((a, b) => b.s - a.s);
  const near = pool.slice(0, 20);
  const attack = style.attack ?? 0;
  const idleBonus = IDLE_FOUR_BONUS[clamp(style.four ?? 1, 0, 3)]!;
  for (const c of near) {
    const f = kill.forcing(c.cell, me);
    if (f.four || f.three) c.s += FORCING_BONUS + attack * ATTACK_BONUS;
    if (f.four && kill.idleFour(c.cell, me)) c.s += idleBonus;
    c.s += lesson(c.cell) * LESSON_PICK;
    if (likedOpening(cells, c.cell, liked)) c.s += OPENING_BONUS;
  }
  near.sort((a, b) => b.s - a.s);
  if (model.value && L.look > 0 && L.lookWeight > 0) {
    // 摆上去看对方的胜率；只在看过的点里挑
    near.length = Math.min(near.length, L.look);
    const vnet = pos.rule === 'renju' && foe === 'black' ? model.value.black : model.value.white;
    const flip = new Uint8Array(226);
    flip[225] = 3;
    for (let c = 0; c < 225; c++) flip[c] = grid[c] === 1 ? 2 : grid[c] === 2 ? 1 : 0;
    const after = [...cells, 0];
    const s2 = newSpots();
    for (const c of near) {
      flip[c.cell] = 2;
      after[cells.length] = c.cell;
      const wr = clamp(1 - valueOf(vnet, readSpots(flip, after, after.length, s2), after.length), 0.01, 0.99);
      flip[c.cell] = 0;
      c.s += L.lookWeight * Math.log(wr / (1 - wr));
    }
    near.sort((a, b) => b.s - a.s);
  }
  const top = near.slice(0, L.top);
  const w = top.map((c) => Math.exp((c.s - top[0]!.s) / L.heat));
  // 难不难选看分差，不看这一级挑得多随便
  const hard = spread(top.map((c) => Math.exp((c.s - top[0]!.s) / HARD_HEAT)));
  let choice = 0;
  for (let tries = 0; tries < 6; tries++) {
    choice = draw(w, random);
    // 下完对方有杀：看得见就换一个
    const c = top[choice]!.cell;
    if (random() >= L.guard) break;
    kill.put(c, me);
    const danger = kill.find(foe, 7, 300, 3) ?? (L.guardThreat ? kill.findThreat(foe, L.guardThreat, 800, 4) : null);
    kill.take(c);
    if (danger === null) break;
    w[choice] = 0;
    if (w.every((x) => x === 0)) break;
  }
  return { move: pt(top[choice]!.cell), kind: 'think', hard };
}

/** 轮到走的一方胜率 0–1；模型没有局面分那份返回 null */
export function personaWinrate(pos: Position, model: PersonaModel): number | null {
  if (!model.value) return null;
  const grid = new Uint8Array(226);
  grid[225] = 3;
  for (const s of pos.stones) grid[s.y * 15 + s.x] = s.stone === pos.toMove ? 1 : 2;
  const cells = pos.stones.map((s) => s.y * 15 + s.x);
  const net = pos.rule === 'renju' && pos.toMove === 'black' ? model.value.black : model.value.white;
  return valueOf(net, readSpots(grid, cells, cells.length, newSpots()), cells.length);
}

/** 轮到走的一方是不是已经输定：now 下一手就被连五，soon 挡不住四三之类的连续冲四。最多算 ms 毫秒，对方没有杀时不到 1 毫秒 */
export const personaLost = (pos: Position, ms = 100): 'now' | 'soon' | null => (pos.stones.length < 7 ? null : new Kill(pos).lost(pos.toMove, ms));

// ---------- 模型文件 ----------

/** 一串数：Int16 的 base64，每格 1/500 */
const readNums = (v: unknown): Float32Array | null => {
  if (typeof v !== 'string') return null;
  const bytes = Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
  return bytes.length % 2 ? null : Float32Array.from(new Int16Array(bytes.buffer), (x) => x / 500);
};

function readSide(raw: unknown): SideNet | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const codes = r.index;
  if (!Array.isArray(codes) || codes.length > 60_000 || !codes.every((c) => Number.isInteger(c) && c >= 0 && c < 65536)) return null;
  const rows = codes.length + 1;
  const index = new Uint16Array(65536);
  codes.forEach((c: number, i) => (index[c] = i + 1));
  // 棋形向量多长看 out 的长度
  const dim = readNums(r.out)?.length ?? 0;
  if (dim < 1 || dim > 64) return null;
  const sizes = { flat: rows, slope: rows, vec: rows * dim, far: BACK * FAR, mid: MID, bias: dim, tilt: dim, out: dim };
  const out: Partial<Omit<SideNet, 'index'>> = {};
  for (const [k, n] of Object.entries(sizes) as [keyof typeof sizes, number][]) {
    const list = readNums(r[k]);
    if (list?.length !== n) return null;
    out[k] = list;
  }
  return { index, ...(out as Omit<SideNet, 'index'>) };
}

function readValue(raw: unknown): ValueNet | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const codes = r.index;
  if (!Array.isArray(codes) || codes.length > 60_000 || !codes.every((c) => Number.isInteger(c) && c >= 0 && c < 65536)) return null;
  const rows = codes.length + 1;
  const index = new Uint16Array(65536);
  codes.forEach((c: number, i) => (index[c] = i + 1));
  const dim = readNums(r.out)?.length ?? 0;
  if (dim < 1 || dim > 64) return null;
  const flat = readNums(r.flat), vec = readNums(r.vec), bias = readNums(r.bias), out = readNums(r.out), ply = readNums(r.ply);
  if (flat?.length !== rows || vec?.length !== rows * dim || bias?.length !== dim || !out || !ply?.length) return null;
  return { index, flat, vec, bias, out, ply };
}

const LEVEL_KEYS = ['heat', 'top', 'vcf', 'vcfSee', 'threat', 'threatSee', 'guard', 'guardThreat', 'mix', 'look', 'lookWeight'] as const;

/** 9 级强弱；格式不对返回 null */
function readLevels(raw: unknown): PersonaLevel[] | null {
  if (!Array.isArray(raw) || raw.length !== DEFAULT_LEVELS.length) return null;
  const ok = raw.every((l) => l && typeof l === 'object' && LEVEL_KEYS.every((k) => typeof l[k] === 'number' && Number.isFinite(l[k]) && l[k] >= 0 && l[k] <= 20) && l.heat > 0 && l.top >= 1 && l.mix <= 1);
  return ok ? raw.map((l) => Object.fromEntries(LEVEL_KEYS.map((k) => [k, l[k]])) as unknown as PersonaLevel) : null;
}

/** 读模型文件（JSON）；格式不对返回 null。没有 levels 用 DEFAULT_LEVELS，没有 good 就全照真人，没有 value 就不看局面分 */
export function readPersonaModel(raw: unknown): PersonaModel | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { black?: unknown; white?: unknown; book?: unknown; levels?: unknown; good?: { black?: unknown; white?: unknown }; value?: { black?: unknown; white?: unknown } };
  const black = readSide(r.black);
  const white = readSide(r.white);
  if (!black || !white || !r.book || typeof r.book !== 'object') return null;
  if (!Object.values(r.book).every((l) => Array.isArray(l) && l.length % 3 === 0 && l.every((x) => typeof x === 'number'))) return null;
  const levels = r.levels === undefined ? DEFAULT_LEVELS : readLevels(r.levels);
  if (!levels) return null;
  let good: PersonaModel['good'] = null;
  if (r.good !== undefined) {
    const gb = readSide(r.good?.black);
    const gw = readSide(r.good?.white);
    if (!gb || !gw) return null;
    good = { black: gb, white: gw };
  }
  let value: PersonaModel['value'] = null;
  if (r.value !== undefined) {
    const vb = readValue(r.value?.black);
    const vw = readValue(r.value?.white);
    if (!vb || !vw) return null;
    value = { black: vb, white: vw };
  }
  return { black, white, book: r.book as Book, levels, good, value };
}
