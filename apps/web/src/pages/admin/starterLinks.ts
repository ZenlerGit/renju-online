import { changeShelf, pointToCell, shelfState, stepKey, type Point, type ShelfOpening, type ShelfState, type ShelfStates, type StepBookRow } from '@renju/core';

export type StarterEntry = StepBookRow['entries'][number];

const posKey = (points: readonly Point[]) => stepKey(points.map(pointToCell)).key;
/** 不同的白 4 能走到同一个局面，所以白 4 那一步的局面也要一样 */
const keyOf = (stones: readonly Point[], at4: Point, at5: Point) => `${posKey([...stones, at4])}/${posKey([...stones, at4, at5])}`;

/** 谱库里能勾新手必学的打点对到目录上：目录里打点的键 → 谱库的打点。两边的朝向可能不同，按局面对；左右对称的两个点只对前面那个 */
export function starterLinks(o: ShelfOpening, book: StepBookRow): Map<string, StarterEntry> {
  const left = new Map(book.entries.map((e) => [keyOf(book.stones, e.at4, e.at5), e]));
  const out = new Map<string, StarterEntry>();
  for (const f of o.fours) for (const p of f.points) {
    const k = keyOf(o.stones, f.at, p.at);
    const e = left.get(k);
    if (e) out.set(p.key, e);
    left.delete(k);
  }
  return out;
}

/** 新手必学里的一行：一个白 4 用的打点，一般只有一个 */
export interface StarterRow {
  w4: string;
  at4: Point;
  points: { key: string; entry: StarterEntry }[];
}

/** 每个白 4 一行：勾过的用勾过的，没勾过的用一打（只要已验证和作者标的）；都没有的不列 */
export function starterRows(links: ReadonlyMap<string, StarterEntry>, picks: ReadonlySet<string>): StarterRow[] {
  const fours = new Map<string, StarterRow>();
  for (const [key, entry] of links) {
    const id = key.slice(0, key.lastIndexOf('/'));
    const f = fours.get(id) ?? { w4: entry.w4, at4: entry.at4, points: [] };
    fours.set(id, f);
    f.points.push({ key, entry });
  }
  return [...fours.values()].flatMap((f) => {
    const mine = f.points.filter((p) => picks.has(p.entry.id));
    const points = mine.length ? mine : f.points.filter(({ entry: e }) => e.rank === 1 && (e.state === 'ok' || e.state === 'author'));
    return points.length ? [{ ...f, points }] : [];
  });
}

/** 一个打点在新手必学里是什么状态：没勾就是隐藏；勾了、完整棋谱里却隐藏着的，玩家在新手必学里照样能走 */
export function starterState(states: ShelfStates, picks: ReadonlySet<string>, p: StarterRow['points'][number]): ShelfState {
  if (!picks.has(p.entry.id)) return 'hide';
  const s = shelfState(states, p.key);
  return s === 'hide' ? 'open' : s;
}

/** 几行一起改：隐藏就从新手必学里去掉，别的就放进去；完整棋谱里这几个打点改成一样的 */
export function changeStarter(states: ShelfStates, picks: readonly string[], rows: readonly StarterRow[], s: ShelfState): { states: ShelfStates; picks: string[] } {
  const points = rows.flatMap((r) => r.points);
  const ids = new Set(points.map((p) => p.entry.id));
  return {
    states: points.reduce((all, p) => changeShelf(all, p.key, s), states),
    picks: s === 'hide' ? picks.filter((id) => !ids.has(id)) : [...new Set([...picks, ...ids])],
  };
}
