// 测试用假引擎：说 Piskvork 协议。模式由第一个参数决定：
//   ok（默认）| crash（收到局面就退出）| hang（不回应）| illegal（总是回答已有子的点）| mate
import { createInterface } from 'node:readline';

const mode = process.argv[2] ?? 'ok';
let stones = [];
let reading = null;
let nbest = 1;
const out = (s) => process.stdout.write(s + '\n');

function think() {
  if (mode === 'crash') process.exit(3);
  if (mode === 'hang') return;
  const taken = new Set(stones.map(([x, y]) => `${x},${y}`));
  const free = [];
  for (let r = 0; r < 8 && free.length < nbest; r++)
    for (let y = 7 - r; y <= 7 + r; y++)
      for (let x = 7 - r; x <= 7 + r; x++) {
        const k = `${x},${y}`;
        if (!taken.has(k) && !free.includes(k) && free.length < nbest) free.push(k);
      }
  out('MESSAGE thinking');
  // 先输出一层浅的，再输出深的，解析时应以后者为准
  for (const depth of [1, 9]) {
    free.forEach((k, i) => {
      out(`INFO PV ${i}`);
      out(`INFO DEPTH ${depth}`);
      out(`INFO EVAL ${mode === 'mate' && i === 0 ? '+M5' : 100 - i * 40}`);
      out(`INFO WINRATE ${(0.7 - i * 0.1).toFixed(3)}`);
      out(`INFO BESTLINE ${k} 0,0`);
      out('INFO PV DONE');
    });
  }
  out(mode === 'illegal' && stones[0] ? `${stones[0][0]},${stones[0][1]}` : free[0]);
  nbest = 1;
}

createInterface({ input: process.stdin }).on('line', (raw) => {
  const line = raw.trim();
  if (reading) {
    if (line === 'DONE') {
      const think_ = reading === 'BOARD';
      reading = null;
      if (think_) think();
    } else stones.push(line.split(',').map(Number));
    return;
  }
  const [cmd, arg] = line.split(/\s+/);
  switch (cmd?.toUpperCase()) {
    case 'START':
      out('OK');
      break;
    case 'BOARD':
    case 'YXBOARD':
      stones = [];
      reading = cmd.toUpperCase();
      break;
    case 'YXNBEST':
      nbest = Number(arg) || 1;
      think();
      break;
    case 'END':
      process.exit(0);
  }
});
