/**
 * 开屏视频转成网页放的动图，和后台上传时服务器做的一样：
 *   npm run splash:anim -- 视频.mp4 [输出文件夹，默认当前文件夹]
 * 输出「内容哈希前 16 位.webp」，打印文件名和放一遍的毫秒数。要装 ffmpeg 和 img2webp（libwebp 的工具）。
 * 换自带动画时用它：成片放进 data/splash/，把打印的两项填进 packages/core/src/splash.ts 的 BUILTIN_WEB。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { videoToAnim } from '../apps/server/src/splashAnim.ts';

const [src, outDir = '.'] = process.argv.slice(2);
if (!src) {
  console.error('用法：npm run splash:anim -- 视频.mp4 [输出文件夹]');
  process.exit(1);
}
const { bytes, anim } = await videoToAnim(await readFile(src));
await writeFile(join(outDir, anim.file), bytes);
console.log(`${anim.file}  ${anim.ms} ms  ${(bytes.length / 1024).toFixed(0)} KB`);
