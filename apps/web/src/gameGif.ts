import { BOARD_SIZE, columnName, type Point } from '@renju/core';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';

/**
 * 整盘对局做成动图（GIF），在玩家手机上生成，不占服务器。
 * 每一帧是「前 k 手」的棋盘，黑白子上标手数，最后一手标红。
 * 停留时间：前 FAST_MOVES 手每手 FAST_MS，之后每手 SLOW_MS，最后一帧停 END_MS 再循环。
 * 后台分段配置以后接到站点配置里，现在先用这里的默认值。
 */
export const GIF_TIMING = { fastMoves: 10, fastMs: 300, slowMs: 800, endMs: 3000 };

/** 画布边长（像素）：和棋盘同比例放大到这个宽度 */
const PX = 480;
const M = 22;
const G = 24;
const at = (i: number) => M + i * G;
const WIDTH = M * 2 + G * (BOARD_SIZE - 1);
const STARS: [number, number][] = [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]];

/** 第 k 帧（0 = 空盘）停留多少毫秒 */
export function frameDelay(k: number, total: number, t = GIF_TIMING): number {
  if (k === total) return t.endMs;
  return k <= t.fastMoves ? t.fastMs : t.slowMs;
}

/** 第 k 帧的 SVG：前 k 手，黑子先下 */
export function frameSvg(moves: readonly Point[], k: number): string {
  const size = WIDTH;
  let grid = '';
  for (let i = 0; i < BOARD_SIZE; i++) grid += `M${M} ${at(i)}H${at(BOARD_SIZE - 1)}`;
  for (let i = 0; i < BOARD_SIZE; i++) grid += `M${at(i)} ${M}V${at(BOARD_SIZE - 1)}`;
  let body = '';
  for (const [x, y] of STARS) body += `<circle cx="${at(x)}" cy="${at(y)}" r="3" fill="#7a5428"/>`;
  for (let i = 0; i < BOARD_SIZE; i++) {
    const ch = columnName(i);
    body += `<text x="${at(i)}" y="12" font-size="9" text-anchor="middle" fill="#6e4a1e">${ch}</text>`;
    body += `<text x="${at(i)}" y="${size - 6}" font-size="9" text-anchor="middle" fill="#6e4a1e">${ch}</text>`;
    body += `<text x="8" y="${at(i) + 3}" font-size="9" text-anchor="middle" fill="#6e4a1e">${BOARD_SIZE - i}</text>`;
    body += `<text x="${size - 8}" y="${at(i) + 3}" font-size="9" text-anchor="middle" fill="#6e4a1e">${BOARD_SIZE - i}</text>`;
  }
  for (let i = 0; i < k; i++) {
    const p = moves[i]!;
    const black = i % 2 === 0;
    const last = i === k - 1;
    const fill = black ? '#141311' : '#ffffff';
    const stroke = black ? '#000' : '#888';
    const txt = last ? '#e5484d' : black ? '#fff' : '#222';
    body += `<circle cx="${at(p.x)}" cy="${at(p.y)}" r="11" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`;
    body += `<text x="${at(p.x)}" y="${at(p.y) + 3.5}" font-size="10" font-weight="700" text-anchor="middle" fill="${txt}">${i + 1}</text>`;
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" fill="#ecc992"/>` +
    `<path d="${grid}" stroke="#7a5428" stroke-width="1" fill="none"/>` +
    body +
    `</svg>`
  );
}

function rasterize(svg: string): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = PX;
      canvas.height = PX;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('no canvas'));
        return;
      }
      ctx.drawImage(img, 0, 0, PX, PX);
      const data = ctx.getImageData(0, 0, PX, PX);
      URL.revokeObjectURL(url);
      resolve(data);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('svg load failed'));
    };
    img.src = url;
  });
}

/** 整盘做成 GIF 的 Blob。moves 为空时返回 null */
export async function encodeGameGif(moves: readonly Point[]): Promise<Blob | null> {
  if (!moves.length) return null;
  const enc = GIFEncoder();
  const total = moves.length;
  for (let k = 0; k <= total; k++) {
    const frame = await rasterize(frameSvg(moves, k));
    const palette = quantize(frame.data, 256);
    const index = applyPalette(frame.data, palette);
    enc.writeFrame(index, PX, PX, { palette, delay: frameDelay(k, total), repeat: 0 });
  }
  enc.finish();
  return new Blob([enc.bytes() as BlobPart], { type: 'image/gif' });
}
