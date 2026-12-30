import { otherStone, type Point, type PersonaStyle, type Position } from '@renju/core';
import { bookMoves, type Book } from './book.ts';
import { Kill } from './kill.ts';
import { BACK, DIM, FAR, MID, newSpots, readSpots, scoreSpots, type SideNet } from './net.ts';

/**
 * 分身选点，不用引擎：能成五就成五，对方要成五就挡，看得见的连续冲四会走；
 * 开局照真人开局库，之后照棋形模型猜「这个水平的真人会下哪」。强弱由水平一项管：选点、看几步、看漏多少都跟着变。
 */

export interface PersonaModel {
  black: SideNet;
  white: SideNet;
  book: Book;
}

export interface PersonaMove {
  move: Point;
  /** 这手有多显然，0–1 */
  ease: number;
}

const pt = (c: number): Point => ({ x: c % 15, y: Math.floor(c / 15) });
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 最多看几个冲四，和看得见的机会 */
const sight = (skill: number) => ({ depth: Math.round(clamp(3.5 + 1.5 * skill, 1, 7)), chance: clamp(0.8 + 0.09 * skill, 0.4, 0.98) });
/** 越小越只走最像的点 */
const heat = (skill: number) => clamp(0.75 - 0.15 * skill, 0.35, 1.2);

function draw(weights: readonly number[], random: () => number): number {
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length - 1; i++) if ((r -= weights[i]!) < 0) return i;
  return weights.length - 1;
}

/** 下一步；没有能下的点返回 null */
export function personaMove(pos: Position, model: PersonaModel, style: Pick<PersonaStyle, 'level' | 'tricky'>, random: () => number = Math.random): PersonaMove | null {
  const skill = (style.level - 5) / 2;
  const me = pos.toMove;
  const foe = otherStone(me);
  if (!pos.stones.length) return { move: { x: 7, y: 7 }, ease: 1 };

  const kill = new Kill(pos);
  const legal = (c: number) => kill.legal(c, me);
  const five = kill.fives(me)[0];
  if (five !== undefined) return { move: pt(five), ease: 1 };
  const block = kill.fives(foe).find(legal);
  if (block !== undefined) return { move: pt(block), ease: 1 };
  const { depth, chance } = sight(skill);
  if (random() < chance) {
    const seen = kill.find(me, depth, 1_000);
    if (seen !== null) return { move: pt(seen), ease: 0.4 };
  }

  const cells = pos.stones.map((s) => s.y * 15 + s.x);
  const known = bookMoves(model.book, cells).filter((m) => legal(m.cell));
  if (known.length) {
    // 骗招：下的人少、赢得多的点，喜欢骗招的人更常选
    const w = known.map((m) => m.n * Math.exp((m.won - 0.5) * 12 * style.tricky));
    const i = draw(w, random);
    return { move: pt(known[i]!.cell), ease: clamp(w[i]! / w.reduce((a, b) => a + b, 0) + 0.3, 0, 1) };
  }

  const grid = new Uint8Array(226);
  grid[225] = 3;
  for (const s of pos.stones) grid[s.y * 15 + s.x] = s.stone === me ? 1 : 2;
  const spots = readSpots(grid, cells, cells.length, newSpots());
  const scores = new Float32Array(225);
  // 无禁手没有不能下的点，两方都用不受禁手约束的白方那份
  scoreSpots(pos.rule === 'renju' && me === 'black' ? model.black : model.white, spots, skill, scores);
  const pool = Array.from({ length: spots.n }, (_, i) => ({ cell: spots.cells[i]!, s: scores[i]! / heat(skill) })).filter((c) => legal(c.cell));
  if (!pool.length) {
    for (let c = 0; c < 225; c++) if (legal(c)) return { move: pt(c), ease: 0.5 };
    return null;
  }
  pool.sort((a, b) => b.s - a.s);
  // 排得太后的点真人不会考虑
  const top = pool.slice(0, 12);
  const w = top.map((c) => Math.exp(c.s - top[0]!.s));
  const total = w.reduce((a, b) => a + b, 0);
  let choice = 0;
  for (let tries = 0; tries < 6; tries++) {
    choice = draw(w, random);
    // 下完对方有连续冲四：看得见就换一个
    const c = top[choice]!.cell;
    if (random() >= chance) break;
    kill.put(c, me);
    const danger = kill.find(foe, depth, 300);
    kill.take(c);
    if (danger === null) break;
    w[choice] = 0;
    if (w.every((x) => x === 0)) break;
  }
  return { move: pt(top[choice]!.cell), ease: clamp(Math.exp(top[choice]!.s - top[0]!.s) / total, 0, 1) };
}

// ---------- 模型文件 ----------

const PARTS = { flat: 1, slope: 1, vec: DIM } as const;
const FIXED = { far: BACK * FAR, mid: MID, bias: DIM, tilt: DIM, out: DIM } as const;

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
  const out: Partial<Record<keyof typeof PARTS | keyof typeof FIXED, Float32Array>> = {};
  for (const [k, n] of [...Object.entries(PARTS).map(([k, w]) => [k, w * rows] as const), ...Object.entries(FIXED)]) {
    const list = readNums(r[k]);
    if (list?.length !== n) return null;
    out[k as keyof typeof PARTS] = list;
  }
  return { index, ...(out as Omit<SideNet, 'index'>) };
}

/** 读模型文件（JSON）；格式不对返回 null */
export function readPersonaModel(raw: unknown): PersonaModel | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { black?: unknown; white?: unknown; book?: unknown };
  const black = readSide(r.black);
  const white = readSide(r.white);
  if (!black || !white || !r.book || typeof r.book !== 'object') return null;
  if (!Object.values(r.book).every((l) => Array.isArray(l) && l.length % 3 === 0 && l.every((x) => typeof x === 'number'))) return null;
  return { black, white, book: r.book as Book };
}
