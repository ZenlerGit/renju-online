import { parseCoord, toCoord, type Point } from '../board.ts';
import { bookCodeOf, DEFAULT_OPENING_GRADES, lookupOpeningBook, type BookMapper, type BookPoint, type BookVerdict, type BookVariant, type OpeningBook } from '../opening-book.ts';
import { STANDARD_OPENING_LABELS } from '../openings-label.ts';

/**
 * 棋谱学习的骨架文件：改开局知识库里一个开局有哪些四、每个四有哪些打点。
 *
 * {
 *   "format": "renju-skeleton", "version": 1,
 *   "openings": [{
 *     "name": "花月",
 *     "fours": [{
 *       "name": "花缅",                       // 可以不写，不写用白 4 的坐标
 *       "moves": "H8H9G9G8",                  // 黑 1 到白 4，哪个朝向都行
 *       "points": [{ "at": "F7", "rank": 1, "prime": false, "verdict": "win" }]
 *     }]
 *   }]
 * }
 *
 * 打点的 at 和 moves 同一个朝向，也可以写 "moves": 黑 1 到黑 5。rank 是第几打（不写是 0：不分第几打），
 * verdict 是对黑棋说的：win / balance / lose / unknown（也认 胜 / 平 / 负、必胜 / 平衡 / 必败，和指南的原词 黑小优 / 偏黑 …）。
 * 一个文件可以只有一个开局，也可以是好几个；也认直接一个开局 { name, fours } 或开局的数组。
 */

export interface SkeletonFour {
  name: string;
  /** 书里坐标（相对黑 1） */
  w4: [number, number];
  points: BookPoint[];
}
/** 开局的书里编号 → 传上来的四 */
export type Skeletons = Record<string, SkeletonFour[]>;

const VERDICT: Record<string, BookVerdict> = {
  ...Object.fromEntries(DEFAULT_OPENING_GRADES.map((g) => [g.key, g.side])),
  win: 'win', balance: 'balance', lose: 'lose', unknown: 'unknown',
  胜: 'win', 必胜: 'win', 黑胜: 'win', 平: 'balance', 平衡: 'balance', 负: 'lose', 败: 'lose', 必败: 'lose', 黑败: 'lose', 未定: 'unknown', 不明: 'unknown',
};

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const cells = (s: string): Point[] => (s.match(/[a-o]\d{1,2}/gi) ?? []).map((c) => parseCoord(c.toUpperCase())).filter((p): p is Point => !!p);

/** 棋盘上的点 → 书里坐标 */
function back(map: BookMapper, p: Point): [number, number] | null {
  for (let dx = -14; dx <= 14; dx++) for (let dy = -14; dy <= 14; dy++) if (same(map(dx, dy), p)) return [dx, dy];
  return null;
}

type RawFour = { name?: unknown; moves?: unknown; points?: unknown };
type RawOpening = { name?: unknown; fours?: unknown };

/** 读骨架文件，出错的写进 errors，读得懂的照样返回 */
export function readSkeleton(raw: unknown, kb: OpeningBook): { openings: { code: string; name: string; fours: SkeletonFour[] }[]; errors: string[] } {
  const errors: string[] = [];
  const r = raw as { format?: unknown; openings?: unknown } | null;
  const list: RawOpening[] = Array.isArray(raw) ? raw : r && Array.isArray(r.openings) ? r.openings : r && Array.isArray((r as RawOpening).fours) ? [r as RawOpening] : [];
  if (!list.length) return { openings: [], errors: ['不是骨架文件：要有 openings（开局的列表）'] };
  const out = new Map<string, { code: string; name: string; fours: SkeletonFour[] }>();
  for (const [i, o] of list.entries()) {
    const fours = Array.isArray(o?.fours) ? (o.fours as RawFour[]) : [];
    const label = typeof o?.name === 'string' ? o.name : `第 ${i + 1} 个开局`;
    if (!fours.length) errors.push(`${label}：没有 fours`);
    for (const [j, f] of fours.entries()) {
      const where = `${label} 第 ${j + 1} 个四`;
      const moves = typeof f?.moves === 'string' ? cells(f.moves) : [];
      if (moves.length !== 4) {
        errors.push(`${where}：moves 要写黑 1 到白 4 四手，比如 H8H9G9G8`);
        continue;
      }
      const hit = lookupOpeningBook(kb, moves.slice(0, 3).map((p, k) => ({ ...p, stone: k % 2 ? ('white' as const) : ('black' as const) })));
      const book = hit && kb.openings.find((x) => x.code === hit.opening.code);
      const std = hit && STANDARD_OPENING_LABELS.find((x) => bookCodeOf(x.id) === hit.opening.code);
      if (!hit || !book) {
        errors.push(`${where}：前三手不是 26 个开局里的`);
        continue;
      }
      if (typeof o.name === 'string' && o.name !== book.name && std?.name !== o.name) {
        errors.push(`${where}：前三手是「${book.name}」，和写的「${o.name}」对不上`);
        continue;
      }
      // 前三手对称的开局有两种朝向：白 4 和知识库里哪个四在同一个点，就用哪种
      const turns = hit.maps.flatMap((m) => {
        const w4 = back(m, moves[3]!);
        return w4 ? [{ m, w4 }] : [];
      });
      const pick = turns.find((t) => book.variants.some((v) => v.w4[0] === t.w4[0] && v.w4[1] === t.w4[1])) ?? turns[0];
      if (!pick) {
        errors.push(`${where}：白 4 不在棋盘上`);
        continue;
      }
      const points: BookPoint[] = [];
      for (const [k, p] of (Array.isArray(f.points) ? (f.points as Record<string, unknown>[]) : []).entries()) {
        const at = typeof p.at === 'string' ? cells(p.at)[0] : typeof p.moves === 'string' ? cells(p.moves)[4] : undefined;
        const q = at && back(pick.m, at);
        const word = String(p.verdict ?? 'unknown');
        const verdict = VERDICT[word];
        if (!q || !verdict || [...moves].some((s) => same(s, at!))) {
          errors.push(`${where} 第 ${k + 1} 个打点：${!q ? 'at 要写坐标，比如 F7' : !verdict ? 'verdict 要写 win / balance / lose / unknown' : '和前面的子重了'}`);
          continue;
        }
        if (points.some((x) => x.x === q[0] && x.y === q[1])) continue;
        const rank = Number(p.rank ?? 0);
        points.push({ x: q[0], y: q[1], rank: Number.isInteger(rank) && rank >= 0 && rank < 100 ? rank : 0, verdict, ...(DEFAULT_OPENING_GRADES.some((g) => g.key === word) ? { grade: word } : {}), uncertain: false, prime: p.prime === true });
      }
      const nameOf = () => {
        const named = lookupOpeningBook(kb, std ? std.pattern.slice(0, 3).map(([x, y, stone]) => ({ x: 7 + x, y: 7 + y, stone })) : moves.slice(0, 3).map((p, k) => ({ ...p, stone: k % 2 ? ('white' as const) : ('black' as const) })))?.maps[0];
        return named ? toCoord(named(...pick.w4)) : `${pick.w4[0]},${pick.w4[1]}`;
      };
      const name = typeof f.name === 'string' && f.name.trim() && !f.name.includes('/') ? f.name.trim().slice(0, 12) : nameOf();
      const entry = out.get(book.code) ?? { code: book.code, name: book.name, fours: [] };
      entry.fours = [...entry.fours.filter((x) => x.w4[0] !== pick.w4[0] || x.w4[1] !== pick.w4[1]), { name, w4: pick.w4, points }];
      out.set(book.code, entry);
    }
  }
  return { openings: [...out.values()], errors };
}

/** 新传的四并进已有的：同一个白 4 换成新的，别的留着 */
export function mergeSkeleton(old: readonly SkeletonFour[], add: readonly SkeletonFour[]): SkeletonFour[] {
  const at = (f: SkeletonFour) => `${f.w4[0]},${f.w4[1]}`;
  const next = new Map(old.map((f) => [at(f), f]));
  for (const f of add) next.set(at(f), f);
  return [...next.values()];
}

/** 把传上来的骨架用到知识库上：和知识库同一个白 4 的换打点、名字用知识库的（后台选的状态还在）；新的四接在后面 */
export function applySkeleton(kb: OpeningBook, sk: Skeletons): OpeningBook {
  return {
    ...kb,
    openings: kb.openings.map((o) => {
      const add = sk[o.code];
      if (!add?.length) return o;
      const sameW4 = (v: BookVariant, f: SkeletonFour) => v.w4[0] === f.w4[0] && v.w4[1] === f.w4[1];
      const variants = o.variants.map((v) => {
        const f = add.find((x) => sameW4(v, x));
        return f ? { ...v, points: f.points } : v;
      });
      const names = new Set(variants.map((v) => v.name));
      for (const f of add) {
        if (o.variants.some((v) => sameW4(v, f))) continue;
        const name = names.has(f.name) ? `${f.name}·${f.w4.join(',')}`.slice(0, 12) : f.name;
        names.add(name);
        variants.push({ name, page: 0, w4: f.w4, points: f.points });
      }
      return { ...o, variants };
    }),
  };
}
