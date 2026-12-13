import { DIRECTIONS, lineLength, type Board } from '../board.ts';
import type { ForbiddenKind } from './types.ts';

/**
 * 黑棋禁手判定（国际连珠规则 RIF）。
 *
 * - 成五（恰好五连）优先：同时形成禁手也算赢，不算禁手。
 * - 长连：六子或以上。
 * - 四四：一手同时形成两个或以上的“四”（包括同一条线上的两个四，如 ●_●●●_● ）。
 * - 三三：一手同时形成两个或以上的“活三”。
 *
 * “四”：再下一子就能恰好成五。“活三”：再下一子能形成“活四”（两头都能成五），
 * 而且下这一子本身不是禁手——这一步要递归判定，所以有“假三”（看似活三，实际做不成活四）。
 *
 * 实现方式：沿四个方向，以落子点为原点，用偏移量 t 表示线上的位置（-4…+4 足够覆盖五连）。
 */

/** 递归判定假三的最大深度。实战棋形远达不到，只是防止极端构造导致过深递归。 */
const MAX_DEPTH = 8;

/** 在 (x,y) 落黑子是否禁手。board 上该点必须为空，board 不会被修改。 */
export function blackForbidden(board: Board, x: number, y: number): ForbiddenKind | null {
  if (!board.isEmpty(x, y)) return null;
  return check(board.clone(), x, y, 0);
}

function check(b: Board, x: number, y: number, depth: number): ForbiddenKind | null {
  b.place(x, y, 'black');
  try {
    let five = false;
    let over = false;
    for (const [dx, dy] of DIRECTIONS) {
      const n = lineLength(b, x, y, dx, dy, 'black');
      if (n === 5) five = true;
      else if (n > 5) over = true;
    }
    if (five) return null;
    if (over) return 'overline';

    let fours = 0;
    for (const [dx, dy] of DIRECTIONS) fours += fourGroups(b, x, y, dx, dy).size;
    if (fours >= 2) return 'double-four';

    if (depth >= MAX_DEPTH) return null;
    let threes = 0;
    for (const [dx, dy] of DIRECTIONS) {
      if (hasLiveThree(b, x, y, dx, dy, depth) && ++threes >= 2) return 'double-three';
    }
    return null;
  } finally {
    b.remove(x, y);
  }
}

/**
 * 这条线上经过 (x,y) 的“四”：key 是组成这个四的四颗子（偏移量），value 是能让它成五的空点个数。
 * 活四（_●●●●_）有两个成五点，但只算一个四；value 为 2 即活四。
 */
function fourGroups(b: Board, x: number, y: number, dx: number, dy: number): Map<string, number> {
  const groups = new Map<string, number>();
  const black = (t: number) => b.at(x + dx * t, y + dy * t) === 'black';
  for (let k = -4; k <= 4; k++) {
    if (k === 0) continue;
    const px = x + dx * k;
    const py = y + dy * k;
    if (!b.isEmpty(px, py)) continue;
    // 假设在 k 落子，算出经过 k 的连续黑子范围 [lo, hi]
    let lo = k;
    let hi = k;
    while (black(lo - 1)) lo--;
    while (black(hi + 1)) hi++;
    if (hi - lo + 1 !== 5 || lo > 0 || hi < 0) continue; // 必须恰好成五，且包含 (x,y)
    const stones: number[] = [];
    for (let t = lo; t <= hi; t++) if (t !== k) stones.push(t);
    const key = stones.join(',');
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return groups;
}

/** 这条线上，(x,y) 是否构成活三：存在一个空点，下了之后形成包含 (x,y) 和该点的活四，且该点不是禁手。 */
function hasLiveThree(b: Board, x: number, y: number, dx: number, dy: number, depth: number): boolean {
  for (let k = -4; k <= 4; k++) {
    if (k === 0) continue;
    const px = x + dx * k;
    const py = y + dy * k;
    if (!b.isEmpty(px, py)) continue;
    b.place(px, py, 'black');
    let straight = false;
    // 下在 k 后不能已经成五或长连（那是“四”不是“三”）
    if (lineLength(b, px, py, dx, dy, 'black') < 5) {
      for (const [key, n] of fourGroups(b, x, y, dx, dy)) {
        if (n === 2 && key.split(',').includes(String(k))) {
          straight = true;
          break;
        }
      }
    }
    b.remove(px, py);
    if (straight && check(b, px, py, depth + 1) === null) return true;
  }
  return false;
}
