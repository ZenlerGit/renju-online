/**
 * 开局知识库（漱星阁开局指南）：查表 + 机器人按书走开局。
 *
 * 数据用后台「开局」页传的开局库，没传过就用自带的 apps/web/public/opening-book/sxg-v1.json：
 * 26 个开局 → 249 个白 4 变例 → 2418 个第 5 手打点（序号 + 结论）。坐标都相对黑 1（x 列差、y 行差）。
 * 结论是有禁手规则下的，所以只在有禁手对局里用。
 *
 * 查表不做“归一化”：拿书里的子在 8 种旋转镜像、以任一颗黑子为原点平移后，和棋盘上的子逐颗比对。
 */

import { BOARD_SIZE, inBoard, type Point, type Stone } from './board.ts';
import { hasSymmetricPair, inCenterSquare, openingStep, type OpeningAction, type OpeningState } from './opening.ts';
import type { RuleId } from './rules/index.ts';

export type BookVerdict = 'win' | 'balance' | 'lose' | 'unknown';

/** 一种结论。key 是指南里的原词，打点按它对上；name、color 是显示的字和颜色；side 是给机器人和学习目录用的大类（对黑说） */
export interface OpeningGrade {
  key: string;
  name: string;
  color: string;
  side: BookVerdict;
}

/** 出厂的结论类型，从对黑最好排到最差（顺序也用来比哪个白 4 对黑最不利）。后台能改名、改色、改归类、加新的 */
export const DEFAULT_OPENING_GRADES: OpeningGrade[] = [
  { key: '黑必胜', name: '黑必胜', color: '#1e7d3c', side: 'win' },
  { key: '黑胜', name: '黑胜', color: '#1e7d3c', side: 'win' },
  { key: '黑近胜', name: '黑近胜', color: '#2563eb', side: 'win' },
  { key: '黑有望胜', name: '黑有望胜', color: '#4fae6b', side: 'win' },
  { key: '黑大优', name: '黑大优', color: '#4fae6b', side: 'win' },
  { key: '黑小优', name: '黑小优', color: '#a5d9a8', side: 'balance' },
  { key: '偏黑', name: '偏黑', color: '#a5d9a8', side: 'balance' },
  { key: '平衡', name: '平衡', color: '#8a8578', side: 'balance' },
  { key: '偏白', name: '偏白', color: '#f6c89a', side: 'balance' },
  { key: '白小优', name: '白小优', color: '#f6c89a', side: 'balance' },
  { key: '白大优', name: '白大优', color: '#ee8a3a', side: 'lose' },
  { key: '白有望胜', name: '白有望胜', color: '#ee8a3a', side: 'lose' },
  { key: '白近胜', name: '白近胜', color: '#e0a100', side: 'lose' },
  { key: '黑败', name: '黑败', color: '#c0362c', side: 'lose' },
  { key: '未定', name: '未定', color: '#c9c9c9', side: 'unknown' },
];
export const OPENING_GRADE_MAX = 40;
export interface BookPoint {
  x: number;
  y: number;
  /** 第几打（原书序号，越小对黑越好） */
  rank: number;
  verdict: BookVerdict;
  /** 指南里的原词（OpeningGrade.key）；没有就只知道 verdict */
  grade?: string;
  /** 原书标了存疑 */
  uncertain: boolean;
  /** 补充打点（原书带 ′） */
  prime: boolean;
}
export interface BookVariant {
  name: string;
  page: number;
  /** 白 4 */
  w4: [number, number];
  points: BookPoint[];
}
export interface BookOpening {
  /** d1…d13、i1…i13 */
  code: string;
  name: string;
  /** 黑 1、白 2、黑 3 */
  stones: [number, number][];
  variants: BookVariant[];
}
export interface OpeningBook {
  source: string;
  openings: BookOpening[];
}

const VERDICTS: BookVerdict[] = ['win', 'balance', 'lose', 'unknown'];

/**
 * 开局库文件：坐标都相对黑 1。打点是 [x, y, 第几打, 大类, 标记, 原词]：
 * 大类 0 黑胜 1 平衡 2 黑败 3 未定；标记 1 = 存疑，2 = 补充打点（带 ′）；原词是 grades 里的第几个，可以没有。
 */
export interface OpeningBookFile {
  v: number;
  source: string;
  grades?: string[];
  openings: { code: string; name: string; stones: [number, number][]; vars: { name: string; page: number; w4: [number, number]; pts: number[][] }[] }[];
}

/** 读开局库文件；大类按 grades（后台的结论类型）归，原词不在里面的用文件里写的大类 */
export function parseOpeningBook(raw: unknown, grades: readonly OpeningGrade[] = DEFAULT_OPENING_GRADES): OpeningBook {
  const r = raw as OpeningBookFile;
  const side = new Map(grades.map((g) => [g.key, g.side]));
  return {
    source: r.source,
    openings: r.openings.map((o) => ({
      code: o.code,
      name: o.name,
      stones: o.stones,
      variants: o.vars.map((v) => ({
        name: v.name,
        page: v.page,
        w4: v.w4,
        points: v.pts.map(([x, y, rank, verdict, flags, word]) => {
          const grade = word === undefined ? undefined : r.grades?.[word];
          return {
            x: x!, y: y!, rank: rank!,
            verdict: (grade !== undefined ? side.get(grade) : undefined) ?? VERDICTS[verdict!] ?? 'unknown',
            ...(grade !== undefined ? { grade } : {}),
            uncertain: (flags! & 1) !== 0,
            prime: (flags! & 2) !== 0,
          };
        }),
      })),
    })),
  };
}

const CODES = ['d', 'i'].flatMap((t) => Array.from({ length: 13 }, (_, i) => `${t}${i + 1}`));
const isPair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && Math.abs(n as number) <= 14);
const spot = (p: readonly number[]) => `${p[0]},${p[1]}`;

/** 后台传上来的开局库文件哪里不对；空的就是能用 */
export function checkOpeningBook(raw: unknown): string[] {
  const errors: string[] = [];
  const r = raw as Partial<OpeningBookFile> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.openings)) return ['不是开局库文件：要有 openings'];
  if (typeof r.source !== 'string' || !r.source.trim() || r.source.length > 60) errors.push('source 要写出处和版本，最多 60 字');
  const words = r.grades ?? [];
  if (!Array.isArray(words) || words.length > OPENING_GRADE_MAX * 2 || !words.every((w) => typeof w === 'string' && w.trim() && w.length <= 10)) return [...errors, 'grades 要是结论原词的列表，每个最多 10 字'];
  const seen = new Set<string>();
  for (const o of r.openings) {
    if (!o || !CODES.includes(o.code) || seen.has(o.code)) {
      errors.push(`开局编号不对或重复：${String(o?.code)}`);
      continue;
    }
    seen.add(o.code);
    if (typeof o.name !== 'string' || !o.name || o.name.length > 12) errors.push(`${o.code}：开局名不对`);
    if (!Array.isArray(o.stones) || o.stones.length !== 3 || !o.stones.every(isPair) || !Array.isArray(o.vars) || !o.vars.length) {
      errors.push(`${o.name}：要有前三手和白 4`);
      continue;
    }
    const names = new Set<string>();
    const fours = new Set<string>();
    for (const v of o.vars) {
      const where = `${o.name} ${String(v?.name)}`;
      if (!v || typeof v.name !== 'string' || !v.name.trim() || v.name.length > 12 || v.name.includes('/') || names.has(v.name)) {
        errors.push(`${where}：白 4 的名字不对或重复`);
        continue;
      }
      names.add(v.name);
      const taken = new Set(o.stones.map(spot));
      if (!isPair(v.w4) || taken.has(spot(v.w4)) || fours.has(spot(v.w4)) || !Number.isInteger(v.page) || !Array.isArray(v.pts)) {
        errors.push(`${where}：白 4 的坐标、页码或打点不对`);
        continue;
      }
      fours.add(spot(v.w4));
      taken.add(spot(v.w4));
      for (const p of v.pts) {
        const ok = Array.isArray(p) && isPair(p.slice(0, 2)) && !taken.has(spot(p)) && Number.isInteger(p[2]) && p[2]! >= 0 && p[2]! < 100 && [0, 1, 2, 3].includes(p[3]!) && [0, 1, 2, 3].includes(p[4]!) && (p[5] === undefined || typeof words[p[5]] === 'string');
        if (!ok) {
          errors.push(`${where}：打点 ${JSON.stringify(p)} 不对或重复`);
          continue;
        }
        taken.add(spot(p));
      }
    }
  }
  const lack = CODES.filter((c) => !seen.has(c));
  if (lack.length) errors.push(`缺开局：${lack.join('、')}`);
  return errors;
}

/** 在一份开局库里改一个打点（按坐标找，没有就加）；set 是 null 就删掉。找不到这个四、和棋子重了返回 null */
export function editBookPoint(file: OpeningBookFile, code: string, name: string, x: number, y: number, set: { rank: number; grade: string; uncertain: boolean; prime: boolean } | null, grades: readonly OpeningGrade[]): OpeningBookFile | null {
  const next = structuredClone(file);
  const o = next.openings.find((v) => v.code === code);
  const v = o?.vars.find((q) => q.name === name);
  if (!o || !v || [...o.stones, v.w4].some((p) => p[0] === x && p[1] === y)) return null;
  const old = v.pts.find((p) => p[0] === x && p[1] === y);
  if (!set) {
    v.pts = v.pts.filter((p) => p !== old);
    return next;
  }
  const words = (next.grades ??= []);
  if (!words.includes(set.grade)) words.push(set.grade);
  const side = grades.find((g) => g.key === set.grade)?.side ?? 'unknown';
  const pt = [x, y, set.rank, VERDICTS.indexOf(side), (set.uncertain ? 1 : 0) | (set.prime ? 2 : 0), words.indexOf(set.grade)];
  if (old) old.splice(0, old.length, ...pt);
  else v.pts.push(pt);
  v.pts.sort((a, b) => a[2]! - b[2]! || (a[4]! & 2) - (b[4]! & 2));
  return next;
}

/** 标准开局 ID（direct-3 / indirect-5）对应的书里编号（d3 / i5） */
export function bookCodeOf(labelId: string): string | null {
  const m = /^(direct|indirect)-(\d+)$/.exec(labelId);
  return m ? `${m[1] === 'direct' ? 'd' : 'i'}${m[2]}` : null;
}

// ---------- 查表 ----------

type Placed = { x: number; y: number; stone: Stone };
/** 书里相对黑 1 的坐标 → 棋盘坐标 */
export type BookMapper = (x: number, y: number) => Point;

const T8: ((x: number, y: number) => [number, number])[] = [
  (x, y) => [x, y],
  (x, y) => [-y, x],
  (x, y) => [-x, -y],
  (x, y) => [y, -x],
  (x, y) => [-x, y],
  (x, y) => [x, -y],
  (x, y) => [y, x],
  (x, y) => [-y, -x],
];

/**
 * 书里的这几颗子（黑白交替，第一颗是黑 1）在棋盘上对得上的所有摆法。
 * firstOnly：书里的黑 1 只对棋盘上的第 1 手。像寒星那样三子一线时，以黑 3 为原点也对得上，
 * 但书里黑 1 在天元，两种摆法是不同的局面（白 4 的变例也不同），所以先只认第 1 手。
 */
function fits(book: [number, number][], actual: readonly Placed[], firstOnly: boolean): BookMapper[] {
  if (book.length !== actual.length) return [];
  const have = new Map(actual.map((m) => [`${m.x},${m.y}`, m.stone]));
  const out: BookMapper[] = [];
  for (const a of firstOnly ? actual.slice(0, 1) : actual) {
    if (a.stone !== 'black') continue;
    for (const t of T8) {
      const map: BookMapper = (x, y) => {
        const [tx, ty] = t(x, y);
        return { x: a.x + tx, y: a.y + ty };
      };
      if (book.every(([x, y], i) => {
        const p = map(x, y);
        return have.get(`${p.x},${p.y}`) === (i % 2 === 0 ? 'black' : 'white');
      })) out.push(map);
    }
  }
  return out;
}

const fourOf = (o: BookOpening, v: BookVariant): [number, number][] => [...o.stones, v.w4];

export interface BookHit {
  opening: BookOpening;
  /** 下到第 4 手、白 4 在书里时有 */
  variant?: BookVariant;
  /** 第 5 手在书里时有 */
  point?: BookPoint;
  /** 第 5 手已下，但书里没有这个点 */
  offBook?: boolean;
  /** 书里坐标 → 棋盘坐标（已对上前 3 或 4 手） */
  maps: BookMapper[];
}

/** 前 3～5 手在书里的位置。只看前 5 手；不是 26 种开局之一返回 null */
export function lookupOpeningBook(book: OpeningBook, moves: readonly Placed[]): BookHit | null {
  if (moves.length < 3) return null;
  return find(book, moves, true) ?? find(book, moves, false);
}

function find(book: OpeningBook, moves: readonly Placed[], firstOnly: boolean): BookHit | null {
  const three = moves.slice(0, 3);
  for (const opening of book.openings) {
    const maps3 = fits(opening.stones, three, firstOnly);
    if (!maps3.length) continue;
    if (moves.length === 3) return { opening, maps: maps3 };
    const four = moves.slice(0, 4);
    // 先在这个开局里找；同一个四子局面也可能记在别的开局名下（白 2、白 4 互换）
    const order = [opening, ...book.openings.filter((o) => o !== opening)];
    for (const o of order) {
      for (const variant of o.variants) {
        const maps = fits(fourOf(o, variant), four, firstOnly);
        if (!maps.length) continue;
        const hit: BookHit = { opening: o, variant, maps };
        if (moves.length < 5) return hit;
        const fifth = moves[4]!;
        for (const map of maps) {
          const point = variant.points.find((p) => {
            const q = map(p.x, p.y);
            return q.x === fifth.x && q.y === fifth.y;
          });
          if (point) return { ...hit, point };
        }
        return { ...hit, offBook: true };
      }
    }
    // 白 4 不在书里：以第 1 手为原点没找到时，换个原点再试一遍；都没有就只认开局
    return firstOnly ? null : { opening, maps: maps3 };
  }
  return null;
}

// ---------- 统计和文字 ----------

const PLAIN: Record<BookVerdict, string> = { win: '黑胜', balance: '平衡', lose: '黑败', unknown: '未定' };
const PLAIN_COLOR: Record<BookVerdict, string> = { win: '#1e7d3c', balance: '#8a8578', lose: '#c0362c', unknown: '#c9c9c9' };

/** 打点是哪种结论；后台没有这种的，照原词显示，颜色跟大类 */
export function gradeOf(p: Pick<BookPoint, 'verdict' | 'grade'>, grades: readonly OpeningGrade[]): OpeningGrade {
  const key = p.grade ?? PLAIN[p.verdict];
  return grades.find((g) => g.key === key) ?? { key, name: key, color: PLAIN_COLOR[p.verdict], side: p.verdict };
}

/** 每种结论几个，按 grades 的顺序，没有的不列 */
export function countGrades(points: readonly Pick<BookPoint, 'verdict' | 'grade'>[], grades: readonly OpeningGrade[]): { grade: OpeningGrade; n: number }[] {
  const out = new Map<string, { grade: OpeningGrade; n: number }>();
  for (const p of points) {
    const grade = gradeOf(p, grades);
    const e = out.get(grade.key);
    if (e) e.n++;
    else out.set(grade.key, { grade, n: 1 });
  }
  const order = (g: OpeningGrade) => (grades.findIndex((x) => x.key === g.key) + 1 || grades.length + 1);
  return [...out.values()].sort((a, b) => order(a.grade) - order(b.grade));
}

/** 「1–6 打黑胜，7 打偏黑，8 打偏白」；带 ′ 的补充打点不写 */
export function ranksText(points: readonly BookPoint[], grades: readonly OpeningGrade[]): string {
  const parts: { from: number; to: number; name: string }[] = [];
  for (const p of points.filter((x) => !x.prime && x.rank > 0).sort((a, b) => a.rank - b.rank)) {
    const name = gradeOf(p, grades).name;
    const last = parts.at(-1);
    if (last && last.name === name) last.to = p.rank;
    else parts.push({ from: p.rank, to: p.rank, name });
  }
  return parts.map((x) => `${x.from === x.to ? x.from : `${x.from}–${x.to}`} 打${x.name}`).join('，');
}

/** 对黑最不利的白 4：打点从好到坏排，先比第一好的，一样再比第二好的 */
export function hardestFour(o: BookOpening, grades: readonly OpeningGrade[]): BookVariant | null {
  const middle = grades.findIndex((g) => g.side === 'balance');
  const level = (p: BookPoint) => {
    const g = gradeOf(p, grades);
    return g.side === 'unknown' ? middle : grades.findIndex((x) => x.key === g.key);
  };
  const lists = o.variants.map((v) => ({ v, levels: v.points.filter((p) => !p.prime).map(level).sort((a, b) => a - b) }));
  lists.sort((a, b) => {
    for (let i = 0; i < Math.max(a.levels.length, b.levels.length); i++) {
      const d = (b.levels[i] ?? 999) - (a.levels[i] ?? 999);
      if (d) return d;
    }
    return 0;
  });
  return lists[0]?.v ?? null;
}

/** 「第 7 打 · 偏黑」，存疑的加「（存疑）」 */
export function pointText(p: BookPoint, grades: readonly OpeningGrade[]): string {
  return `第 ${p.rank}${p.prime ? '′' : ''} 打 · ${gradeOf(p, grades).name}${p.uncertain ? '（存疑）' : ''}`;
}

// ---------- 机器人：按书走开局 ----------

/** 对黑方的分：黑胜 1、平衡和未定 0.5、黑败 0 */
const SCORE: Record<BookVerdict, number> = { win: 1, balance: 0.5, lose: 0, unknown: 0.5 };
const CENTER = (BOARD_SIZE - 1) / 2;
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

type Ranked = { p: Point; score: number; rank: number; prime: boolean };

/** 这个变例的打点落到棋盘上：去掉占了的、出界的、和前面对称重复的；对黑最好的在前 */
function rankedPoints(moves: readonly Point[], map: BookMapper, v: BookVariant): Ranked[] {
  const list = v.points
    .map((pt) => ({ p: map(pt.x, pt.y), score: SCORE[pt.verdict], rank: pt.rank, prime: pt.prime }))
    .filter((r) => inBoard(r.p.x, r.p.y) && !moves.some((m) => same(m, r.p)))
    .sort((a, b) => b.score - a.score || a.rank - b.rank || Number(a.prime) - Number(b.prime));
  const out: Ranked[] = [];
  for (const r of list) if (!out.some((o) => same(o.p, r.p)) && !hasSymmetricPair(moves, [...out.map((o) => o.p), r.p])) out.push(r);
  return out;
}

/** 黑方打 n 个点、白方挑最差的：黑方能拿到的分（书里的点不够 n 个时按黑败算） */
function valueWith(points: readonly Ranked[], n: number): number {
  return points[n - 1]?.score ?? 0;
}

/**
 * 挑“平衡”时用的软分：第 n 和第 n+1 个点的平均。书里的结论非胜即负的多，硬分几乎只有 0 和 1；
 * 软分在“再多打一个点黑方就从胜变负”的地方接近 0.5，也就是双方最有得争的地方。
 */
function softWith(points: readonly Ranked[], n: number): number {
  return (valueWith(points, n) + valueWith(points, n + 1)) / 2;
}

/**
 * 摆好前三手后黑方打 n 个点时的分（counts 里每个 n 一个）。
 * hard：白方挑对黑最不利的白 4 变例（交换、执白时用）；soft：各变例软分的平均（摆开局挑平衡时用）。
 */
function openingValues(moves3: Point[], map: BookMapper, o: BookOpening, counts: readonly number[]): { hard: number; soft: number }[] {
  const lists = o.variants.map((v) => rankedPoints([...moves3, map(v.w4[0], v.w4[1])], map, v));
  return counts.map((n) => ({ hard: Math.min(...lists.map((r) => valueWith(r, n))), soft: lists.reduce((a, r) => a + softWith(r, n), 0) / lists.length }));
}

/** 黑方会打几个点（索索夫第 4 手才声明，按中间值估） */
function expectedOffers(s: OpeningState): number {
  switch (s.id) {
    case 'rif':
      return 2;
    case 'yamaguchi':
      return s.count ?? 1;
    case 'soosorv8':
      return s.count ?? 4;
    case 'taraguchi10':
      return 10;
    default:
      return 1;
  }
}

/** 机器人自己声明打点数时最多报几个：报太多真人要摆很久 */
const BOT_MAX_DECLARE = 5;
const countRange = ([lo, hi]: [number, number]): number[] => Array.from({ length: Math.max(1, Math.min(hi, BOT_MAX_DECLARE) - lo + 1) }, (_, i) => lo + i);

/**
 * 预留扩展口子：后续导入的棋谱 / 精确路线。
 * 若传入，会在默认漱星阁打点查表之前优先匹配当前开局状态。
 */
export interface OpeningLineOverride {
  /** 仅匹配指定开局规则；不填表示所有有禁手开局规则通用 */
  openingId?: OpeningState['id'];
  /** 返回 OpeningAction 则优先采用；返回 null 继续走默认打点平衡策略 */
  resolve(state: OpeningState, rule: RuleId, hit: BookHit | null): OpeningAction | null;
}

export interface BookBotOptions {
  book: OpeningBook;
  /** true：严格按书（中等及以上）；false：在平衡点里随便挑，尽量不走死棋 */
  strict: boolean;
  /** 可选：外部棋谱/精确路线覆盖钩子（预留给后续投喂棋谱） */
  overrides?: readonly OpeningLineOverride[];
  rand?: () => number;
}

/**
 * 塔拉山口 10 第 4 手后（黑 5 前）的局势检查：
 * 若 9×9 内没有平衡点，且前 10 打里依然全部偏黑（下哪都是黑优、自己下必被换），
 * 则应当把黑 5 交由对方下，等对方下完黑 5 后再按第 5 手价值决定是否换回。
 */
function taraguchiNoBalanceAtMove5(moves4: readonly Point[], map: BookMapper, variant: BookVariant, maxOffers: number): { hasBalancedSingle: boolean; allWinningEvenAtMax: boolean } {
  const ranked = rankedPoints(moves4, map, variant);
  const hasBalancedSingle = ranked.some((r) => r.score === 0.5 && inCenterSquare(r.p, 9));
  const allWinningEvenAtMax = valueWith(ranked, maxOffers) > 0.5;
  return { hasBalancedSingle, allWinningEvenAtMax };
}

/**
 * 机器人的开局操作，按书来：交换看胜负统计、打点挑对黑最好的、选点挑对黑最差的、摆开局挑最平衡的。
 * 书里查不到（或这一步书帮不上）返回 null，交给 autoOpeningAction。只用于有禁手。
 */
export function bookOpeningAction(s: OpeningState, rule: RuleId, opts: BookBotOptions): OpeningAction | null {
  if (rule !== 'renju') return null;
  const step = openingStep(s);
  if (!step) return null;
  const { book, strict, overrides } = opts;
  const rand = opts.rand ?? Math.random;
  const placed: Placed[] = s.moves.map((m, i) => ({ x: m.x, y: m.y, stone: i % 2 === 0 ? 'black' : 'white' }));
  const hit = lookupOpeningBook(book, placed);

  // 预留扩展口子：若后续导入了更精确的棋谱路线，优先采用
  if (overrides?.length) {
    for (const ov of overrides) {
      if (ov.openingId && ov.openingId !== s.id) continue;
      const custom = ov.resolve(s, rule, hit);
      if (custom) return custom;
    }
  }

  const err = () => !strict && rand() < 0.25;
  const pickOne = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  /** 分最接近 0.5 的前三个里随便挑一个（每局不总是同一个开局） */
  const mostBalanced = <T>(list: { item: T; value: number }[]): T | null => {
    if (!list.length) return null;
    const sorted = [...list].sort((a, b) => Math.abs(a.value - 0.5) - Math.abs(b.value - 0.5));
    return pickOne(sorted.slice(0, 3)).item;
  };

  /** 现在执黑的一方能拿到的分；书帮不上返回 null */
  const blackValue = (): number | null => {
    if (!hit) return null;
    const n = expectedOffers(s);
    if (s.moves.length === 3) return openingValues(s.moves, hit.maps[0]!, hit.opening, [n])[0]!.hard;
    if (s.moves.length === 4 && hit.variant) return valueWith(rankedPoints(s.moves, hit.maps[0]!, hit.variant), n);
    if (s.moves.length === 5 && hit.point) return SCORE[hit.point.verdict];
    return null;
  };

  switch (step.kind) {
    case 'color': {
      // 塔拉山口 10（白 4 后、黑 5 前）：若 9×9 无平衡点且 10 打内仍然全是黑优，
      // 自己执黑下会被对手交换，此时应交给对方执黑下黑 5，对方下完黑 5 后再看情况换回保住优势。
      if (s.id === 'taraguchi10' && s.moves.length === 4 && hit?.variant) {
        const { hasBalancedSingle, allWinningEvenAtMax } = taraguchiNoBalanceAtMove5(s.moves, hit.maps[0]!, hit.variant, 10);
        if (!hasBalancedSingle && allWinningEvenAtMax) {
          let want: Stone = 'white';
          if (err()) want = 'black';
          return { type: 'color', stone: want };
        }
      }
      const v = blackValue();
      if (v === null) return null;
      const mine: Stone = s.blackTeam === step.team ? 'black' : 'white';
      let want: Stone = v > 0.5 ? 'black' : v < 0.5 ? 'white' : mine;
      if (err()) want = want === 'black' ? 'white' : 'black';
      return { type: 'color', stone: want };
    }
    case 'swap2': {
      if (!hit || s.moves.length !== 3) return null;
      const map = hit.maps[0]!;
      // 执白就自己下白 4：挑对黑最不利的变例
      const options = hit.opening.variants.map((variant) => ({ variant, value: valueWith(rankedPoints([...s.moves, map(variant.w4[0], variant.w4[1])], map, variant), 1) }));
      const worst = options.reduce((a, b) => (b.value < a.value ? b : a));
      let white = worst.value < 0.5;
      if (err()) white = !white;
      const w4 = map(worst.variant.w4[0], worst.variant.w4[1]);
      return white && inBoard(w4.x, w4.y) ? { type: 'swap2', choice: 'white', points: [w4] } : { type: 'swap2', choice: 'black' };
    }
    case 'place': {
      // 摆前三手（RIF、山口、索索夫、一手交换、Swap2）：挑一个对方换不换都差不多的开局
      if (step.count === 3 && s.moves.length === 0) {
        const counts = step.needCount ? countRange(step.needCount) : [expectedOffers(s)];
        const at = (x: number, y: number): Point => ({ x: CENTER + x, y: CENTER + y });
        const options = book.openings.flatMap((o) => {
          const moves3 = o.stones.map(([x, y]) => at(x, y));
          const values = openingValues(moves3, at, o, counts);
          return counts.map((n, i) => ({ item: { o, n }, value: values[i]!.soft }));
        });
        const choice = strict ? mostBalanced(options) : { o: pickOne(book.openings), n: step.needCount ? step.needCount[0] + Math.floor(rand() * 3) : 0 };
        if (!choice) return null;
        const t = pickOne(T8);
        const points = choice.o.stones.map(([x, y]) => {
          const [tx, ty] = t(x, y);
          return at(tx, ty);
        });
        if (!points.every((p, i) => step.area[i] === undefined || inCenterSquare(p, step.area[i]!))) return null;
        return step.needCount ? { type: 'place', points, count: Math.min(step.needCount[1], Math.max(step.needCount[0], choice.n)) } : { type: 'place', points };
      }
      // 白 4
      if (step.count === 1 && s.moves.length === 3 && hit) {
        const map = hit.maps[0]!;
        const area = step.area[0];
        const options = hit.opening.variants
          .map((variant) => ({ variant, w4: map(variant.w4[0], variant.w4[1]) }))
          .filter((o) => inBoard(o.w4.x, o.w4.y) && (area === undefined || inCenterSquare(o.w4, area)));
        if (!options.length) return null;
        const ranked = (o: (typeof options)[number]) => rankedPoints([...s.moves, o.w4], map, o.variant);
        // 下完白 4 对方还能交换（索索夫、塔拉山口）：要平衡；索索夫同时声明打点数
        if (step.needCount || s.id === 'taraguchi10') {
          const counts = step.needCount ? countRange(step.needCount) : [expectedOffers(s)];
          const all = options.flatMap((o) => {
            const r = ranked(o);
            return counts.map((n) => ({ item: { o, n }, value: softWith(r, n) }));
          });
          const choice = strict ? mostBalanced(all) : { o: pickOne(options), n: counts[Math.floor(rand() * counts.length)]! };
          if (!choice) return null;
          return step.needCount ? { type: 'place', points: [choice.o.w4], count: choice.n } : { type: 'place', points: [choice.o.w4] };
        }
        // 下完就轮到黑方打点（RIF、山口）：挑对黑最不利的
        const n = expectedOffers(s);
        const scored = options.map((o) => ({ o, value: valueWith(ranked(o), n) }));
        const worst = Math.min(...scored.map((x) => x.value));
        const pick = strict ? pickOne(scored.filter((x) => x.value === worst)).o : pickOne(options);
        return { type: 'place', points: [pick.w4] };
      }
      return null;
    }
    case 'offer': {
      if (!hit?.variant || s.moves.length !== 4) return null;
      const ranked = rankedPoints(s.moves, hit.maps[0]!, hit.variant);
      const [lo, hi] = [step.counts[0]!, step.counts[step.counts.length - 1]!];
      let n = lo;
      // 塔拉山口：书里 10 个点打完黑方占优就打 10 个；不然在 9×9 里下一手平衡的（之后对方可交换）
      if (step.singleArea !== undefined) {
        const single = ranked.filter((r) => r.score === 0.5 && inCenterSquare(r.p, step.singleArea!));
        if (valueWith(ranked, hi) > 0.5 || !single.length) n = hi;
        else return { type: 'offer', points: [(strict ? single[0]! : pickOne(single)).p] };
      }
      let chosen: Point[];
      if (strict) chosen = ranked.slice(0, n).map((r) => r.p);
      else {
        // 先在平衡点里挑，不够再补黑胜点，最后才用黑败点（尽量不走死棋）
        const shuffle = <T>(a: T[]) => a.map((x) => ({ x, k: rand() })).sort((a, b) => a.k - b.k).map((o) => o.x);
        const balanced = shuffle(ranked.filter((r) => r.score === 0.5));
        const winning = shuffle(ranked.filter((r) => r.score > 0.5));
        const losing = shuffle(ranked.filter((r) => r.score === 0));
        chosen = [...balanced, ...winning, ...losing].slice(0, n).map((r) => r.p);
      }
      // 书里的点不够：在中心附近补不对称的点
      for (let d = 1; chosen.length < n && d < BOARD_SIZE; d++) {
        for (let y = CENTER - d; y <= CENTER + d && chosen.length < n; y++) {
          for (let x = CENTER - d; x <= CENTER + d && chosen.length < n; x++) {
            const p = { x, y };
            if (!inBoard(x, y) || s.moves.some((m) => same(m, p)) || chosen.some((c) => same(c, p))) continue;
            if (!hasSymmetricPair(s.moves, [...chosen, p])) chosen.push(p);
          }
        }
      }
      return chosen.length === n ? { type: 'offer', points: chosen } : null;
    }
    case 'pick': {
      if (!hit?.variant || s.moves.length !== 4 || !step.offers.length) return null;
      const ranked = hit.variant.points.flatMap((pt) => hit.maps.map((map) => ({ p: map(pt.x, pt.y), score: SCORE[pt.verdict], rank: pt.rank })));
      // 书里没有的点按平衡算，序号排最后
      const scored = step.offers.map((p) => ranked.filter((r) => same(r.p, p)).sort((a, b) => a.score - b.score)[0] ?? { p, score: 0.5, rank: Infinity });
      if (err()) return { type: 'pick', point: pickOne(step.offers) };
      const worst = scored.reduce((a, b) => (b.score < a.score || (b.score === a.score && b.rank > a.rank) ? b : a));
      return { type: 'pick', point: worst.p };
    }
  }
}
