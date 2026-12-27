/**
 * 整理玩家数据：找回自己写的名字，删掉没用的账号。
 *   node --experimental-strip-types apps/server/scripts/tidy-players.ts <数据库文件>          只看，不改
 *   node --experimental-strip-types apps/server/scripts/tidy-players.ts <数据库文件> --write  先在旁边存一份备份，再改
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tidyPlayers } from '../src/account/tidy.ts';

const [file, flag] = process.argv.slice(2);
if (!file || !existsSync(file) || (flag !== undefined && flag !== '--write')) {
  console.error('用法：tidy-players.ts <数据库文件> [--write]');
  process.exit(1);
}
const write = flag === '--write';
const db = new DatabaseSync(file, { readOnly: !write });
db.exec('PRAGMA busy_timeout = 5000');
if (write) {
  const backup = `${file}.整理前-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}`;
  db.prepare('VACUUM INTO ?').run(backup);
  console.log('备份：', backup);
}
const r = tidyPlayers(db, write);
db.close();
for (const x of r.renamed) console.log(`${x.id.slice(0, 8)}  ${x.from} → ${x.to}`);
console.log(`账号 ${r.accounts} 个：找回名字 ${r.renamed.length} 个，没用的 ${r.useless.length} 个，整理后剩 ${r.accounts - r.useless.length} 个。`);
console.log(write ? '已改好。' : '只是看看，没有改。加 --write 才会改。');
