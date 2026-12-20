// 手动联调真实 Rapfi：node --experimental-strip-types packages/engine/test/live.manual.ts <rapfi 可执行文件>
// 不参与 npm test。
import { positionFromMoves, toCoord, type Point } from '@renju/core';
import { EngineService, RapfiEngine } from '../src/index.ts';

const exe = process.argv[2];
if (!exe) throw new Error('用法：live.manual.ts <rapfi 可执行文件>');
const P = (x: number, y: number): Point => ({ x, y });
const show = (p: Point) => toCoord(p);
const lines: string[] = [];
const rapfi = new RapfiEngine({ command: exe, onLine: (l) => lines.push(l) });
const svc = new EngineService({ rapfi, log: (m) => console.log('[log]', m) });

let t = Date.now();
const r1 = await svc.botMove(positionFromMoves('freestyle', []), 4);
console.log('空棋盘 高级:', show(r1.move), r1.engine, r1.winrate, `${Date.now() - t}ms（含首次加载权重）`);

// 黑 H8 I9 J10，白 H9 H10：黑走
const opening = [P(7, 7), P(7, 6), P(8, 6), P(7, 5), P(9, 5)];
t = Date.now();
const a = await svc.analyze(positionFromMoves('renju', opening), { timeMs: 800, nbest: 3 });
console.log(`有禁 分析 ${Date.now() - t}ms:`);
for (const c of a.candidates) console.log('  ', show(c.move), 'winrate', c.winrate.toFixed(3), 'eval', c.eval, c.mate ?? '', 'depth', c.depth, 'pv', c.pv.slice(0, 6).map(show).join(' '));

// 白方必须挡的局面：黑 H8 I8 J8 K8（白先）
const four = [P(7, 7), P(0, 0), P(8, 7), P(0, 14), P(9, 7), P(14, 0), P(10, 7)];
for (const level of [2, 3, 5] as const) {
  t = Date.now();
  const m = await svc.botMove(positionFromMoves('freestyle', four), level);
  console.log(`冲四必挡 level ${level}:`, show(m.move), m.engine, `${Date.now() - t}ms`);
}

// 黑方一步成五
const win = [P(7, 7), P(0, 0), P(8, 7), P(0, 14), P(9, 7), P(14, 0), P(10, 7), P(14, 14)];
const w = await svc.analyze(positionFromMoves('freestyle', win), { timeMs: 300, nbest: 2 });
console.log('一步成五:', w.candidates.map((c) => `${show(c.move)} mate=${c.mate}`).join(', '));

// 缓存
t = Date.now();
await svc.analyze(positionFromMoves('renju', opening), { timeMs: 800, nbest: 3 });
console.log('同局面再分析（缓存）:', `${Date.now() - t}ms`);
const { execSync } = await import('node:child_process');
console.log(execSync('tasklist /fi "imagename eq pbrain-rapfi*" /fo csv /nh').toString().trim());
console.log('引擎输出示例:', lines.filter((l) => !l.startsWith('INFO')).slice(0, 8));
svc.close();
