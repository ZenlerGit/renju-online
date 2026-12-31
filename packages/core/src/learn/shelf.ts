import { toCoord, type Point } from '../board.ts';
import { KIFU_ROOT, type KifuTree } from '../kifu/tree.ts';
import { bookCodeOf, lookupOpeningBook, type BookMapper, type BookVerdict, type OpeningBook } from '../opening-book.ts';
import { STANDARD_OPENING_LABELS } from '../openings-label.ts';
import { verdictOf, type BranchStates } from './book.ts';

/**
 * 棋谱学习的三级目录：开局 → 白 4（「四」）→ 黑 5 的打点。骨架是开局知识库（漱星阁）的 26 个开局，
 * 传上来的开局谱按前三手自动对上；后台给每一级选状态，没选的跟上一级，最上面没选就是隐藏。
 * 键：开局是书里编号（d1），四是「d1/寒预」，打点是「d1/寒预/1,-1」（书里坐标）。
 * 传上来的谱和一步一问的谱库里有、知识库里没有的四和打点也列上（extra）：四用标准朝向的坐标当名字（「d4/I10」），打点不分第几打（rank 0），结论按谱里写的。
 */

export type ShelfState = 'open' | 'lock' | 'soon' | 'hide';
/** 目录的键长什么样：d4、d4/花欲、d4/花欲/1,-1 */
export const SHELF_KEY = /^[di]\d{1,2}(?:\/[^/]{1,12}(?:\/-?\d{1,2},-?\d{1,2})?)?$/;
export type ShelfStates = Record<string, ShelfState>;
export const SHELF_STATES: readonly ShelfState[] = ['open', 'lock', 'soon', 'hide'];

export interface ShelfPoint {
  key: string;
  at: Point;
  /** 第几打；0 是知识库里没有、谱里有的 */
  rank: number;
  /** 补充打点（书里带 ′） */
  prime: boolean;
  verdict: BookVerdict;
  /** 开局库里的原词 */
  grade?: string;
  state: ShelfState;
  /** 对上的谱里这一点的着法串 */
  move?: string;
  /** 谱里这一点往下有变化 */
  more?: boolean;
  /** 知识库里没有，谱里有 */
  extra?: true;
}

export interface ShelfFour {
  key: string;
  name: string;
  at: Point;
  state: ShelfState;
  move?: string;
  points: ShelfPoint[];
  /** 知识库里没有，谱里有 */
  extra?: true;
}

export interface ShelfOpening {
  key: string;
  title: string;
  /** 黑 1、白 2、黑 3 */
  stones: Point[];
  state: ShelfState;
  /** 对上的开局谱（学习内容里的 id） */
  id?: string;
  fours: ShelfFour[];
}

const parentOf = (key: string): string | null => (key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : null);

export function shelfState(states: ShelfStates, key: string): ShelfState {
  for (let k: string | null = key; k !== null; k = parentOf(k)) {
    const s = states[k];
    if (s) return s;
  }
  return 'hide';
}

/** 改一级：和上一级一样就不单独记 */
export function changeShelf(states: ShelfStates, key: string, s: ShelfState): ShelfStates {
  const next = { ...states };
  delete next[key];
  if (shelfState(next, key) !== s) next[key] = s;
  return next;
}

/** 「1」「2′」；知识库里没有的写「谱」 */
export const rankText = (p: Pick<ShelfPoint, 'rank' | 'prime'>): string => (p.rank ? `${p.rank}${p.prime ? '′' : ''}` : '谱');
/** 排第几打用：知识库里没有的排最后 */
export const rankOrder = (p: Pick<ShelfPoint, 'rank'>): number => p.rank || 999;

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/** 棋盘上的点 → 书里坐标（相对黑 1） */
function back(map: BookMapper, p: Point): [number, number] {
  for (let dx = -14; dx <= 14; dx++) for (let dy = -14; dy <= 14; dy++) if (same(map(dx, dy), p)) return [dx, dy];
  return [p.x - 7, p.y - 7];
}

/** 谱里 w4 下面、知识库里没有的黑 5 */
function extraPoints(tree: KifuTree, w4: number, fourKey: string, map: BookMapper, known: readonly Point[], states: ShelfStates): ShelfPoint[] {
  return tree.moveChildren(w4).flatMap((c): ShelfPoint[] => {
    const at = tree.point(c);
    if (!at || tree.isVirtual(c) || known.some((k) => same(k, at))) return [];
    const [dx, dy] = back(map, at);
    const key = `${fourKey}/${dx},${dy}`;
    return [{ key, at, rank: 0, prime: false, verdict: verdictOf(tree, c) ?? 'unknown', state: shelfState(states, key), move: tree.moveKey(c), more: tree.moveChildren(c).length > 0, extra: true }];
  });
}

/** 谱的前三手 */
function headOf(tree: KifuTree): number {
  let at = KIFU_ROOT;
  for (let i = 0; i < 3; i++) {
    const next = tree.moveChildren(at)[0];
    if (next === undefined) return -1;
    at = next;
  }
  return at;
}

/** 一步一问的谱库里，骨架没有的白 4 和它的打点 */
export interface ShelfExtra {
  stones: Point[];
  fours: { at: Point; points: { at: Point; rank: number; verdict: BookVerdict }[] }[];
}

/** 整个目录（隐藏的也在），books 是传上来的开局谱，同一个开局有几份时用前面的 */
export function buildShelf(kb: OpeningBook, states: ShelfStates, books: readonly { id: string; tree: KifuTree }[], extras: readonly ShelfExtra[] = []): ShelfOpening[] {
  const bound = new Map<string, { id: string; tree: KifuTree; top: number; maps: BookMapper[] }>();
  for (const b of books) {
    const top = headOf(b.tree);
    if (top < 0) continue;
    const hit = lookupOpeningBook(kb, b.tree.moves(top));
    if (hit && !bound.has(hit.opening.code)) bound.set(hit.opening.code, { ...b, top, maps: hit.maps });
  }
  const more = new Map(extras.flatMap((e) => {
    const hit = lookupOpeningBook(kb, e.stones.map((p, i) => ({ ...p, stone: i % 2 ? ('white' as const) : ('black' as const) })));
    return hit ? [[hit.opening.code, { ...e, map: hit.maps[0]! }] as const] : [];
  }));
  return STANDARD_OPENING_LABELS.flatMap((label): ShelfOpening[] => {
    const code = bookCodeOf(label.id);
    const o = kb.openings.find((x) => x.code === code);
    if (!code || !o) return [];
    const b = bound.get(code);
    // 没有谱时按开局名称里的朝向摆
    const named = lookupOpeningBook(kb, label.pattern.slice(0, 3).map(([x, y, stone]) => ({ x: 7 + x, y: 7 + y, stone })))?.maps ?? [];
    const maps = b?.maps ?? named;
    if (!maps.length) return [];
    const fours = o.variants.map((v): ShelfFour => {
      const key = `${code}/${v.name}`;
      // 前三手对称的开局有两种朝向，跟谱里这个四的朝向
      const map = (b && maps.find((m) => b.tree.moveAt(b.top, m(...v.w4)) >= 0)) || maps[0]!;
      const w4 = b ? b.tree.moveAt(b.top, map(...v.w4)) : -1;
      const points = v.points.map((p): ShelfPoint => {
        const pk = `${key}/${p.x},${p.y}`;
        const at = map(p.x, p.y);
        const node = b && w4 >= 0 ? b.tree.moveAt(w4, at) : -1;
        return { key: pk, at, rank: p.rank, prime: p.prime, verdict: p.verdict, ...(p.grade !== undefined ? { grade: p.grade } : {}), state: shelfState(states, pk), ...(node >= 0 ? { move: b!.tree.moveKey(node), more: b!.tree.moveChildren(node).length > 0 } : {}) };
      });
      if (b && w4 >= 0) points.push(...extraPoints(b.tree, w4, key, map, points.map((x) => x.at), states));
      return { key, name: v.name, at: map(...v.w4), state: shelfState(states, key), ...(w4 >= 0 ? { move: b!.tree.moveKey(w4) } : {}), points };
    });
    // 谱里有、知识库里没有的四
    if (b && named.length) {
      for (const c of b.tree.moveChildren(b.top)) {
        const at = b.tree.point(c);
        if (!at || b.tree.isVirtual(c) || o.variants.some((v) => maps.some((m) => same(m(...v.w4), at)))) continue;
        const [dx, dy] = back(maps[0]!, at);
        const name = toCoord(named[0]!(dx, dy));
        const key = `${code}/${name}`;
        fours.push({ key, name, at, state: shelfState(states, key), move: b.tree.moveKey(c), points: extraPoints(b.tree, c, key, maps[0]!, [], states), extra: true });
      }
    }
    const ex = more.get(code);
    for (const f of ex?.fours ?? []) {
      const book = back(ex!.map, f.at);
      const at = maps[0]!(...book);
      if (o.variants.some((v) => maps.some((m) => same(m(...v.w4), at))) || fours.some((x) => maps.some((m) => same(m(...book), x.at)))) continue;
      const name = toCoord((named[0] ?? maps[0]!)(...book));
      const key = `${code}/${name}`;
      const points = f.points.map((p): ShelfPoint => {
        const [dx, dy] = back(ex!.map, p.at);
        const pk = `${key}/${dx},${dy}`;
        return { key: pk, at: maps[0]!(dx, dy), rank: p.rank, prime: false, verdict: p.verdict, state: shelfState(states, pk), extra: true };
      });
      fours.push({ key, name, at, state: shelfState(states, key), points, extra: true });
    }
    return [{ key: code, title: label.name, stones: o.stones.map(([x, y]) => maps[0]!(x, y)), state: shelfState(states, code), ...(b ? { id: b.id } : {}), fours }];
  });
}

/** 给玩家的：去掉隐藏的。自己隐藏、下面有单独放出来的，照样列出来当过路 */
export function publicShelf(shelf: readonly ShelfOpening[]): ShelfOpening[] {
  return shelf.flatMap((o) => {
    const fours = o.fours.flatMap((f) => {
      const points = f.points.filter((p) => p.state !== 'hide');
      return f.state !== 'hide' || points.length ? [{ ...f, points }] : [];
    });
    return o.state !== 'hide' || fours.length ? [{ ...o, fours }] : [];
  });
}

/**
 * 锁在哪一级：从这一项往上，找到最上面连着锁定的那一级。申请解锁、发权限都用它的键，
 * 锁的是四就解整个四，锁的是一个打点就只解这个打点。没锁是 null。
 */
export function lockKeyOf(o: ShelfOpening, f?: ShelfFour, p?: ShelfPoint): string | null {
  if (o.state === 'lock') return o.key;
  if (f?.state === 'lock') return f.key;
  return p?.state === 'lock' ? p.key : null;
}

/** 目录的键给人看的名字：「花月 · 花欲 · J10」；目录里找不到的照原样 */
export function shelfLabel(shelf: readonly ShelfOpening[], key: string): string {
  const o = shelf.find((x) => key === x.key || key.startsWith(`${x.key}/`));
  if (!o) return key;
  const f = o.fours.find((x) => key === x.key || key.startsWith(`${x.key}/`));
  const p = f?.points.find((x) => x.key === key);
  return [o.title, f?.name, p ? toCoord(p.at) : ''].filter(Boolean).join(' · ');
}

/** 这个开局里每一把锁（键 → 谱里的着法串，开局整个锁是空串）；谱里没有的不算 */
export function lockUnits(o: ShelfOpening): Record<string, string> {
  if (o.state === 'lock') return o.id ? { [o.key]: '' } : {};
  const out: Record<string, string> = {};
  for (const f of o.fours) {
    if (f.state === 'lock') {
      if (f.move) out[f.key] = f.move;
      continue;
    }
    for (const p of f.points) if (p.state === 'lock' && p.move) out[p.key] = p.move;
  }
  return out;
}

/** 解开 keys 里的锁：锁在这些键上的都当开放 */
export function unlockShelf(shelf: readonly ShelfOpening[], keys: ReadonlySet<string>): ShelfOpening[] {
  if (!keys.size) return [...shelf];
  const st = (s: ShelfState, key: string | null): ShelfState => (s === 'lock' && key && keys.has(key) ? 'open' : s);
  return shelf.map((o) => ({
    ...o,
    state: st(o.state, lockKeyOf(o)),
    fours: o.fours.map((f) => ({ ...f, state: st(f.state, lockKeyOf(o, f)), points: f.points.map((p) => ({ ...p, state: st(p.state, lockKeyOf(o, f, p)) })) })),
  }));
}

/** 按目录的状态裁开局谱用的分支状态 */
export function shelfBranches(o: ShelfOpening): BranchStates {
  // 只记和上一级不一样的：上一级锁定、下一级也写成锁定，就成了「下面有开放的过路点」
  const s: BranchStates = { '': o.state };
  for (const f of o.fours) {
    if (f.move && f.state !== o.state) s[f.move] = f.state;
    for (const p of f.points) if (p.move && p.state !== f.state) s[p.move] = p.state;
  }
  return s;
}

/** 点进去能看变化 */
export const canEnter = (p: Pick<ShelfPoint, 'state' | 'more'>): boolean => !!p.more && (p.state === 'open' || p.state === 'lock');

/** 后台排的开局顺序：排过的在前，按排的；没排过的跟在后面，按原来的顺序 */
export function sortShelf<T extends Pick<ShelfOpening, 'key'>>(shelf: readonly T[], order: readonly string[]): T[] {
  const at = (o: T) => {
    const i = order.indexOf(o.key);
    return i < 0 ? order.length : i;
  };
  return shelf.map((o, i) => ({ o, i })).sort((a, b) => at(a.o) - at(b.o) || a.i - b.i).map((x) => x.o);
}

/** 新手必学、完整棋谱没改过名字和描述时显示的，和最多能写几个字 */
export const STARTER_NAME = '新手必学';
export const SHELF_NAME = '完整棋谱';
export const SHELF_TEXT_MAX = { name: 12, sub: 40 } as const;
export const starterSub = (openings: number): string => `${openings} 个开局，一步步走到赢`;
