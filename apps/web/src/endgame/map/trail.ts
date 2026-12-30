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

/** 该做哪一题：一串题按顺序做，第一道没做对的；都做对了是 -1 */
export const nextUp = (ids: string[], solved: ReadonlySet<string>): number => ids.findIndex((id) => !solved.has(id));

/** 第 i 题能不能打开：做对过的都能，没做对的只能打开该做的那题。不能时返回要先做的是第几题（从 1 起） */
export function mustDoFirst(ids: string[], solved: ReadonlySet<string>, i: number): number | null {
  const at = nextUp(ids, solved);
  return solved.has(ids[i]!) || i <= at ? null : at + 1;
}

/** 点了还不能做的题时的提示；here：现在就在第几题 */
export const lockedTip = (no: number, here?: number) => ({ title: no === here ? '先做对这一题' : `先做第 ${no} 题`, text: '做对了才能往后' });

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
  opened = id;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readPlaces(), [kind]: floor, [`${kind}-${floor}`]: id }));
  } catch {
    /* 存不了就下次从头找没做对的 */
  }
}

let opened: string | null = null;
/** 刚从哪道题退出来：地图停在它那里 */
export function takeOpened(): string | null {
  const id = opened;
  opened = null;
  return id;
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
