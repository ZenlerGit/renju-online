import { pointToCell, stepKey, type Point, type ShelfOpening, type StepBookRow } from '@renju/core';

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

/** 整个开局、整个白 4 打开新手必学时勾上的：每个白 4 的一打，只要已验证和作者标的 */
export const firstPicks = (entries: readonly StarterEntry[]): string[] => entries.filter((e) => e.rank === 1 && (e.state === 'ok' || e.state === 'author')).map((e) => e.id);
