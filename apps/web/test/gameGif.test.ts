import { describe, expect, it } from 'vitest';
import { DEFAULT_GIF_TIMING, gifFrameDelay, normalizeGifTiming } from '@renju/core';

describe('整盘动图的停留时间', () => {
  it('默认：前 10 手每帧 0.3 秒，之后 0.8 秒，整盘摆完停 3 秒', () => {
    expect(gifFrameDelay(1, 20, DEFAULT_GIF_TIMING)).toBe(300);
    expect(gifFrameDelay(10, 20, DEFAULT_GIF_TIMING)).toBe(300);
    expect(gifFrameDelay(11, 20, DEFAULT_GIF_TIMING)).toBe(800);
    expect(gifFrameDelay(20, 20, DEFAULT_GIF_TIMING)).toBe(3000);
  });

  it('后台配的段按手数排好，最后一段管剩下的所有手', () => {
    const t = normalizeGifTiming({ segments: [{ upTo: 30, ms: 100 }, { upTo: 5, ms: 200 }, { upTo: 12, ms: 400 }], endMs: 1500 });
    expect(t.segments.map((s) => s.upTo)).toEqual([5, 12, null]);
    expect(gifFrameDelay(4, 40, t)).toBe(200);
    expect(gifFrameDelay(9, 40, t)).toBe(400);
    expect(gifFrameDelay(30, 40, t)).toBe(100);
    expect(gifFrameDelay(40, 40, t)).toBe(1500);
  });

  it('配置不合法时回到默认值', () => {
    expect(normalizeGifTiming(undefined)).toEqual(DEFAULT_GIF_TIMING);
    expect(normalizeGifTiming({ segments: [] }).segments.length).toBe(2);
  });
});

