/**
 * 反向五子棋小引擎和网站现有的反向机器人对打。
 * node scripts/reverse/versus.ts [局数 40] [每手毫秒 200] [机器人档次 3] [分数文件]
 * 每两局用同一个随机开局，双方换先。
 */
import { readFileSync } from 'node:fs';
import type { Position, Stone } from '../../packages/core/src/index.ts';
import { localMove } from '../../packages/engine/src/local.ts';
import { CELLS, ReverseEngine, WEIGHT_SIZE, type Side } from '../../packages/engine/src/reverse.ts';

const [games = 40, ms = 200, level = 3] = process.argv.slice(2, 5).map(Number);
const file = process.argv[5];
const bytes = file ? readFileSync(file) : null;
const engine = new ReverseEngine(bytes ? new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)) : new Float32Array(WEIGHT_SIZE));

const total = { win: 0, loss: 0, draw: 0, plies: 0, nodes: 0, depth: 0, thinks: 0 };
let opening: number[] = [];
for (let g = 0; g < games; g++) {
  if (g % 2 === 0) {
    opening = [];
    while (opening.length < 4) {
      const c = (4 + Math.floor(Math.random() * 7)) * 15 + 4 + Math.floor(Math.random() * 7);
      if (!opening.includes(c)) opening.push(c);
    }
  }
  const mine = (g % 2) as Side;
  const b = engine.board;
  engine.reset();
  const played: number[] = [];
  let winner = -1;
  while (played.length < CELLS) {
    const s = (played.length % 2) as Side;
    let c: number;
    if (played.length < opening.length) c = opening[played.length]!;
    else if (s === mine) {
      const r = engine.think(s, { ms });
      c = r.move;
      total.nodes += r.nodes;
      total.depth += r.depth;
      total.thinks++;
    } else {
      const names: Stone[] = ['black', 'white'];
      const pos = { rule: 'reverse', stones: played.map((q, i) => ({ x: q % 15, y: Math.floor(q / 15), stone: names[i % 2]! })), toMove: names[s]! } as Position;
      const p = localMove(pos, level)!;
      c = p.y * 15 + p.x;
    }
    const five = b.makesFive(c, s);
    b.place(c, s);
    played.push(c);
    if (five) {
      winner = 1 - s;
      break;
    }
  }
  if (winner < 0) total.draw++;
  else if (winner === mine) total.win++;
  else total.loss++;
  total.plies += played.length;
  while (played.length) {
    const c = played.pop()!;
    b.remove(c, (played.length % 2) as Side);
  }
}
console.log(`小引擎 ${total.win} 胜 ${total.loss} 负 ${total.draw} 和；平均 ${(total.plies / games).toFixed(0)} 手，每手看 ${Math.round(total.nodes / total.thinks)} 个局面、${(total.depth / total.thinks).toFixed(1)} 层`);
