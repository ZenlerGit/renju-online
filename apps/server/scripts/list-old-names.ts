/**
 * 列出名字还是系统起的账号（「棋手」「棋手 0123」「淡定熊猫27」），只看，不改。
 *   node --experimental-strip-types apps/server/scripts/list-old-names.ts <数据库文件>
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const HEAD = '淡定|沉稳|机灵|爱笑|认真|悠闲|勇敢|温和|好奇|神秘|快乐|低调|专注|灵巧|豪爽|清醒|从容|稳重|活泼|安静';
const TAIL = '熊猫|山雀|白鹤|松鼠|海豚|狐狸|老虎|企鹅|棕熊|刺猬|猫头鹰|小鹿|水獭|鲸鱼|骆驼|考拉|雪豹|乌龟|大雁|麻雀';
const GIVEN = new RegExp(`^(棋手( \\d{4})?|(${HEAD})(${TAIL})\\d{2})$`);

const file = process.argv[2];
if (!file || !existsSync(file)) {
  console.error('用法：list-old-names.ts <数据库文件>');
  process.exit(1);
}
const db = new DatabaseSync(file, { readOnly: true });
const accounts = db.prepare('SELECT id, nickname FROM accounts').all() as { id: string; nickname: string }[];
// 匹配里的分身也是账号，名字是后台起的，不算
const hasPersonas = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'personas'`).get();
const personas = new Set(hasPersonas ? (db.prepare('SELECT account_id AS id FROM personas').all() as { id: string }[]).map((p) => p.id) : []);
db.close();
const given = accounts.filter((a) => GIVEN.test(a.nickname) && !personas.has(a.id));
for (const a of given) console.log(`${a.id.slice(0, 8)}  ${a.nickname}`);
const empty = accounts.filter((a) => !a.nickname).length;
console.log(`账号 ${accounts.length} 个：名字是系统起的 ${given.length} 个，已经是空的 ${empty} 个，其余 ${accounts.length - given.length - empty} 个不动。`);
console.log('只是看看，没有改。');
