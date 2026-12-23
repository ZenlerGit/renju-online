import { Board, BOARD_SIZE, DIRECTIONS, inBoard, otherStone, type Point, type Stone } from './board.ts';
import { blackForbidden } from './rules/forbidden.ts';
import { FORBIDDEN_NAMES, type ForbiddenKind } from './rules/types.ts';

/**
 * 基础教学：棋形判断（活二、活三、冲四、活四）、出题和课程内容。
 * 五连一律按「恰好五子」算；这里只看棋形，不管黑棋禁手（禁手课单独用 blackForbidden）。
 */

type Dir = readonly [number, number];

/** 假设 (x,y) 上是 s，沿 d 经过它的连续同色范围，返回相对 (x,y) 的偏移 [lo, hi] */
function extent(b: Board, x: number, y: number, d: Dir, s: Stone): [number, number] {
  let lo = 0;
  let hi = 0;
  while (b.at(x + d[0] * (lo - 1), y + d[1] * (lo - 1)) === s) lo--;
  while (b.at(x + d[0] * (hi + 1), y + d[1] * (hi + 1)) === s) hi++;
  return [lo, hi];
}

/** p 已是 s：沿 d 下一子就恰好成五（并且包含 p）的空点 */
function completions(b: Board, p: Point, s: Stone, d: Dir): Point[] {
  const out: Point[] = [];
  for (let k = -4; k <= 4; k++) {
    if (k === 0) continue;
    const q = { x: p.x + d[0] * k, y: p.y + d[1] * k };
    if (!b.isEmpty(q.x, q.y)) continue;
    b.place(q.x, q.y, s);
    const [lo, hi] = extent(b, q.x, q.y, d, s);
    if (hi - lo + 1 === 5 && -k >= lo && -k <= hi) out.push(q);
    b.remove(q.x, q.y);
  }
  return out;
}

export type FourKind = 'four' | 'open-four';

/** 在 p 落 s 后，p 是否形成冲四（只有一个成五点）或活四（一条线上有两个成五点） */
export function fourKindAt(board: Board, p: Point, s: Stone): FourKind | null {
  if (!board.isEmpty(p.x, p.y)) return null;
  const b = board.clone();
  b.place(p.x, p.y, s);
  let best = 0;
  for (const d of DIRECTIONS) best = Math.max(best, completions(b, p, s, d).length);
  return best >= 2 ? 'open-four' : best === 1 ? 'four' : null;
}

interface ThreeGroup {
  /** 组成这个三的三颗子，排好序的坐标串 */
  key: string;
  stones: Point[];
}

const keyOf = (ps: readonly Point[]): string =>
  ps
    .map((p) => p.y * BOARD_SIZE + p.x)
    .sort((a, b) => a - b)
    .join(',');

/** 在 p 落 s 后，经过 p 的活三：再下一子能成「四连、两头都能成五」的活四 */
function liveThreesThrough(board: Board, p: Point, s: Stone): ThreeGroup[] {
  const b = board.clone();
  b.place(p.x, p.y, s);
  const cells: Point[] = [];
  for (const d of DIRECTIONS) for (let k = -4; k <= 4; k++) cells.push({ x: p.x + d[0] * k, y: p.y + d[1] * k });
  return liveThreesOn(b, s, (stones) => stones.some((t) => t.x === p.x && t.y === p.y), cells);
}

/** 棋盘上现有的活三（过滤：三颗子满足 keep） */
function liveThreesOn(b: Board, s: Stone, keep: (stones: Point[]) => boolean, cells?: Point[]): ThreeGroup[] {
  const found = new Map<string, ThreeGroup>();
  for (const { x, y } of cells ?? emptyPoints(b)) {
    {
      if (!b.isEmpty(x, y)) continue;
      for (const d of DIRECTIONS) {
        b.place(x, y, s);
        const [lo, hi] = extent(b, x, y, d, s);
        if (hi - lo + 1 === 4) {
          const ends = [lo - 1, hi + 1].map((t) => ({ x: x + d[0] * t, y: y + d[1] * t }));
          if (ends.every((e) => b.isEmpty(e.x, e.y) && completions(b, { x, y }, s, d).some((c) => c.x === e.x && c.y === e.y))) {
            const stones: Point[] = [];
            for (let t = lo; t <= hi; t++) if (t !== 0) stones.push({ x: x + d[0] * t, y: y + d[1] * t });
            if (keep(stones)) found.set(keyOf(stones), { key: keyOf(stones), stones });
          }
        }
        b.remove(x, y);
      }
    }
  }
  return [...found.values()];
}

/** 棋盘上 s 现有的活三（三颗子的组合） */
export function liveThrees(board: Board, s: Stone): Point[][] {
  return liveThreesOn(board.clone(), s, () => true).map((g) => g.stones);
}

/** 棋盘上 s 现有的活二：再下一子就成活三，而且这两颗子不在已有的活三里 */
export function liveTwos(board: Board, s: Stone): Point[][] {
  const threes = liveThrees(board, s).map((g) => new Set(g.map((p) => p.y * BOARD_SIZE + p.x)));
  const found = new Map<string, Point[]>();
  for (let y = 0; y < board.size; y++) {
    for (let x = 0; x < board.size; x++) {
      if (!board.isEmpty(x, y) || !nearStone(board, x, y, s)) continue;
      for (const g of liveThreesThrough(board, { x, y }, s)) {
        const pair = g.stones.filter((p) => !(p.x === x && p.y === y));
        const ids = pair.map((p) => p.y * BOARD_SIZE + p.x);
        if (threes.some((t) => ids.every((i) => t.has(i)))) continue;
        found.set(keyOf(pair), pair);
      }
    }
  }
  return [...found.values()];
}

/** 四格以内有 s 的子（太远的点不可能成这条线上的形） */
function nearStone(b: Board, x: number, y: number, s: Stone): boolean {
  for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (b.at(x + i, y + j) === s) return true;
  return false;
}

function emptyPoints(board: Board): Point[] {
  const out: Point[] = [];
  for (let y = 0; y < board.size; y++) for (let x = 0; x < board.size; x++) if (board.isEmpty(x, y)) out.push({ x, y });
  return out;
}

/** 落子后形成活三（并且不同时成四）的空点 */
export function liveThreePoints(board: Board, s: Stone): Point[] {
  return emptyPoints(board).filter((p) => nearStone(board, p.x, p.y, s) && fourKindAt(board, p, s) === null && liveThreesThrough(board, p, s).length > 0);
}

/** 落子后形成冲四的空点 */
export function fourPoints(board: Board, s: Stone): Point[] {
  return emptyPoints(board).filter((p) => fourKindAt(board, p, s) === 'four');
}

/** 落子后形成活四的空点 */
export function openFourPoints(board: Board, s: Stone): Point[] {
  return emptyPoints(board).filter((p) => fourKindAt(board, p, s) === 'open-four');
}

/** 黑棋的禁手点 */
export function forbiddenPoints(board: Board): (Point & { kind: ForbiddenKind })[] {
  const out: (Point & { kind: ForbiddenKind })[] = [];
  for (const p of emptyPoints(board)) {
    const kind = blackForbidden(board, p.x, p.y);
    if (kind) out.push({ ...p, kind });
  }
  return out;
}

export { FORBIDDEN_NAMES };

// ───────── 出题 ─────────

export interface TeachStone extends Point {
  stone: Stone;
}

export type TeachKind = 'live3' | 'four' | 'open4' | 'forbid' | 'count';

export interface TeachCount {
  blackTwo: number;
  whiteTwo: number;
  blackThree: number;
  whiteThree: number;
}

export interface TeachPuzzle {
  id: string;
  kind: TeachKind;
  stones: TeachStone[];
  /** 找点题的答案；数材料题为空 */
  answer: Point[];
  /** 禁手题：每个答案点的禁手类型 */
  forbidKinds?: ForbiddenKind[];
  /** 数材料题的答案 */
  counts?: TeachCount;
}

export type Rng = () => number;

export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(r: Rng, arr: readonly T[]): T => arr[Math.floor(r() * arr.length)]!;
const int = (r: Rng, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

function toStones(b: Board): TeachStone[] {
  const out: TeachStone[] = [];
  for (let y = 0; y < b.size; y++) for (let x = 0; x < b.size; x++) {
    const s = b.at(x, y);
    if (s) out.push({ x, y, stone: s });
  }
  return out;
}

function put(b: Board, x: number, y: number, s: Stone): boolean {
  if (!b.isEmpty(x, y)) return false;
  b.place(x, y, s);
  return true;
}

/** 随机撒几颗白子做干扰，只落在 (cx,cy) 附近 */
function scatter(b: Board, r: Rng, s: Stone, n: number, cx: number, cy: number, span: number): void {
  for (let i = 0; i < n; i++) put(b, cx + int(r, -span, span), cy + int(r, -span, span), s);
}

const OFFSETS_NEAR = [-3, -2, -1, 1, 2, 3];

/** 一条线上在 (cx,cy) 为中心的点 */
const on = (cx: number, cy: number, d: Dir, t: number): Point => ({ x: cx + d[0] * t, y: cy + d[1] * t });

function genPoints(r: Rng, kind: 'live3' | 'four' | 'open4'): { board: Board; answer: Point[] } | null {
  const b = new Board();
  const d = pick(r, DIRECTIONS);
  const cx = int(r, 4, 10);
  const cy = int(r, 4, 10);
  let offsets: number[];
  if (kind === 'live3') offsets = pick(r, [[0, 1], [0, 2], [-1, 1], [0, 1], [0, 2]]);
  else if (kind === 'open4') offsets = pick(r, [[-1, 0, 1], [0, 1, 2], [-1, 0, 2], [-2, 0, 1]]);
  else offsets = pick(r, [[-1, 0, 1], [0, 1, 2], [-1, 0, 2]]);
  for (const t of offsets) if (!put(b, ...(Object.values(on(cx, cy, d, t)) as [number, number]), 'black')) return null;
  if (kind === 'four') {
    // 眠三：一端紧贴白子
    const lo = Math.min(...offsets);
    const hi = Math.max(...offsets);
    const w = on(cx, cy, d, r() < 0.5 ? lo - 1 : hi + 1);
    put(b, w.x, w.y, 'white');
  }
  scatter(b, r, 'white', int(r, 1, 3), cx, cy, 4);
  if (r() < 0.5) scatter(b, r, 'black', 1, cx, cy, 4);
  const answer = kind === 'live3' ? liveThreePoints(b, 'black') : kind === 'four' ? fourPoints(b, 'black') : openFourPoints(b, 'black');
  if (answer.length < 1 || answer.length > 8) return null;
  return { board: b, answer };
}

function genForbid(r: Rng): { board: Board; answer: (Point & { kind: ForbiddenKind })[] } | null {
  const b = new Board();
  const cx = int(r, 4, 10);
  const cy = int(r, 4, 10);
  const type = pick(r, ['three', 'three', 'four', 'over'] as const);
  const d1 = pick(r, DIRECTIONS);
  const d2 = pick(r, DIRECTIONS.filter((d) => d !== d1));
  const choose = (n: number, pool: readonly number[]): number[] => {
    const a = [...pool];
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(a.splice(Math.floor(r() * a.length), 1)[0]!);
    return out;
  };
  const line = (d: Dir, ts: number[]): boolean => ts.every((t) => put(b, on(cx, cy, d, t).x, on(cx, cy, d, t).y, 'black'));
  let ok: boolean;
  if (type === 'three') ok = line(d1, choose(2, OFFSETS_NEAR)) && line(d2, choose(2, OFFSETS_NEAR));
  else if (type === 'four') ok = line(d1, choose(3, [-4, -3, -2, -1, 1, 2, 3, 4])) && line(d2, choose(3, [-4, -3, -2, -1, 1, 2, 3, 4]));
  else ok = line(d1, pick(r, [[-2, -1, 1, 2], [-3, -2, -1, 1, 2], [-1, 1, 2, 3, 4], [-4, -3, -2, -1, 1]]));
  if (!ok) return null;
  scatter(b, r, 'white', int(r, 1, 4), cx, cy, 4);
  const answer = forbiddenPoints(b);
  if (answer.length < 1 || answer.length > 5) return null;
  return { board: b, answer };
}

/** 数材料用的一行小棋形：X 是这一行的主人，O 是对方，`|` 贴棋盘边，`_` 空 */
const COUNT_TEMPLATES: readonly string[] = [
  '__XX__',
  '_X_X__',
  'OXX___',
  '|XX___',
  '__XXX__',
  '_XX_X__',
  'OXXX___',
  '|XXX___',
  '|_XXX__',
  '|_XXXO',
  'O_XXX_O',
  '__X___',
];

function placeTemplate(b: Board, t: string, y: number, s: Stone, r: Rng): void {
  const edge = t.startsWith('|');
  const body = edge ? t.slice(1) : t;
  const x0 = edge ? 0 : int(r, 1, BOARD_SIZE - body.length - 1);
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === 'X') put(b, x0 + i, y, s);
    else if (c === 'O') put(b, x0 + i, y, otherStone(s));
  }
}

function transform(b: Board, r: Rng): Board {
  const out = new Board();
  const flip = r() < 0.5;
  const rot = int(r, 0, 3);
  for (const s of toStones(b)) {
    let { x, y } = s;
    if (flip) x = BOARD_SIZE - 1 - x;
    for (let i = 0; i < rot; i++) [x, y] = [BOARD_SIZE - 1 - y, x];
    out.place(x, y, s.stone);
  }
  return out;
}

export function countShapes(b: Board): TeachCount {
  return {
    blackTwo: liveTwos(b, 'black').length,
    whiteTwo: liveTwos(b, 'white').length,
    blackThree: liveThrees(b, 'black').length,
    whiteThree: liveThrees(b, 'white').length,
  };
}

function genCount(r: Rng): { board: Board; counts: TeachCount } | null {
  const b = new Board();
  const rows = [1, 4, 7, 10, 13].sort(() => r() - 0.5).slice(0, int(r, 3, 5));
  const expect: TeachCount = { blackTwo: 0, whiteTwo: 0, blackThree: 0, whiteThree: 0 };
  for (const y of rows) {
    const s: Stone = r() < 0.5 ? 'black' : 'white';
    const tpl = pick(r, COUNT_TEMPLATES);
    const one = new Board();
    placeTemplate(one, tpl, y, s, r);
    const c = countShapes(one);
    expect.blackTwo += c.blackTwo;
    expect.whiteTwo += c.whiteTwo;
    expect.blackThree += c.blackThree;
    expect.whiteThree += c.whiteThree;
    for (const st of toStones(one)) put(b, st.x, st.y, st.stone);
  }
  // 各行之间不能互相凑出新棋形
  const counts = countShapes(b);
  if (JSON.stringify(counts) !== JSON.stringify(expect)) return null;
  const total = counts.blackTwo + counts.whiteTwo + counts.blackThree + counts.whiteThree;
  if (total < 2) return null;
  return { board: transform(b, r), counts };
}

/** 按题型和种子出一道题；同一个种子出同一道题 */
export function makeTeachPuzzle(kind: TeachKind, seed: number): TeachPuzzle {
  const r = makeRng(seed * 7919 + kind.length * 131);
  for (let i = 0; i < 400; i++) {
    const id = `${kind}-${seed}`;
    if (kind === 'forbid') {
      const g = genForbid(r);
      if (g) return { id, kind, stones: toStones(g.board), answer: g.answer.map(({ x, y }) => ({ x, y })), forbidKinds: g.answer.map((a) => a.kind) };
    } else if (kind === 'count') {
      const g = genCount(r);
      if (g) return { id, kind, stones: toStones(g.board), answer: [], counts: g.counts };
    } else {
      const g = genPoints(r, kind);
      if (g) return { id, kind, stones: toStones(g.board), answer: g.answer };
    }
  }
  throw new Error(`teach puzzle not generated: ${kind} ${seed}`);
}

/** 找点题判分：选的点和答案完全一致 */
export function samePoints(a: readonly Point[], b: readonly Point[]): boolean {
  const ka = new Set(a.map((p) => `${p.x},${p.y}`));
  return ka.size === b.length && b.every((p) => ka.has(`${p.x},${p.y}`));
}

// ───────── 课程 ─────────

export interface TeachLesson {
  id: string;
  title: string;
  /** 一句话讲明白 */
  line: string;
  stones: TeachStone[];
  /** 要点出来的点（成活三、成四、禁手落点…） */
  dots: Point[];
  /** 画在棋盘上的红叉（禁手点） */
  crosses?: Point[];
}

/** 用文字画棋形：X 黑、O 白、* 要点出来的点、. 空；整张图居中放在棋盘上 */
function fromRows(rows: string[], mark: 'dot' | 'cross' = 'dot'): Pick<TeachLesson, 'stones' | 'dots' | 'crosses'> {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const ox = Math.floor((BOARD_SIZE - w) / 2);
  const oy = Math.floor((BOARD_SIZE - h) / 2);
  const stones: TeachStone[] = [];
  const marks: Point[] = [];
  rows.forEach((row, j) => {
    [...row].forEach((c, i) => {
      const p = { x: ox + i, y: oy + j };
      if (!inBoard(p.x, p.y)) return;
      if (c === 'X') stones.push({ ...p, stone: 'black' });
      else if (c === 'O') stones.push({ ...p, stone: 'white' });
      else if (c === '*') marks.push(p);
    });
  });
  return mark === 'cross' ? { stones, dots: [], crosses: marks } : { stones, dots: marks };
}

export const TEACH_LESSONS: readonly TeachLesson[] = [
  { id: 'live2', title: '活二', line: '再下一子就成活三', ...fromRows(['..*XX*..']) },
  { id: 'dead2', title: '眠二', line: '一头被堵，成不了活三', ...fromRows(['OXX....']) },
  { id: 'live3', title: '活三', line: '再下一子成活四，对方必须防', ...fromRows(['..*XXX*..']) },
  { id: 'live3b', title: '跳三', line: '中间空一格也是活三', ...fromRows(['.XX*X.']) },
  { id: 'dead3', title: '眠三', line: '一头被堵，最多冲四', ...fromRows(['OXXX*.']) },
  { id: 'four', title: '冲四', line: '再下一子成五，对方必须堵', ...fromRows(['OXXXX*']) },
  { id: 'open4', title: '活四', line: '两头都能成五，必胜', ...fromRows(['*XXXX*']) },
  { id: 'f33', title: '三三禁手', line: '黑棋一手成两个活三，禁止', ...fromRows(['..X..', '..X..', 'XX*..', '.....'], 'cross') },
  { id: 'f44', title: '四四禁手', line: '黑棋一手成两个四，禁止', ...fromRows(['...X', '...X', '...X', 'XXX*'], 'cross') },
  { id: 'f6', title: '长连禁手', line: '黑棋连成六子以上，禁止', ...fromRows(['XX*XXX'], 'cross') },
];
