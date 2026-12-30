/**
 * 核对讲稿里的变化：从题目局面走几步之后，轮到的一方能不能赢。
 * 用法（仓库根目录）：node tools/teach/check.mjs <题号> "<走的棋，空格分隔>" [活三或做杀的手数上限，默认 0] [每层毫秒，默认 15000]
 * 例：node tools/teach/check.mjs ss-9c92d9cb04 "H10 F8" 1
 * 手数 0 只找连续冲四。「无」是这个手数内赢不了，「超时」是没算完。走到禁手会报「非法」。
 * 搜索在 scripts/vct-explain.mjs，依赖本机的 gomoku-lab。
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [, , id, line = '', depth = '0', ms = '15000'] = process.argv;
process.argv.length = 2;
const S = await import(pathToFileURL(resolve(repo, 'scripts/vct-explain.mjs')).href);
const at = (c) => (15 - Number(c.slice(1))) * 15 + c.charCodeAt(0) - 65;

const p = JSON.parse(readFileSync(resolve(process.env.RENJU_CONTENT ?? resolve(repo, '../renju-content'), 'sanshou/puzzles.json'), 'utf8')).puzzles.find((x) => x.id === id);
if (!p) throw new Error(`题库里没有 ${id}`);
const b = new S.Board(15);
for (const c of p.black) b.put(at(c), S.BLACK);
for (const c of p.white) b.put(at(c), S.WHITE);
const sides = p.side === 'black' ? [S.BLACK, S.WHITE] : [S.WHITE, S.BLACK];
const moves = line.split(' ').filter(Boolean);
moves.forEach((c, i) => {
  if (!b.legal(at(c), sides[i % 2], 'renju')) {
    console.log(`${c} 非法（已有子或禁手）`);
    process.exit(1);
  }
  b.put(at(c), sides[i % 2]);
});
const side = sides[moves.length % 2];

function show(n, pad = 1) {
  if (n.type === 'four') return `冲 ${S.name(n.at)} 挡 ${S.name(n.block)} → ${show(n.child, pad)}`;
  if (n.type === 'vcf') return n.line.map((m) => S.name(m.at)).join(' ');
  const defenses = n.defenses.map((d) => `\n${'  '.repeat(pad)}防 ${S.name(d.at)} → ${show(d.child, pad + 1)}`).join('');
  return `${n.shape} ${S.name(n.at)}${defenses || '，怎么防都能连续冲四'}`;
}

for (let t = 0; t <= Number(depth); t++) {
  let result = '无';
  try {
    const n = S.makeSearch(S.budget({ timeMs: Number(ms), nodeLimit: 2e9 })).attack(b, side, t);
    if (n) result = show(n);
  } catch (e) {
    if (!(e instanceof S.BudgetExceeded)) throw e;
    result = '超时';
  }
  console.log(`轮到${side === S.BLACK ? '黑' : '白'}，${t} 手活三或做杀：${result}`);
  if (result !== '无') break;
}
