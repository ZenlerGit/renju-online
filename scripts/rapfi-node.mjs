// 在 Node 里加载 gomoku-lab 的 Rapfi 网页版（单线程 wasm），按 Gomocup 协议问一个局面。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// dir 里要有 rapfi-single.cjs（从 gomoku-lab/public/rapfi/full 复制并改后缀，gomoku-lab 是 ESM 包，.js 不能 require）、rapfi-single.wasm、rapfi.data
export async function createRapfi(dir) {
  const js = path.join(dir, 'rapfi-single.cjs');
  const factory = require(js);
  const dataBuf = fs.readFileSync(path.join(dir, 'rapfi.data'));
  let lines = [];
  const push = (t) => { t = String(t ?? '').trim(); if (t && !t.startsWith('MESSAGE REALTIME')) lines.push(t); };
  const mod = await factory({
    wasmBinary: fs.readFileSync(path.join(dir, 'rapfi-single.wasm')),
    getPreloadedPackage: () => dataBuf.buffer.slice(dataBuf.byteOffset, dataBuf.byteOffset + dataBuf.byteLength),
    locateFile: (f) => path.join(dir, f),
    print: push, printErr: () => {}, receiveStdout: push, receiveStderr: () => {},
  });
  const send = mod.sendCommand || mod.cwrap('gomocup_loop_command', null, ['string']);
  // 裸坐标那一行引擎直接写 stdout，不走 print 回调：发命令期间截住 stdout
  const cmd = (c) => {
    lines = [];
    const write = process.stdout.write;
    process.stdout.write = (chunk, ...rest) => { String(chunk).split(/\r?\n/).forEach(push); const cb = rest.find((x) => typeof x === 'function'); if (cb) cb(); return true; };
    try { send(c); } finally { process.stdout.write = write; }
    return lines.slice();
  };
  return {
    // stones: [{row,col,p}]，toMove: 1/2；返回 {move:{row,col}, lines}
    best(stones, toMove, timeMs = 3000, rule = 2) {
      // 规则编号沿用 gomoku-lab：0 无禁手 1 标准 2 连珠。坐标 y 自下往上。
      // YXBOARD 按落子流解释（黑先交替），题目局面按要走的一方重排：黑走=全部黑再全部白，白走=1 黑+全部白+其余黑
      cmd('START 15'); cmd(`INFO RULE ${rule}`); cmd('INFO TIMEOUT_MATCH 0'); cmd('INFO TIME_LEFT 999999999');
      cmd(`INFO TIMEOUT_TURN ${timeMs}`); cmd('INFO SHOW_DETAIL 2');
      const B = stones.filter((s) => s.p === 1), W = stones.filter((s) => s.p === 2);
      const seq = toMove === 1 ? [...B, ...W] : [...B.slice(0, 1), ...W, ...B.slice(1)];
      const ent = seq.map((s) => `${s.col},${14 - s.row},${s.p}`);
      const out = cmd(`YXBOARD ${ent.join(' ')} DONE`).concat(cmd('YXNBEST 1'));
      const mv = out.map((l) => l.match(/^(\d+),(\d+)$/)).filter(Boolean).pop();
      return { move: mv ? { col: +mv[1], row: 14 - +mv[2] } : null, lines: out };
    },
  };
}
