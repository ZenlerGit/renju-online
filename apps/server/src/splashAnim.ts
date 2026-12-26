import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { SPLASH_ANIM, type SplashAnim } from '@renju/core';

/**
 * 开屏视频转动图（网页只放动图）：ffmpeg 抽帧、缩放，libwebp 自带的 img2webp 编成动图 WebP。
 * 不用 ffmpeg 自己的 WebP 动图编码：它按帧差拼小块，暗色渐变上会出一格一格的色块。
 * 服务器要装 ffmpeg 和 img2webp（Ubuntu：apt install ffmpeg webp），路径不在 PATH 里就设 FFMPEG、IMG2WEBP。
 */

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';
const IMG2WEBP = process.env.IMG2WEBP ?? 'img2webp';
const TIMEOUT_MS = 120_000;

export async function videoToAnim(video: Uint8Array): Promise<{ bytes: Buffer; anim: SplashAnim }> {
  const dir = await mkdtemp(join(tmpdir(), 'splash-anim-'));
  try {
    const src = join(dir, 'in.mp4');
    await writeFile(src, video);
    const { width, fps, quality } = SPLASH_ANIM;
    await run(FFMPEG, ['-v', 'error', '-i', src, '-an', '-vf', `fps=${fps},scale=${width}:-2:flags=lanczos`, join(dir, 'f%04d.png')], { timeout: TIMEOUT_MS });
    const frames = (await readdir(dir)).filter((f) => f.endsWith('.png')).sort();
    if (!frames.length) throw new Error('视频里没抽出画面');
    const delay = Math.round(1000 / fps);
    const out = join(dir, 'out.webp');
    // 放一遍停在最后一帧（-loop 1），和视频放完一样
    await run(IMG2WEBP, ['-loop', '1', '-lossy', '-q', String(quality), '-m', '4', '-d', String(delay), ...frames.map((f) => join(dir, f)), '-o', out], { timeout: TIMEOUT_MS });
    const bytes = await readFile(out);
    return { bytes, anim: { file: `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.webp`, ms: frames.length * delay } };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 转不出来时给后台看的原因 */
export function animError(e: unknown): string {
  const code = (e as { code?: unknown }).code;
  if (code === 'ENOENT') return '服务器没装 ffmpeg 或 img2webp（apt install ffmpeg webp），视频只能在 App 里放';
  if ((e as { killed?: unknown }).killed) return '转动图超时了，视频只能在 App 里放';
  return `转动图失败，视频只能在 App 里放：${e instanceof Error ? e.message.slice(0, 200) : String(e)}`;
}
