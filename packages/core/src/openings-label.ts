import type { Stone } from './board.ts';

export type OpeningPatternStone = [number, number, Stone];
export interface OpeningLabel {
  id: string;
  kind: 'standard' | 'custom';
  name: string;
  intro: string;
  enabled: boolean;
  /** 按落子顺序、相对第一手的棋子坐标（第一手是原点黑棋）；3–8 手。匹配时检查 8 种旋转和镜像。 */
  pattern: OpeningPatternStone[];
  /** true：第一手在棋盘任何位置都算；默认 false（第一手必须在天元） */
  anywhere?: boolean;
}

const direct = [
  ['寒星', 0, -2], ['溪月', 1, -2], ['疏星', 2, -2], ['花月', 1, -1], ['残月', 2, -1], ['雨月', 1, 0], ['金星', 2, 0],
  ['松月', 0, 1], ['丘月', 1, 1], ['新月', 2, 1], ['瑞星', 0, 2], ['山月', 1, 2], ['游星', 2, 2],
] as const;
const indirect = [
  ['长星', 1, -1, 2, -2], ['峡月', 1, -1, 2, -1], ['恒星', 1, -1, 2, 0], ['水月', 1, -1, 2, 1], ['流星', 1, -1, 2, 2],
  ['云月', 1, -1, 1, 0], ['浦月', 1, -1, 1, 1], ['岚月', 1, -1, 1, 2], ['银月', 1, -1, 0, 1], ['明星', 1, -1, 0, 2],
  ['斜月', 1, -1, -1, 1], ['名月', 1, -1, -1, 2], ['彗星', 1, -1, -2, 2],
] as const;

/** 26 种标准开局（直指 13 种、间接 13 种），以第一手为原点。 */
export const STANDARD_OPENING_LABELS: OpeningLabel[] = [
  ...direct.map(([name, x, y], i) => ({ id: `direct-${i + 1}`, kind: 'standard' as const, name, intro: `直指开局（${i + 1}）。黑方第一手为中心，白方第二手在相邻点。`, enabled: true, pattern: [[0, 0, 'black'], [0, -1, 'white'], [x, y, 'black']] as OpeningPatternStone[] })),
  ...indirect.map(([name, wx, wy, bx, by], i) => ({ id: `indirect-${i + 1}`, kind: 'standard' as const, name, intro: `间接开局（${i + 1}）。黑方第一手为中心，按前三手形状识别。`, enabled: true, pattern: [[0, 0, 'black'], [wx, wy, 'white'], [bx, by, 'black']] as OpeningPatternStone[] })),
];

export const OPENING_PATTERN_MIN = 3;
export const OPENING_PATTERN_MAX = 8;
const CENTER = 7;

function transforms(x: number, y: number): [number, number][] {
  return [[x, y], [-y, x], [-x, -y], [y, -x], [-x, y], [x, -y], [y, x], [-y, -x]];
}

function matches(moves: readonly { x: number; y: number; stone: Stone }[], label: OpeningLabel): boolean {
  const n = label.pattern.length;
  if (n < OPENING_PATTERN_MIN || moves.length < n) return false;
  const first = moves[0]!;
  if (!label.anywhere && (first.x !== CENTER || first.y !== CENTER)) return false;
  const actual = new Set(moves.slice(0, n).map((m) => `${m.x - first.x},${m.y - first.y},${m.stone}`));
  for (let t = 0; t < 8; t++) {
    if (label.pattern.every(([x, y, stone]) => {
      const [tx, ty] = transforms(x, y)[t]!;
      return actual.has(`${tx},${ty},${stone}`);
    })) return true;
  }
  return false;
}

/**
 * 开局名：看前几手的形状（不管落子先后、8 种旋转镜像都算）。
 * 多条都对得上时取手数最多的那条（比如自定义的 5 手妖刀优先于它前 3 手的标准开局）。
 */
export function matchOpeningLabel(moves: readonly { x: number; y: number; stone: Stone }[], labels: readonly OpeningLabel[]): OpeningLabel | null {
  let best: OpeningLabel | null = null;
  for (const label of labels) {
    if (!label.enabled) continue;
    if (best && label.pattern.length <= best.pattern.length) continue;
    if (matches(moves, label)) best = label;
  }
  return best;
}
