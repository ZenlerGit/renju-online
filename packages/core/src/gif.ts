/**
 * 整盘动图（GIF）的停留时间，后台可配。
 * 每一段管「到第几手为止」的每一帧停多久；最后一段 upTo 为 null，管剩下的所有手。
 * 最后一帧（整盘摆完）停 endMs 再循环。
 */
export interface GifSegment {
  /** 到第几手为止（含）；null 是之后的所有手 */
  upTo: number | null;
  /** 每帧停留毫秒 */
  ms: number;
}

export interface GifTiming {
  segments: GifSegment[];
  endMs: number;
}

export const GIF_LIMITS = { segments: 6, ms: [50, 10000] as const, endMs: [0, 60000] as const, upTo: [1, 999] as const };

export const DEFAULT_GIF_TIMING: GifTiming = {
  segments: [
    { upTo: 10, ms: 300 },
    { upTo: null, ms: 800 },
  ],
  endMs: 3000,
};

const clamp = (n: unknown, [lo, hi]: readonly [number, number], fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;

/** 读后台存的配置：不合法的数字回到默认值，段按手数排好，最后一段一定是「之后所有手」 */
export function normalizeGifTiming(raw: unknown): GifTiming {
  const r = raw as { segments?: unknown; endMs?: unknown } | null | undefined;
  const list = Array.isArray(r?.segments) ? r.segments : [];
  const segs: GifSegment[] = list
    .map((s: { upTo?: unknown; ms?: unknown } | null) => ({
      upTo: s && typeof s.upTo === 'number' ? clamp(s.upTo, GIF_LIMITS.upTo, 10) : null,
      ms: clamp(s?.ms, GIF_LIMITS.ms, 500),
    }))
    .sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity))
    .slice(0, GIF_LIMITS.segments);
  if (!segs.length) return DEFAULT_GIF_TIMING;
  // 有上限的段，后面的段手数要比它大；最后一段是剩下的所有手
  segs.forEach((s, i) => {
    if (i === segs.length - 1) s.upTo = null;
  });
  return { segments: segs, endMs: clamp(r?.endMs, GIF_LIMITS.endMs, DEFAULT_GIF_TIMING.endMs) };
}

/** 第 k 帧（k 手摆好）停留多少毫秒；整盘摆完的那一帧停 endMs */
export function gifFrameDelay(k: number, total: number, t: GifTiming = DEFAULT_GIF_TIMING): number {
  if (k === total) return t.endMs;
  const seg = t.segments.find((s) => s.upTo === null || k <= s.upTo) ?? t.segments[t.segments.length - 1]!;
  return seg.ms;
}
