/**
 * 清理旧默认名之前先看一眼：列出名字还是系统起的账号。以只读方式打开数据库，没有清理的代码。
 *   node --experimental-strip-types apps/server/scripts/list-old-names.ts <数据库文件>
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { oldNames } from '../src/account/oldNames.ts';

const file = process.argv[2];
if (!file || !existsSync(file)) {
  console.error('用法：list-old-names.ts <数据库文件>');
  process.exit(1);
}
const db = new DatabaseSync(file, { readOnly: true });
const r = oldNames(db);
db.close();
const day = (ms: number) => new Date(ms).toLocaleDateString('sv-SE');
for (const a of r.list) console.log(`${a.id.slice(0, 8)}  ${a.nickname}  ${day(a.lastSeen)} 来过  ${a.games} 盘${a.email ? '  绑了邮箱' : ''}`);
const active = r.list.filter((a) => a.lastSeen > Date.now() - 30 * 86_400_000).length;
console.log(`\n账号 ${r.total} 个：会清掉名字的 ${r.list.length} 个（30 天内来过的 ${active} 个，下次打开会请他起名），已经没名字的 ${r.empty} 个，其余 ${r.total - r.list.length - r.empty} 个不动。`);
console.log('只是看看，没有改。');
