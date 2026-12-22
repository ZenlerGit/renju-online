/**
 * 生成管理后台密码的哈希，填到服务器环境变量 ADMIN_PASSWORD_HASH 里（密码本身不进仓库）。
 *
 *   node --experimental-strip-types apps/server/scripts/hash-password.ts '你的密码'
 *
 * 输出形如 scrypt$<saltHex>$<hashHex>。
 */
import { hashPassword } from '../src/admin/auth.ts';

const pw = process.argv[2];
if (!pw) {
  console.error('用法：node --experimental-strip-types apps/server/scripts/hash-password.ts <密码>');
  process.exit(1);
}
if (pw.length < 8) console.error('提示：密码最好至少 8 位');
console.log(hashPassword(pw));
