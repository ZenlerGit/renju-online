/** 闯关地图的数据：题怎么分章、打开停在哪一题、上次做到哪。画面在 Tower.tsx、Trail.tsx */

/** 一章几题 */
export const CHAPTER_SIZE = 20;

/** 一串题：VCF 的一级，或者 VCT 的一个题集 */
export interface PuzzleSet {
  key: string;
  /** VCT 的题集名；VCF 一级只有一串，不写 */
  name: string;
  ids: string[];
}

export interface Chapter {
  set: PuzzleSet;
  /** 这一串里的第几章，从 1 起 */
  no: number;
  /** 这一章第一题在这一串里的位置，从 0 起 */
  from: number;
  ids: string[];
}

export function chaptersOf(sets: PuzzleSet[]): Chapter[] {
  return sets.flatMap((set) => {
    const out: Chapter[] = [];
    for (let from = 0; from < set.ids.length; from += CHAPTER_SIZE) out.push({ set, no: from / CHAPTER_SIZE + 1, from, ids: set.ids.slice(from, from + CHAPTER_SIZE) });
    return out;
  });
}

/** 该做哪一题：上次打开的那题，做对了就是它后面第一道没做对的；没打开过就是第一道没做对的；都做对了返回 null */
export function resumeAt(ids: string[], solved: ReadonlySet<string>, last?: string): string | null {
  const at = Math.max(0, last ? ids.indexOf(last) : 0);
  return ids.slice(at).find((id) => !solved.has(id)) ?? ids.find((id) => !solved.has(id)) ?? null;
}

export const countSolved = (ids: string[], solved: ReadonlySet<string>): number => ids.reduce((n, id) => n + Number(solved.has(id)), 0);

const DIGITS = ['', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
/** 层号的大写字：1 → 壹，12 → 拾贰，20 → 贰拾 */
export function floorName(n: number): string {
  const tens = Math.floor(n / 10);
  return (tens ? `${tens > 1 ? DIGITS[tens] : ''}拾` : '') + DIGITS[n % 10];
}

/** 塔上写的手数：从等级说明里取第一个「几手」，没有就不写 */
export function shortMoves(label: string): string {
  const m = label.match(/(\d+)\s*手(以上)?/);
  return m ? `${m[1]} 手${m[2] ? '+' : ''}` : '';
}

export type MapKind = 'vcf' | 'vct';
const KEY = 'renju.puzzleMap';

/** 记在这台设备上：每座塔上次进的层（vcf、vct），每层上次打开的题（vcf-3、vct-三手胜） */
function readPlaces(): Record<string, string> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string> | null) ?? {};
  } catch {
    return {};
  }
}
export const lastFloor = (kind: MapKind): string | undefined => readPlaces()[kind];
export const lastPuzzle = (kind: MapKind, floor: string): string | undefined => readPlaces()[`${kind}-${floor}`];
export function rememberPuzzle(kind: MapKind, floor: string, id: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readPlaces(), [kind]: floor, [`${kind}-${floor}`]: id }));
  } catch {
    /* 存不了就下次从头找没做对的 */
  }
}

let lit: string | null = null;
/** 刚做对的题：回到地图时播一次点灯笼 */
export function setJustLit(id: string): void {
  lit = id;
}
export function takeJustLit(): string | null {
  const id = lit;
  lit = null;
  return id;
}
