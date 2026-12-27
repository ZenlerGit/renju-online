/**
 * 整理玩家数据：删掉没起过名字、又什么都没留下的账号。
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
console.log(`账号 ${r.accounts} 个：没用的 ${r.useless.length} 个，整理后剩 ${r.accounts - r.useless.length} 个。`);
console.log(write ? '已改好。' : '只是看看，没有改。加 --write 才会改。');
