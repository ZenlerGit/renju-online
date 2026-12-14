import type { Stone } from './board.ts';

export type OpeningPatternStone = [number, number, Stone];
export interface OpeningLabel {
  id: string;
  kind: 'standard' | 'custom';
  name: string;
  intro: string;
  enabled: boolean;
  /** 相对第一手的棋子坐标；匹配时自动忽略平移并检查旋转、镜像。 */
  pattern: OpeningPatternStone[];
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

function transforms(x: number, y: number): [number, number][] {
  return [[x, y], [-y, x], [-x, -y], [y, -x], [-x, y], [x, -y], [y, x], [-y, -x]];
}

/** 按前 3 手匹配开局；形状支持 8 种对称，也可平移到棋盘任意位置。 */
export function matchOpeningLabel(moves: readonly { x: number; y: number; stone: Stone }[], labels: readonly OpeningLabel[]): OpeningLabel | null {
  if (moves.length < 3) return null;
  const first = moves[0]!;
  const actual = moves.slice(0, 3).map((m) => ({ x: m.x - first.x, y: m.y - first.y, stone: m.stone }));
  for (const label of labels) {
    if (!label.enabled || label.pattern.length !== 3) continue;
    for (let t = 0; t < 8; t++) {
      const expected = label.pattern.map(([x, y, stone]) => {
        const [tx, ty] = transforms(x, y)[t]!;
        return { x: tx, y: ty, stone };
      });
      if (actual.every((m) => expected.some((p) => p.x === m.x && p.y === m.y && p.stone === m.stone))) return label;
    }
  }
  return null;
}
