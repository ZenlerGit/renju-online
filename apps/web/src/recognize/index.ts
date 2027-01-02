import type { Stone } from '@renju/core';
import { recognizeBoardImage, type BoardScanner, type DigitReader } from './image-recognition.ts';

/**
 * 图片识谱对外接口：传一张图，得到棋盘上的子和（读得出时）落子顺序。
 * 识别本身见 image-recognition.ts（移植自半步五子棋打谱，MIT）；
 * 认子模型（cell-cls）和读号模型（digit-head）见 digit-head.ts / model-inference.ts，
 * 模型在 public/recognize/models-1/，onnxruntime 运行库在 public/recognize/ort-<版本>/，第一次识谱时才下载。
 */
let modelsPromise: Promise<{ boardScanner?: BoardScanner; digitReader?: DigitReader }> | null = null;
/** 装载两个模型（只装一次）。下载或初始化失败就不用模型，识别退回模板匹配。 */
function loadModels(): Promise<{ boardScanner?: BoardScanner; digitReader?: DigitReader }> {
  modelsPromise ??= (async () => {
    try {
      const m = await import('./digit-head.ts');
      const [digitReader, boardScanner] = await Promise.all([
        m.createDigitHeadReader({ modelUrl: m.DIGIT_HEAD_MODEL_URL }),
        m.createBoardScanner({ modelUrl: m.CELL_CLS_MODEL_URL, digitModelUrl: m.DIGIT_HEAD_MODEL_URL }),
      ]);
      return { digitReader: digitReader ?? undefined, boardScanner: boardScanner ?? undefined };
    } catch (e) {
      console.warn('[识谱] 模型加载失败，改用模板匹配：', e);
      return {};
    }
  })();
  return modelsPromise;
}

export interface Geom {
  /** 棋盘网格（单位：canvas 的像素），叠图定位用 */
  grid: { originX: number; originY: number; spacingX: number; spacingY: number };
  canvas: { width: number; height: number };
}

/** 第一步：只认黑白子。 */
export interface StoneRead {
  stones: { x: number; y: number; stone: Stone }[];
  geom: Geom | null;
  /** 网格没找到、位置可能整体错开 */
  gridFallback: boolean;
  confidence: number;
  /** 这张图的路数（识别出来的） */
  size: number;
  /** 15 路认不上（网格没对上，或自动猜成了别的路数）：要玩家选路数再认 */
  suspect: boolean;
}

/**
 * 第一步：认棋子。不给 size 时先按 15 路认（15 认不上会自动再猜一次路数，猜出来不是 15 就标 suspect）；
 * 给了 size 就按那个路数认，不再猜。识别期间页面会卡，调用前先把“识别中”画出来。
 */
export async function readStones(file: File, size?: number): Promise<StoneRead> {
  const models = await loadModels();
  const r = size === undefined
    ? await recognizeBoardImage(file, 15, { skipMoveOrder: true, ...models })
    : await recognizeBoardImage(file, size, { skipMoveOrder: true, fragmentRescue: false, ...models });
  const stones: StoneRead['stones'] = [];
  r.board.forEach((line, y) => line.forEach((c, x) => c && stones.push({ x, y, stone: c })));
  const geom = r.grid && r.gridCanvas ? { grid: r.grid, canvas: r.gridCanvas } : null;
  return {
    stones,
    geom,
    gridFallback: !!r.gridFallback,
    confidence: r.confidence,
    size: r.boardSize,
    suspect: size === undefined && (r.boardSize !== 15 || !!r.gridFallback),
  };
}

/**
 * 第二步：在第一步的网格和子上读手数。
 * 先整盘读一遍；读不全就把读到的号钉住，只对缺号的子再补读一遍。
 * onStage 报告当前是第几遍（1 或 2）。
 */
export async function readNumbers(
  file: File,
  first: StoneRead,
  onStage?: (stage: 1 | 2) => void,
): Promise<{ x: number; y: number; n: number }[]> {
  const models = await loadModels();
  const size = first.size;
  const board: (Stone | null)[][] = Array.from({ length: size }, () => Array<Stone | null>(size).fill(null));
  for (const s of first.stones) board[s.y]![s.x] = s.stone;
  const base = { ...models, skipMoveOrder: false, fragmentRescue: false, knownGrid: first.geom?.grid ?? null, knownBoard: board };
  const collect = (r: Awaited<ReturnType<typeof recognizeBoardImage>>) => {
    const m = new Map<string, { x: number; y: number; n: number }>();
    for (const e of [...r.readMoveNumbers, ...r.numberedMoves]) m.set(`${e.col},${e.row}`, { x: e.col, y: e.row, n: e.number });
    return [...m.values()];
  };
  onStage?.(1);
  let got = collect(await recognizeBoardImage(file, size, base));
  if (got.length < first.stones.length && got.length > 0) {
    onStage?.(2);
    const known = got.map((g) => ({ row: g.y, col: g.x, number: g.n }));
    const again = collect(await recognizeBoardImage(file, size, { ...base, knownNumbers: known }));
    if (again.length >= got.length) got = again;
  }
  return got;
}
