// 把 onnxruntime-web 的运行库（图片识谱的模型要用）从 node_modules 拷到 public/recognize/ort-<版本>/。
// dev 和 build 前都会跑；文件已在且大小一样就跳过。目录名带版本，要和 src/recognize/model-inference.ts 的 ORT_VERSION 一致。
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

// npm workspaces 一般把包装在仓库根的 node_modules，没提升时在 apps/web/node_modules
const pkgDir = [resolve(import.meta.dirname, '..', 'node_modules', 'onnxruntime-web'), resolve(import.meta.dirname, '..', '..', '..', 'node_modules', 'onnxruntime-web')].find((d) => existsSync(join(d, 'package.json')));
if (!pkgDir) throw new Error('找不到 onnxruntime-web，先运行 npm install');
const { version } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const out = resolve(import.meta.dirname, '..', 'public', 'recognize', `ort-${version}`);
mkdirSync(out, { recursive: true });
const files = [
  ['dist/ort.wasm.bundle.min.mjs', 'ort.wasm.bundle.min.mjs'],
  ['dist/ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.mjs'],
  ['dist/ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.wasm'],
  ['LICENSE', 'LICENSE.txt'],
];
for (const [from, to] of files) {
  const src = join(pkgDir, from);
  const dst = join(out, to);
  if (to === 'LICENSE.txt' && !existsSync(src)) continue;
  if (existsSync(dst) && statSync(dst).size === statSync(src).size) continue;
  copyFileSync(src, dst);
}
