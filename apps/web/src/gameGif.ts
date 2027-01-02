import { gifFrameDelay, type GifTiming } from '@renju/core';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { BOARD_PX, paintBoard, paintStone, stoneBox, type BoardCard } from './components/room/gameImage.ts';

/**
 * 整盘动图（GIF），在玩家手机上生成。
 * 画面只有正方形棋盘，铺满整张图：动图发到微信是表情，点开扫不了码，所以不放二维码和文字。
 * 第一帧是空棋盘，后面每帧只记新下的那颗子，其余透明，文件小。
 * 停留时间用后台配的分段（gifFrameDelay），整盘摆完那一帧停 endMs。
 */

/** 动图边长（像素） */
const SIZE = 600;

function boardCanvas(): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.scale(SIZE / BOARD_PX, SIZE / BOARD_PX);
  paintBoard(g);
  return g;
}

export async function encodeGameGif(card: Pick<BoardCard, 'moves' | 'winLine'>, timing: GifTiming): Promise<Blob | null> {
  const total = card.moves.length;
  if (!total) return null;
  // 摆完的那一盘什么颜色都有，用它定全部帧共用的颜色；最后多留一个当透明色
  const full = boardCanvas();
  for (let i = 0; i < total; i++) paintStone(full, card, i);
  const colors = quantize(full.getImageData(0, 0, SIZE, SIZE).data, 255);
  const clear = colors.length;
  const palette = [...colors, [0, 0, 0]];

  const enc = GIFEncoder();
  const g = boardCanvas();
  const empty = applyPalette(g.getImageData(0, 0, SIZE, SIZE).data, colors);
  enc.writeFrame(empty, SIZE, SIZE, { palette, delay: gifFrameDelay(0, total, timing), repeat: 0, dispose: 1 });
  for (let i = 0; i < total; i++) {
    paintStone(g, card, i);
    const box = stoneBox(card.moves[i]!);
    const k = SIZE / BOARD_PX;
    const x = Math.max(0, Math.floor(box.x * k));
    const y = Math.max(0, Math.floor(box.y * k));
    const w = Math.min(SIZE - x, Math.ceil(box.size * k));
    const h = Math.min(SIZE - y, Math.ceil(box.size * k));
    const cell = applyPalette(g.getImageData(x, y, w, h).data, colors);
    const index = new Uint8Array(SIZE * SIZE).fill(clear);
    for (let r = 0; r < h; r++) index.set(cell.subarray(r * w, (r + 1) * w), (y + r) * SIZE + x);
    enc.writeFrame(index, SIZE, SIZE, { delay: gifFrameDelay(i + 1, total, timing), transparent: true, transparentIndex: clear, dispose: 1 });
  }
  enc.finish();
  return new Blob([enc.bytes() as BlobPart], { type: 'image/gif' });
}
