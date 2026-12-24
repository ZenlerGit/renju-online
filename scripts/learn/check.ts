import { readPack, fail } from './pack.ts';

/** 检查学习包能不能上传：npm run learn:check -- <包> */
const files = process.argv.slice(2);
if (!files.length) fail('用法：npm run learn:check -- <学习包.json 或 .zip>');
for (const f of files) console.log(`✓ ${f}：${readPack(f).raw.items.length} 条，可以上传`);
