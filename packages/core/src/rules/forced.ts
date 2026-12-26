import { DIRECTIONS, otherStone, type Board, type Point, type Stone } from '../board.ts';

/**
 * 反向五子棋的强制着法（规则版本 forced-reverse-gomoku/1，来自 D:\zProject\Gomoku 的 README）。
 *
 * 每一步的合法点按优先级取第一个非空集合：
 * 1. 自己能连五（或更长）：必须走，走了就输。
 * 2. 对手有冲四或活四：必须挡（占任意一个成五点，活四挡一头即可）。
 * 3. 自己有活三：必须走成活四（不能用冲四代替）。
 * 4. 对手有活三：挡住其中一个，或者自己冲四（逼对手先挡）。
 *    “挡住”按效果算：下了以后这个活三再也走不成活四就算，所以断三的中间和两头、
 *    一头已被堵的三的另一侧近点（如黑 H8-H10、白 H6 时的 H7）都算。
 * 5. 以上都没有：自由落子。
 *
 * 棋型：同一方向上同一组四子的成五点有两个是活四、一个是冲四；
 * 活三 = 试放一子后形成包含这颗新子的活四（含断三）。
 */
export type ForcedReason = 'must-five' | 'block-four' | 'make-four' | 'block-three';

export const FORCED_TEXT: Record<ForcedReason, string> = {
  'must-five': '你已经可以连成五子，必须连五',
  'block-four': '对手有冲四或活四，必须挡住一个成五点',
  'make-four': '你有活三，必须走成活四',
  'block-three': '对手有活三，必须挡住其中一个，或者自己冲四',
};

/** 给旁观者 / 对手看的说法（前面接“黑方”“白方”） */
export const FORCED_TEXT_OTHER: Record<ForcedReason, string> = {
  'must-five': '已经可以连成五子，必须连五',
  'block-four': '要挡对方的四',
  'make-four': '有活三，必须走成活四',
  'block-three': '要挡对方的活三（或者冲四）',
};

export interface ForcedMoves {
  reason: ForcedReason;
  points: Point[];
}

const idx = (x: number, y: number, size: number) => y * size + x;

/** 一组四子（同方向）和它的成五点 */
interface FourGroup {
  dir: number;
  stones: number[];
  completions: Set<number>;
}

/** 以 (sx,sy) 为起点、方向 d 的 5 格窗口；出界返回 null */
function window5(size: number, sx: number, sy: number, dx: number, dy: number): number[] | null {
  const ex = sx + dx * 4;
  const ey = sy + dy * 4;
  if (sx < 0 || sy < 0 || sx >= size || sy >= size || ex < 0 || ey < 0 || ex >= size || ey >= size) return null;
  const out: number[] = [];
  for (let k = 0; k < 5; k++) out.push(idx(sx + dx * k, sy + dy * k, size));
  return out;
}

class Cells {
  readonly size: number;
  readonly c: (Stone | null)[];
  /** couldFour 的缓存（只在不改动棋盘的一次判断里有效） */
  readonly near = new Map<Stone, Uint8Array>();
  constructor(board: Board) {
    this.size = board.size;
    this.c = new Array(board.size * board.size);
    for (let y = 0; y < board.size; y++) for (let x = 0; x < board.size; x++) this.c[idx(x, y, board.size)] = board.at(x, y);
  }
  empties(): number[] {
    const out: number[] = [];
    this.c.forEach((v, i) => v === null && out.push(i));
    return out;
  }
}

/** 窗口里恰好 4 个 s、1 个空：把它记到对应的四子组里 */
function addWindow(cells: Cells, w: number[], s: Stone, dir: number, groups: Map<string, FourGroup>): void {
  let hole = -1;
  const stones: number[] = [];
  for (const i of w) {
    const v = cells.c[i];
    if (v === s) stones.push(i);
    else if (v === null) {
      if (hole >= 0) return;
      hole = i;
    } else return;
  }
  if (stones.length !== 4 || hole < 0) return;
  const key = `${dir}:${stones.join(',')}`;
  const g = groups.get(key) ?? { dir, stones, completions: new Set<number>() };
  g.completions.add(hole);
  groups.set(key, g);
}

/** 全盘 s 的四子组 */
function fours(cells: Cells, s: Stone): FourGroup[] {
  const groups = new Map<string, FourGroup>();
  const n = cells.size;
  DIRECTIONS.forEach(([dx, dy], dir) => {
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const w = window5(n, x, y, dx, dy);
        if (w) addWindow(cells, w, s, dir, groups);
      }
  });
  return [...groups.values()];
}

/** 只看经过 i 的窗口里 s 的四子组（试放一子后用） */
function foursThrough(cells: Cells, i: number, s: Stone): FourGroup[] {
  const groups = new Map<string, FourGroup>();
  const n = cells.size;
  const x = i % n;
  const y = Math.floor(i / n);
  DIRECTIONS.forEach(([dx, dy], dir) => {
    for (let k = 0; k < 5; k++) {
      const w = window5(n, x - dx * k, y - dy * k, dx, dy);
      if (w) addWindow(cells, w, s, dir, groups);
    }
  });
  return [...groups.values()];
}

/**
 * 快速筛选：空点 i 放 s 以后，有没有可能形成包含 i 的四（或五）。
 * 成四要同一条线上、i 前后 4 格以内另有至少 3 颗 s；四个方向都不够就肯定不行，省掉逐窗口检查（结果不变，只是快）。
 * 按 s 的每颗子一次标出整盘，同一次判断里缓存在 cells 上。
 */
function couldFour(cells: Cells, i: number, s: Stone): boolean {
  let mask = cells.near.get(s);
  if (!mask) {
    const n = cells.size;
    const cnt = new Uint8Array(n * n * 4);
    mask = new Uint8Array(n * n);
    for (let q = 0; q < n * n; q++) {
      if (cells.c[q] !== s) continue;
      const x = q % n;
      const y = (q - x) / n;
      DIRECTIONS.forEach(([dx, dy], d) => {
        for (let k = -4; k <= 4; k++) {
          const px = x + dx * k;
          const py = y + dy * k;
          if (k === 0 || px < 0 || py < 0 || px >= n || py >= n) continue;
          const j = py * n + px;
          if (++cnt[j * 4 + d]! >= 3) mask![j] = 1;
        }
      });
    }
    cells.near.set(s, mask);
  }
  return mask[i] === 1;
}

/** s 走了就连五（或更长）的点 */
function fiveMoves(cells: Cells, s: Stone): number[] {
  const n = cells.size;
  const out: number[] = [];
  for (const i of cells.empties()) {
    if (!couldFour(cells, i, s)) continue; // 连五同样要线上另有 4 颗
    const x = i % n;
    const y = Math.floor(i / n);
    for (const [dx, dy] of DIRECTIONS) {
      let len = 1;
      for (const sign of [1, -1]) {
        let k = 1;
        while (true) {
          const px = x + dx * k * sign;
          const py = y + dy * k * sign;
          if (px < 0 || py < 0 || px >= n || py >= n || cells.c[idx(px, py, n)] !== s) break;
          len++;
          k++;
        }
      }
      if (len >= 5) {
        out.push(i);
        break;
      }
    }
  }
  return out;
}

/** s 的活三能升成活四的点（= 试放后形成包含新子的活四） */
function openFourMoves(cells: Cells, s: Stone): number[] {
  const out: number[] = [];
  for (const i of cells.empties()) {
    if (!couldFour(cells, i, s)) continue;
    cells.c[i] = s;
    if (foursThrough(cells, i, s).some((f) => f.completions.size >= 2 && f.stones.includes(i))) out.push(i);
    cells.c[i] = null;
  }
  return out;
}

/** 活三：方向 + 三颗子（按格子编号排好） */
interface Three {
  dir: number;
  stones: number[];
}

/** s 的全部活三（每个活三 = 走一子能成活四的那三颗子） */
function threes(cells: Cells, s: Stone): Three[] {
  const out = new Map<string, Three>();
  for (const i of cells.empties()) {
    if (!couldFour(cells, i, s)) continue;
    cells.c[i] = s;
    for (const f of foursThrough(cells, i, s)) {
      if (f.completions.size < 2 || !f.stones.includes(i)) continue;
      const stones = f.stones.filter((k) => k !== i).sort((a, b) => a - b);
      out.set(`${f.dir}:${stones.join(',')}`, { dir: f.dir, stones });
    }
    cells.c[i] = null;
  }
  return [...out.values()];
}

/** 这个活三还能不能走成活四（同方向、包含这三颗子） */
function threeAlive(cells: Cells, t: Three, s: Stone): boolean {
  const n = cells.size;
  const [dx, dy] = DIRECTIONS[t.dir]!;
  const first = t.stones[0]!;
  const fx = first % n;
  const fy = Math.floor(first / n);
  for (let k = -5; k <= 9; k++) {
    const x = fx + dx * k;
    const y = fy + dy * k;
    if (x < 0 || y < 0 || x >= n || y >= n) continue;
    const q = idx(x, y, n);
    if (cells.c[q] !== null) continue;
    cells.c[q] = s;
    const ok = foursThrough(cells, q, s).some((f) => f.dir === t.dir && f.completions.size >= 2 && f.stones.includes(q) && t.stones.every((k2) => f.stones.includes(k2)));
    cells.c[q] = null;
    if (ok) return true;
  }
  return false;
}

/** 对手已经有冲四、活三时，me 必须挡的点：four 挡冲四，three 挡活三。shut：对手不能下的点 */
export function mustBlock(board: Board, me: Stone, shut: readonly Point[]): Record<'four' | 'three', Point[]> {
  const cells = new Cells(board);
  const enemy: Stone = me === 'black' ? 'white' : 'black';
  for (const p of shut) cells.c[idx(p.x, p.y, cells.size)] = me;
  const points = (list: number[]) => list.map((i) => ({ x: i % cells.size, y: Math.floor(i / cells.size) }));
  return { four: points(fiveMoves(cells, enemy)), three: points(blockThreeMoves(cells, me, enemy)) };
}

/** me 挡对手（enemy）活三的点：下了以后至少有一个活三走不成活四 */
function blockThreeMoves(cells: Cells, me: Stone, enemy: Stone): number[] {
  const ts = threes(cells, enemy);
  if (!ts.length) return [];
  const n = cells.size;
  const out = new Set<number>();
  for (const t of ts) {
    const [dx, dy] = DIRECTIONS[t.dir]!;
    const first = t.stones[0]!;
    const fx = first % n;
    const fy = Math.floor(first / n);
    for (let k = -5; k <= 9; k++) {
      const x = fx + dx * k;
      const y = fy + dy * k;
      if (x < 0 || y < 0 || x >= n || y >= n) continue;
      const p = idx(x, y, n);
      if (cells.c[p] !== null || out.has(p)) continue;
      cells.c[p] = me;
      if (!threeAlive(cells, t, enemy)) out.add(p);
      cells.c[p] = null;
    }
  }
  return [...out];
}

/** s 走了能成四（冲四或活四，含新子）的点 */
function fourMoves(cells: Cells, s: Stone): number[] {
  const out: number[] = [];
  for (const i of cells.empties()) {
    if (!couldFour(cells, i, s)) continue;
    cells.c[i] = s;
    if (foursThrough(cells, i, s).some((f) => f.stones.includes(i))) out.push(i);
    cells.c[i] = null;
  }
  return out;
}

/** 轮到 stone 时的强制着法；没有强制（自由落子）返回 null */
export function forcedMoves(board: Board, stone: Stone): ForcedMoves | null {
  const cells = new Cells(board);
  const enemy = otherStone(stone);
  const steps: [ForcedReason, () => number[]][] = [
    ['must-five', () => fiveMoves(cells, stone)],
    ['block-four', () => fours(cells, enemy).flatMap((f) => [...f.completions])],
    ['make-four', () => openFourMoves(cells, stone)],
    ['block-three', () => {
      const block = blockThreeMoves(cells, stone, enemy);
      return block.length ? [...block, ...fourMoves(cells, stone)] : [];
    }],
  ];
  for (const [reason, get] of steps) {
    const set = [...new Set(get())].sort((a, b) => a - b);
    if (set.length) return { reason, points: set.map((i) => ({ x: i % cells.size, y: Math.floor(i / cells.size) })) };
  }
  return null;
}

/** (x,y) 是否在强制着法里（没有强制时任何空点都行） */
export function isForcedOk(forced: ForcedMoves | null, x: number, y: number): boolean {
  return !forced || forced.points.some((p) => p.x === x && p.y === y);
}
