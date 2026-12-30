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
  /** 标准开局：点开角标时显示漱星阁开局知识库（白 4 变例、第 5 手打点的胜负统计）；只在有禁手对局里显示 */
  book?: boolean;
  /** 可选：自定义第 4 手变例的显示名称（键为原书变例名，值为自定义显示名） */
  variantNames?: Record<string, string>;
}

const direct = [
  ['寒星', 0, -2, '直指 1 号（D1）。黑 3 落在白 2 正外侧，三颗子排成一条直线，黑 3 把白 2 夹在中间。'],
  ['溪月', 1, -2, '直指 2 号（D2）。黑 3 斜贴在白 2 外侧，压住白 2 的一角。'],
  ['疏星', 2, -2, '直指 3 号（D3）。黑 3 离黑 1 较远，与黑 1 在同一斜线上隔一格，子力“稀疏”。'],
  ['花月', 1, -1, '直指 4 号（D4）。黑 3 同时斜贴黑 1、紧贴白 2，三子成直角，非常紧凑。'],
  ['残月', 2, -1, '直指 5 号（D5）。黑 3 在白 2 同一横线上隔一格，从侧面牵制白 2。'],
  ['雨月', 1, 0, '直指 6 号（D6）。黑 3 紧贴在黑 1 旁边，与白 2 斜对。'],
  ['金星', 2, 0, '直指 7 号（D7）。黑 3 在黑 1 同一横线上隔一格，形成“跳二”。'],
  ['松月', 0, 1, '直指 8 号（D8）。黑 3 贴在黑 1 背后（白 2 的反方向），黑白三子成一条直线。'],
  ['丘月', 1, 1, '直指 9 号（D9）。黑 3 斜贴在黑 1 背后一侧，避开白 2。'],
  ['新月', 2, 1, '直指 10 号（D10）。黑 3 在黑 1 背后的“马步”位置，离白 2 较远。'],
  ['瑞星', 0, 2, '直指 11 号（D11）。黑 3 在黑 1 背后隔一格，与黑 1、白 2 在同一直线上。'],
  ['山月', 1, 2, '直指 12 号（D12）。黑 3 在黑 1 背后较远的“马步”位置。'],
  ['游星', 2, 2, '直指 13 号（D13）。黑 3 在黑 1 背后斜线隔一格，离白 2 最远，几乎帮不上黑 1。'],
] as const;
const indirect = [
  ['长星', 1, -1, 2, -2, '斜指 1 号（I1）。黑 3 落在白 2 外侧的斜线延长线上，三子排成一条斜线。'],
  ['峡月', 1, -1, 2, -1, '斜指 2 号（I2）。黑 3 紧贴在白 2 旁边、远离黑 1 的一侧，把白 2 夹在两颗黑子之间的斜角上。'],
  ['恒星', 1, -1, 2, 0, '斜指 3 号（I3）。黑 3 在黑 1 同一横线上隔一格，同时斜贴白 2。'],
  ['水月', 1, -1, 2, 1, '斜指 4 号（I4）。黑 3 在黑 1 侧下方的“马步”位置，和白 2 隔开一路。'],
  ['流星', 1, -1, 2, 2, '斜指 5 号（I5）。黑 3 在黑 1 另一条斜线上隔一格，远离白 2，像流星划过。'],
  ['云月', 1, -1, 1, 0, '斜指 6 号（I6）。黑 3 紧贴黑 1，又正好在白 2 下方，三子成直角。'],
  ['浦月', 1, -1, 1, 1, '斜指 7 号（I7）。黑 3 斜贴黑 1，和白 2 一上一下对称地分在黑 1 同一侧，黑子把中心包住。'],
  ['岚月', 1, -1, 1, 2, '斜指 8 号（I8）。黑 3 在黑 1 背后的“马步”位置，与白 2 方向相反。'],
  ['银月', 1, -1, 0, 1, '斜指 9 号（I9）。黑 3 紧贴在黑 1 正下方，背向白 2。'],
  ['明星', 1, -1, 0, 2, '斜指 10 号（I10）。黑 3 在黑 1 下方隔一格，形成“跳二”。'],
  ['斜月', 1, -1, -1, 1, '斜指 11 号（I11）。黑 3 斜贴在黑 1 另一侧，黑 3、黑 1、白 2 成一条斜线。'],
  ['名月', 1, -1, -1, 2, '斜指 12 号（I12）。黑 3 在黑 1 斜后方的“马步”位置，远离白 2。'],
  ['彗星', 1, -1, -2, 2, '斜指 13 号（I13）。黑 3 在黑 1 背后斜线隔一格，与白 2 同在一条斜线的两端，离得最远。'],
] as const;

/** 旧版本放在介绍里的占位文字：读到时换成现在的默认介绍 */
export const PLACEHOLDER_OPENING_INTRO = /^(直指|间接)开局（\d+）。黑方第一手为中心/;
/** 第 4 版以前的默认介绍，棋形后面带一句胜负评价和说明；现在胜负由开局库算，原样没改过的读入时去掉 */
const OLD_VERDICTS = new Set([
  '看似松散，理论上已证明黑必胜。',
  '黑方发展空间大，理论上黑必胜。',
  '黑方难以配合，白方偏优。',
  '与浦月并称最强开局，理论上黑必胜，正式比赛常要求先交换。',
  '黑方优势。',
  '两颗黑子连在一起，攻势直接，理论上黑必胜。',
  '理论上黑必胜。',
  '黑方稍优。',
  '理论上黑必胜，但变化复杂。',
  '双方大致均衡。',
  '直指里黑方最差的一种，理论上白必胜。',
  '黑方子力分散，白方优势。',
  '白方优势。',
  '与花月并称最强开局，理论上黑必胜，比赛常要求先交换。',
  '斜指里黑方最差的一种，理论上白必胜。',
]);
const OLD_NOTE = '（胜负评价指有禁手连珠的理论结论；实战多用交换、打点规则平衡，无禁手时黑方更强。）';
export function dropOldVerdict(intro: string, now: string): string {
  if (!intro.startsWith(now) || !intro.endsWith(OLD_NOTE)) return intro;
  return OLD_VERDICTS.has(intro.slice(now.length, -OLD_NOTE.length)) ? now : intro;
}

/** 26 种标准开局（直指 13 种、斜指 13 种），以第一手为原点。白 2 在黑 1 上方（直指）或右上（斜指）。 */
export const STANDARD_OPENING_LABELS: OpeningLabel[] = [
  ...direct.map(([name, x, y, intro], i) => ({ id: `direct-${i + 1}`, kind: 'standard' as const, name, intro, enabled: true, anywhere: true, book: true, pattern: [[0, 0, 'black'], [0, -1, 'white'], [x, y, 'black']] as OpeningPatternStone[] })),
  ...indirect.map(([name, wx, wy, bx, by, intro], i) => ({ id: `indirect-${i + 1}`, kind: 'standard' as const, name, intro, enabled: true, anywhere: true, book: true, pattern: [[0, 0, 'black'], [wx, wy, 'white'], [bx, by, 'black']] as OpeningPatternStone[] })),
];

const YAODAO_HISTORY = '“妖刀”是 26 种标准开局以外开局的统称，名字借自日本传说中的妖刀“村正”。1996 年北京“民族团结杯”上首次出现，黑 3 下在离黑 1 三路远的地方。1998 年世界青少年赛上中国选手用它速胜欧洲选手，引起争议，此后国际连珠联盟规定正式比赛只能用 26 种开局，妖刀从此主要在网上对局流行。';
/** 四种较有研究价值的妖刀（直指、斜指各两种），黑 3 离黑 1 三路，超出标准开局的 5×5 范围。默认作为自定义开局放进后台，可改可删。 */
export const YAODAO_OPENING_LABELS: OpeningLabel[] = [
  { id: 'yaodao-d1', kind: 'custom', name: '妖刀', intro: '直指妖刀之一：白 2 贴在黑 1 正上方，黑 3 落在白 2 外侧再隔一格的同一直线上。' + YAODAO_HISTORY + '黑 1、黑 3 距离远，多数情况下白方可以占优。', enabled: true, pattern: [[0, 0, 'black'], [0, -1, 'white'], [0, -3, 'black']] },
  { id: 'yaodao-d2', kind: 'custom', name: '妖刀', intro: '直指妖刀之二：白 2 贴在黑 1 正上方，黑 3 落在白 2 外侧隔一格再偏一路。' + YAODAO_HISTORY + '当年北京棋手研究后认为黑棋稍好。', enabled: true, pattern: [[0, 0, 'black'], [0, -1, 'white'], [1, -3, 'black']] },
  { id: 'yaodao-i1', kind: 'custom', name: '妖刀', intro: '斜指妖刀之一：白 2 斜贴在黑 1 右上，黑 3 落在白 2 正上方隔一格。' + YAODAO_HISTORY + '黑 1、黑 3 难以呼应，研究不多，没有定论。', enabled: true, pattern: [[0, 0, 'black'], [1, -1, 'white'], [1, -3, 'black']] },
  { id: 'yaodao-i2', kind: 'custom', name: '妖刀', intro: '斜指妖刀之二：白 2 斜贴在黑 1 右上，黑 3 落在黑 1 正上方第三路。' + YAODAO_HISTORY + '黑 1、黑 3 难以呼应，研究不多，没有定论。', enabled: true, pattern: [[0, 0, 'black'], [1, -1, 'white'], [0, -3, 'black']] },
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

/**
 * 指定开局：标准开局 id 对应的前三手（黑 1 在天元），按 8 种对称里的第 t 种摆。找不到返回 null。
 */
export function standardOpeningStones(id: string, t = 0): { x: number; y: number }[] | null {
  const label = STANDARD_OPENING_LABELS.find((x) => x.id === id);
  if (!label) return null;
  return label.pattern.map(([x, y]) => {
    const [tx, ty] = transforms(x, y)[((t % 8) + 8) % 8]!;
    return { x: CENTER + tx, y: CENTER + ty };
  });
}
