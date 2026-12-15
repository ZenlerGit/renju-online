// 基准：随机下出 N 手的有禁手局面，量“全盘禁手点扫描”（前端提示用）和单点禁手判断（服务端落子用）的耗时。
// 用法：node --experimental-strip-types scripts/bench-forbidden.ts [局数=30]
import { Board, getRule } from '../packages/core/src/index.ts';

const rule = getRule('renju');
const GAMES = Number(process.argv[2] ?? 30);
const CHECKPOINTS = [20, 30, 40, 50, 60, 80, 100, 120, 150];

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

function scan(b: Board): { ms: number; n: number } {
  const t = performance.now();
  let n = 0;
  for (let y = 0; y < b.size; y++) for (let x = 0; x < b.size; x++) if (b.isEmpty(x, y) && rule.forbidden(b, x, y, 'black')) n++;
  return { ms: performance.now() - t, n };
}

const stats = new Map<number, number[]>();
let worstSingle = 0;
for (let g = 0; g < GAMES; g++) {
  const b = new Board();
  // 棋子集中在中间 9×9，模拟实战密集棋形
  b.place(7, 7, 'black');
  let stone: 'black' | 'white' = 'white';
  for (let n = 2; n <= 150; n++) {
    let placed = false;
    for (let tries = 0; tries < 400 && !placed; tries++) {
      const span = n < 60 ? 9 : n < 110 ? 11 : 15;
      const off = (15 - span) >> 1;
      const x = off + Math.floor(rand() * span), y = off + Math.floor(rand() * span);
      if (!b.isEmpty(x, y)) continue;
      const t = performance.now();
      const bad = rule.forbidden(b, x, y, stone);
      worstSingle = Math.max(worstSingle, performance.now() - t);
      b.place(x, y, stone);
      if (bad || rule.isWin(b, x, y, stone)) { b.remove(x, y); continue; }
      placed = true;
    }
    if (!placed) break;
    stone = stone === 'black' ? 'white' : 'black';
    if (CHECKPOINTS.includes(n)) {
      const s = scan(b).ms;
      stats.set(n, [...(stats.get(n) ?? []), s]);
    }
  }
}
console.log('手数 | 全盘禁手扫描 平均ms | 最大ms | 样本');
for (const n of CHECKPOINTS) {
  const a = stats.get(n) ?? [];
  if (!a.length) continue;
  console.log(`${n} | ${(a.reduce((s, v) => s + v, 0) / a.length).toFixed(2)} | ${Math.max(...a).toFixed(2)} | ${a.length}`);
}
console.log(`单点禁手判断最慢 ${worstSingle.toFixed(2)} ms`);
