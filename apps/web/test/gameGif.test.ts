import { describe, expect, it } from 'vitest';
import { frameDelay, frameSvg, GIF_TIMING } from '../src/gameGif.ts';

describe('整盘动图的停留时间', () => {
  it('前 10 手每帧 0.3 秒，之后 0.8 秒，最后一帧停 3 秒', () => {
    expect(frameDelay(1, 20)).toBe(GIF_TIMING.fastMs);
    expect(frameDelay(10, 20)).toBe(GIF_TIMING.fastMs);
    expect(frameDelay(11, 20)).toBe(GIF_TIMING.slowMs);
    expect(frameDelay(20, 20)).toBe(GIF_TIMING.endMs);
  });
});

describe('整盘动图的单帧', () => {
  const moves = [
    { x: 7, y: 7 },
    { x: 7, y: 8 },
    { x: 8, y: 8 },
  ];
  it('前 k 手画出来，黑子在偶数手，最后一手标红', () => {
    const svg = frameSvg(moves, 2);
    expect(svg.match(/<circle cx=/g)?.length).toBe(5 + 2);
    expect(svg).toContain('#e5484d');
  });
  it('0 手只有棋盘', () => {
    expect(frameSvg(moves, 0)).not.toContain('#141311');
    expect(frameSvg(moves, 0)).not.toContain('#ffffff"');
  });
});
