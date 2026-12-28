// 给资源目录生成文件表 assets.json（格式见 packages/core/src/assets.ts 的 ASSET_INDEX）：SHA256SUMS 里列着的文件 → 校验值和大小。
// 用法：node scripts/asset-index.mjs <目录>。文件挪到私有存储之前先生成好，服务器只读这张表拼 App 的资源清单。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('用法：node scripts/asset-index.mjs <目录>');
const index = {};
for (const line of readFileSync(join(dir, 'SHA256SUMS'), 'utf8').split('\n')) {
  const m = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(line.trim());
  if (!m) continue;
  const bytes = readFileSync(join(dir, m[2]));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== m[1]) throw new Error(`${m[2]} 和 SHA256SUMS 对不上`);
  index[m[2]] = { sha256, size: bytes.length };
}
writeFileSync(join(dir, 'assets.json'), JSON.stringify(index, null, 2) + '\n');
console.log(`${join(dir, 'assets.json')}：${Object.keys(index).length} 个文件`);
