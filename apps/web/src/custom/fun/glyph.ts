import type { BoardSize, Point } from '@renju/core';

/** 文字 → 棋子位置：用手机自带的字体写大字，笔画抽成一格宽的骨架，字和字挤到只隔一格 */

/** 字数上限：汉字算 2，字母、数字、符号算 1 */
export const TEXT_MAX = 8;
const isWide = (ch: string) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch);
const weight = (chars: readonly string[]) => chars.reduce((n, c) => n + (isWide(c) ? 2 : 1), 0);

/** 去掉空白和彩色表情，超出上限的字截掉 */
export function cutText(text: string): string[] {
  const out: string[] = [];
  for (const ch of text.replace(/[\s\p{Cc}\p{Cf}\p{Emoji_Presentation}\ufe0f]/gu, '')) {
    if (weight([...out, ch]) > TEXT_MAX) break;
    out.push(ch);
  }
  return out;
}

/** 分行：两个汉字以内一行；再多就两行，上短下长（三个字成三角） */
export function splitLines(chars: readonly string[]): string[][] {
  const all = weight(chars);
  if (all <= 4) return [[...chars]];
  let n = 0;
  while (n < chars.length - 1 && weight(chars.slice(0, n + 1)) <= all / 2) n++;
  n = Math.max(1, n);
  return [chars.slice(0, n), chars.slice(n)];
}

export interface Ink {
  w: number;
  h: number;
  /** 1 是有墨 */
  data: Uint8Array;
}

/** 笔画抽成一个像素宽（Zhang-Suen） */
export function thin({ w, h, data }: Ink): Ink {
  const d = data.slice();
  const at = (x: number, y: number) => d[y * w + x]!;
  for (let changed = true; changed; ) {
    changed = false;
    for (const pass of [0, 1]) {
      const del: number[] = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          if (!at(x, y)) continue;
          const n = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
          const count = n.reduce((a, b) => a + b, 0);
          if (count < 2 || count > 6) continue;
          if (n.filter((v, i) => !v && n[(i + 1) % 8]).length !== 1) continue;
          const [up, , right, , down, , left] = n;
          if (pass ? (up && right && left) || (up && down && left) : (up && right && down) || (right && down && left)) continue;
          del.push(y * w + x);
        }
      }
      for (const i of del) d[i] = 0;
      if (del.length) changed = true;
    }
  }
  return { w, h, data: d };
}

function bounds({ w, h, data }: Ink) {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!data[y * w + x]) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return x1 < 0 ? null : { x0, x1, y0, y1 };
}

/** 有没有一块边长 n 的地方全是墨 */
function hasBlock({ w, h, data }: Ink, n: number): boolean {
  // side[y][x]：以这一点为右下角、全是墨的最大正方形边长
  let above = new Int32Array(w + 1);
  for (let y = 0; y < h; y++) {
    const row = new Int32Array(w + 1);
    for (let x = 0; x < w; x++) {
      if (!data[y * w + x]) continue;
      row[x + 1] = 1 + Math.min(above[x]!, above[x + 1]!, row[x]!);
      if (row[x + 1]! >= n) return true;
    }
    above = row;
  }
  return false;
}

/** 连在一起的墨（八个方向）分成几块 */
function pieces({ w, h, data }: Ink): Point[][] {
  const left = data.slice();
  const out: Point[][] = [];
  for (let i = 0; i < left.length; i++) {
    if (!left[i]) continue;
    left[i] = 0;
    const piece = [{ x: i % w, y: Math.floor(i / w) }];
    for (let k = 0; k < piece.length; k++) {
      const p = piece[k]!;
      for (let y = Math.max(0, p.y - 1); y <= Math.min(h - 1, p.y + 1); y++) {
        for (let x = Math.max(0, p.x - 1); x <= Math.min(w - 1, p.x + 1); x++) {
          if (!left[y * w + x]) continue;
          left[y * w + x] = 0;
          piece.push({ x, y });
        }
      }
    }
    out.push(piece);
  }
  return out;
}

/** 一个字的墨迹 → 格子；长边占 long 格。笔画字取骨架，实心图形（♥★）按盖住的面积取 */
export function inkToCells(ink: Ink, long: number): Point[] {
  const box = bounds(ink);
  if (!box) return [];
  const solid = hasBlock(ink, Math.max(box.x1 - box.x0, box.y1 - box.y0) * 0.2);
  const src = solid ? ink : thin(ink);
  const b = bounds(src)!;
  const spanX = b.x1 - b.x0;
  const spanY = b.y1 - b.y0;
  const cell = Math.max(spanX, spanY) / (long - 1);
  const cols = Math.round(spanX / cell) + 1;
  const rows = Math.round(spanY / cell) + 1;
  const hits = new Float64Array(cols * rows);
  const cellOf = (p: Point) => Math.round(((p.y - b.y0) / Math.max(1, spanY)) * (rows - 1)) * cols + Math.round(((p.x - b.x0) / Math.max(1, spanX)) * (cols - 1));
  const parts = pieces(src).map((piece) => piece.map(cellOf));
  for (const i of parts.flat()) hits[i]!++;
  const need = solid ? cell * cell * 0.42 : cell * 0.45;
  const on = new Set<number>();
  hits.forEach((v, i) => {
    // 边上的格子只盖住半格
    const x = i % cols;
    const y = Math.floor(i / cols);
    const half = solid ? (x === 0 || x === cols - 1 ? 0.5 : 1) * (y === 0 || y === rows - 1 ? 0.5 : 1) : 1;
    if (v >= need * half) on.add(i);
  });
  // 问号下面那种小点也留一格
  for (const part of parts) if (!part.some((i) => on.has(i))) on.add(part[part.length >> 1]!);
  return [...on].sort((p, q) => p - q).map((i) => ({ x: i % cols, y: Math.floor(i / cols) }));
}

const right = (p: readonly Point[]) => Math.max(...p.map((q) => q.x));
const bottom = (p: readonly Point[]) => Math.max(...p.map((q) => q.y));
const move = (p: readonly Point[], dx: number, dy: number) => p.map((q) => ({ x: q.x + dx, y: q.y + dy }));
/** 两块有没有挨着（八个方向） */
function touch(a: readonly Point[], b: readonly Point[]): boolean {
  const near = new Set(a.flatMap((p) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => `${p.x + i},${p.y + j}`))));
  return b.some((p) => near.has(`${p.x},${p.y}`));
}

/** 每行的字从左往右挤紧，行和行上下挤紧、居中，四周留一格 */
export function pack(lines: readonly (readonly Point[])[][]): { size: BoardSize; points: Point[] } | null {
  const rows = lines
    .map((line) =>
      line.filter((g) => g.length).reduce<Point[]>((row, g) => {
        if (!row.length) return [...g];
        const h = Math.max(bottom(row), bottom(g));
        const a = move(row, 0, (h - bottom(row)) >> 1);
        const b = move(g, 0, (h - bottom(g)) >> 1);
        let x = Math.max(1, right(a) - 2);
        while (touch(a, move(b, x, 0))) x++;
        return [...a, ...move(b, x, 0)];
      }, []),
    )
    .filter((r) => r.length);
  if (!rows.length) return null;
  const all = rows.reduce((top, r) => {
    const w = Math.max(right(top), right(r));
    const a = move(top, (w - right(top)) >> 1, 0);
    const b = move(r, (w - right(r)) >> 1, 0);
    let y = Math.max(1, bottom(a) - 2);
    while (touch(a, move(b, 0, y))) y++;
    return [...a, ...move(b, 0, y)];
  });
  return { size: { w: Math.max(5, right(all) + 3), h: Math.max(5, bottom(all) + 3) }, points: move(all, 1, 1) };
}

const PX = 240;
function draw(ch: string): Ink {
  const c = document.createElement('canvas');
  const n = PX * 1.5;
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.font = `${PX}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(ch, n / 2, n / 2);
  const rgba = g.getImageData(0, 0, n, n).data;
  return { w: n, h: n, data: Uint8Array.from({ length: n * n }, (_, i) => (rgba[i * 4 + 3]! > 127 ? 1 : 0)) };
}

/** 文字摆成棋子；一个字都画不出来返回 null */
export function textToCells(text: string) {
  return pack(splitLines(cutText(text)).map((line) => line.map((ch) => inkToCells(draw(ch), isWide(ch) ? 12 : 9))));
}
