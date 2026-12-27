import { gifFrameDelay, type GifTiming } from '@renju/core';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { CARD_W, paintBase, renderFrame, type BoardCard } from './components/room/gameImage.ts';

/**
 * 整盘动图（GIF），在玩家手机上生成，不占服务器。
 * 版式和静态分享图完全一样（同一个 paintBase / renderFrame），每一帧是前 k 手。
 * 停留时间用后台配的分段（gifFrameDelay），整盘摆完那一帧停 endMs。
 */

/** 动图宽度（像素），比静态图小，文件才不会太大 */
const GIF_W = 480;

export async function encodeGameGif(card: BoardCard, timing: GifTiming): Promise<Blob | null> {
  if (!card.moves.length) return null;
  const enc = GIFEncoder();
  const total = card.moves.length;
  const scale = GIF_W / CARD_W;
  const base = await paintBase(card);
  let w = 0;
  let h = 0;
  for (let k = 0; k <= total; k++) {
    const frame = await renderFrame(base, card, k, scale);
    const g = frame.getContext('2d')!;
    const data = g.getImageData(0, 0, frame.width, frame.height);
    w = frame.width;
    h = frame.height;
    const palette = quantize(data.data, 256);
    const index = applyPalette(data.data, palette);
    enc.writeFrame(index, w, h, { palette, delay: gifFrameDelay(k, total, timing), repeat: 0 });
  }
  enc.finish();
  return new Blob([enc.bytes() as BlobPart], { type: 'image/gif' });
}
