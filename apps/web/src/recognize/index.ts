import type { Point, Stone } from '@renju/core';
import { recognizeBoardImage } from './image-recognition.ts';

/**
 * 图片识谱对外接口：传一张图，得到棋盘上的子和（读得出时）落子顺序。
 * 识别本身见 image-recognition.ts（移植自半步五子棋打谱，MIT）。
 */
export interface ImageReadResult {
  /** 认出的子（不分先后） */
  stones: { x: number; y: number; stone: Stone }[];
  /** 读出了完整手序：按顺序的着法；读不出时为 null */
  moves: Point[] | null;
  /** 读不出手序时，能不能按“黑白交替”摆出这个局面（黑子数 = 白子数或多一颗） */
  balanced: boolean;
  /** 给人看的说明：认出几颗、手序读没读出来 */
  note: string;
  /** 识别把握（0–1） */
  confidence: number;
}

/** 只认 15 路。识别要几秒，期间页面会卡住，调用前先把“识别中”画出来。 */
export async function readBoardImage(file: File): Promise<ImageReadResult> {
  const r = await recognizeBoardImage(file, 15, { skipMoveOrder: false });
  const stones: ImageReadResult['stones'] = [];
  r.board.forEach((line, y) => line.forEach((c, x) => c && stones.push({ x, y, stone: c })));
  const black = stones.filter((s) => s.stone === 'black').length;
  const white = stones.length - black;
  const balanced = black === white || black === white + 1;

  // 手序：识别器只在读出完整 1..N 且通过门控时才给 numberedMoves
  let moves: Point[] | null = null;
  const numbered = [...r.numberedMoves].sort((a, b) => a.number - b.number);
  const complete =
    r.moveOrderQuality?.accepted !== false &&
    numbered.length > 0 &&
    numbered.length === stones.length &&
    numbered.every((m, i) => m.number === i + 1 && m.player === (i % 2 === 0 ? 'black' : 'white'));
  if (complete) moves = numbered.map((m) => ({ x: m.col, y: m.row }));

  let note = `认出 ${stones.length} 颗子（黑 ${black}、白 ${white}）`;
  if (moves) note += `，读出了完整手序 1–${moves.length}`;
  else if (r.readMoveNumbers.length) note += `，手序只读出 ${r.readMoveNumbers.length} 个号，没法按顺序导入`;
  else note += '，图上没有手数或没读出来';
  if (r.gridFallback) note += '；没找到清楚的棋盘网格，位置可能整体错开，请对照原图';
  return { stones, moves, balanced, note, confidence: r.confidence };
}
