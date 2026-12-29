import { RECOGNIZE_IMAGE_MAX, type RecognizeRead, type RecognizeReason, type RecognizeStone } from '@renju/core';
import { debugNote } from '../engine/debug.ts';
import { authHeaders, getUserId } from '../identity.ts';
import { APP_COMMIT, APP_VERSION } from '../version.ts';
import { RECOGNIZE_MODEL } from './version.ts';

/** 服务器收的格式；别的（heic、gif、bmp）和太大的先转成 jpg */
const KEEP = new Set(['image/png', 'image/jpeg', 'image/webp']);
/** 转 jpg 时长边最多这么多像素 */
const MAX_SIDE = 2400;

async function toUploadable(file: File): Promise<Blob> {
  if (KEEP.has(file.type) && file.size <= RECOGNIZE_IMAGE_MAX) return file;
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.round(bmp.width * k);
  cv.height = Math.round(bmp.height * k);
  cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close();
  return new Promise((ok, fail) => cv.toBlob((b) => (b ? ok(b) : fail(new Error('转图失败'))), 'image/jpeg', 0.9));
}

/** 上报识别不准：原图、识别结果、玩家改过的盘面和版本信息一起传，成功返回 true */
export async function reportRecognize(file: File, reason: RecognizeReason, read: RecognizeRead | null, edited: RecognizeStone[] | null): Promise<boolean> {
  try {
    const form = new FormData();
    form.set('image', await toUploadable(file), file.name || 'image');
    form.set(
      'data',
      JSON.stringify({
        userId: getUserId(),
        reason,
        read,
        edited,
        meta: { model: RECOGNIZE_MODEL, version: APP_VERSION, commit: APP_COMMIT, page: location.pathname.slice(0, 120), screen: `${screen.width}x${screen.height}@${Math.round(devicePixelRatio * 100) / 100}` },
      }),
    );
    const r = await fetch('/api/recognize/report', { method: 'POST', body: form, headers: authHeaders() });
    debugNote('input', `识别不准上报（${reason}）：${r.status}`);
    return r.ok;
  } catch (e) {
    debugNote('input', `识别不准上报没发出去：${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
