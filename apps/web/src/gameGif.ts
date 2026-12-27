import { BOARD_SIZE, columnName, gifFrameDelay, type GifTiming, type Point, type Stone } from '@renju/core';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { qrModules } from './qr.ts';

/**
 * 整盘动图（GIF），在玩家手机上生成，不占服务器。
 * 每一帧是前 k 手摆好的棋盘，子上标手数，最后一手标红。
 * 停留时间用后台配的分段（gifFrameDelay），整盘摆完那一帧停 endMs。
 * 子的颜色：给了 stone 就用它（出题页摆的局面），没给就按轮流下（黑先）。
 * 给了 look 就在棋盘上下各加几行字，下面右角放一个二维码（分享用）。
 */

export type GifStone = Point & { stone?: Stone };

/** 分享动图的上下两块：上面几行字（对局人、结果），下面左边几行字、右边一个小二维码 */
export interface GifLook {
  head: string[];
  qrUrl: string;
  foot: string[];
}

/** 棋盘边长（像素） */
const PX = 480;
const M = 22;
const G = 24;
const at = (i: number) => M + i * G;
const WIDTH = M * 2 + G * (BOARD_SIZE - 1);
const STARS: [number, number][] = [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]];
const HEAD_H = 64;
const FOOT_H = 120;
const QR = 92;

const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

function qrPath(url: string, x0: number, y0: number): string {
  const { n, dark } = qrModules(url);
  const cell = QR / n;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) d += `M${x0 + c * cell} ${y0 + r * cell}h${cell}v${cell}h-${cell}z`;
  return `<rect x="${x0 - 6}" y="${y0 - 6}" width="${QR + 12}" height="${QR + 12}" fill="#fff"/><path d="${d}" fill="#141311"/>`;
}

/** 第 k 帧的 SVG：前 k 手；给了 look 就在上下加字和二维码 */
export function frameSvg(moves: readonly GifStone[], k: number, look?: GifLook): string {
  const size = WIDTH;
  const top = look ? HEAD_H : 0;
  const height = size + top + (look ? FOOT_H : 0);
  let grid = '';
  for (let i = 0; i < BOARD_SIZE; i++) grid += `M${M} ${at(i) + top}H${at(BOARD_SIZE - 1)}`;
  for (let i = 0; i < BOARD_SIZE; i++) grid += `M${at(i)} ${M + top}V${at(BOARD_SIZE - 1) + top}`;
  let body = '';
  for (const [x, y] of STARS) body += `<circle cx="${at(x)}" cy="${at(y) + top}" r="3" fill="#7a5428"/>`;
  for (let i = 0; i < BOARD_SIZE; i++) {
    const ch = columnName(i);
    body += `<text x="${at(i)}" y="${12 + top}" font-size="9" text-anchor="middle" fill="#6e4a1e">${ch}</text>`;
    body += `<text x="${at(i)}" y="${size - 6 + top}" font-size="9" text-anchor="middle" fill="#6e4a1e">${ch}</text>`;
    body += `<text x="8" y="${at(i) + 3 + top}" font-size="9" text-anchor="middle" fill="#6e4a1e">${BOARD_SIZE - i}</text>`;
    body += `<text x="${size - 8}" y="${at(i) + 3 + top}" font-size="9" text-anchor="middle" fill="#6e4a1e">${BOARD_SIZE - i}</text>`;
  }
  for (let i = 0; i < k; i++) {
    const p = moves[i]!;
    const black = (p.stone ?? (i % 2 === 0 ? 'black' : 'white')) === 'black';
    const last = i === k - 1;
    const fill = black ? '#141311' : '#ffffff';
    const stroke = black ? '#000' : '#888';
    const txt = last ? '#e5484d' : black ? '#fff' : '#222';
    body += `<circle cx="${at(p.x)}" cy="${at(p.y) + top}" r="11" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`;
    body += `<text x="${at(p.x)}" y="${at(p.y) + 3.5 + top}" font-size="10" font-weight="700" text-anchor="middle" fill="${txt}">${i + 1}</text>`;
  }
  let extra = '';
  if (look) {
    look.head.forEach((t, i) => (extra += `<text x="${size / 2}" y="${24 + i * 22}" font-size="${i === 0 ? 15 : 12}" font-weight="${i === 0 ? 700 : 400}" text-anchor="middle" fill="#3a2a10">${esc(t)}</text>`));
    const qy = top + size + 14;
    extra += qrPath(look.qrUrl, size - 16 - QR, qy);
    look.foot.forEach((t, i) => (extra += `<text x="16" y="${qy + 28 + i * 22}" font-size="${i === 0 ? 16 : 12}" font-weight="${i === 0 ? 800 : 400}" fill="#3a2a10">${esc(t)}</text>`));
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${height}" viewBox="0 0 ${size} ${height}">` +
    `<rect width="${size}" height="${height}" fill="${look ? '#f4ecdc' : '#ecc992'}"/>` +
    (look ? `<rect x="0" y="${top}" width="${size}" height="${size}" fill="#ecc992"/>` : '') +
    `<path d="${grid}" stroke="#7a5428" stroke-width="1" fill="none"/>` +
    body +
    extra +
    `</svg>`
  );
}

function rasterize(svg: string, width: number, height: number): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('no canvas'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height);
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

/** 整盘做成 GIF 的 Blob。没有子时返回 null */
export async function encodeGameGif(moves: readonly GifStone[], timing: GifTiming, look?: GifLook): Promise<Blob | null> {
  if (!moves.length) return null;
  const enc = GIFEncoder();
  const total = moves.length;
  const height = look ? WIDTH + HEAD_H + FOOT_H : WIDTH;
  const scale = PX / WIDTH;
  const w = Math.round(WIDTH * scale);
  const h = Math.round(height * scale);
  for (let k = 0; k <= total; k++) {
    const frame = await rasterize(frameSvg(moves, k, look), w, h);
    const palette = quantize(frame.data, 256);
    const index = applyPalette(frame.data, palette);
    enc.writeFrame(index, w, h, { palette, delay: gifFrameDelay(k, total, timing), repeat: 0 });
  }
  enc.finish();
  return new Blob([enc.bytes() as BlobPart], { type: 'image/gif' });
}
