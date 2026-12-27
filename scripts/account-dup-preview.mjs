// 只读：列出同一台设备（device 身份）下的多个账号，给人看了再决定删不删。不改数据库。
// 用法：node scripts/account-dup-preview.mjs <数据库文件>
import { DatabaseSync } from 'node:sqlite';

const file = process.argv[2];
if (!file) {
  console.error('用法：node scripts/account-dup-preview.mjs <数据库文件>');
  process.exit(1);
}
const db = new DatabaseSync(file, { readOnly: true });
const groups = db.prepare(`
  SELECT value AS device, COUNT(*) AS n FROM identities
  WHERE kind = 'device' GROUP BY value HAVING COUNT(*) > 1
`).all();

const lines = [`# 同设备多账号预览（只读，${new Date().toISOString()}）`, ''];
lines.push(`共 ${groups.length} 台设备有多个账号。`, '');
for (const g of groups) {
  const accounts = db.prepare(`
    SELECT a.id, a.nickname, a.created_at AS createdAt, a.last_seen AS lastSeen,
      (SELECT COUNT(*) FROM game_players gp WHERE gp.account_id = a.id) AS games,
      a.merged_into AS mergedInto
    FROM identities i JOIN accounts a ON a.id = i.account_id
    WHERE i.kind = 'device' AND i.value = ? ORDER BY a.created_at
  `).all(g.device);
  lines.push(`## 设备 ${g.device.slice(0, 8)}…（${accounts.length} 个账号）`, '');
  lines.push('| 账号 | 昵称 | 创建 | 最近在线 | 对局数 | 已合并到 |', '|---|---|---|---|---|---|');
  for (const a of accounts) {
    const d = (t) => new Date(t).toISOString().slice(0, 10);
    lines.push(`| ${a.id.slice(0, 8)} | ${a.nickname} | ${d(a.createdAt)} | ${d(a.lastSeen)} | ${a.games} | ${a.mergedInto ? a.mergedInto.slice(0, 8) : '-'} |`);
  }
  lines.push('');
}
console.log(lines.join('\n'));
db.close();
