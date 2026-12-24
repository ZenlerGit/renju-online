/**
 * 量拟人机器人的棋力和思考时间：让它和「中等」「困难」下连珠规则，各执黑一半。
 *
 *   node scripts/bench-human.mjs [--jobs 4] [--seconds 50] [--profile '{"nodes":20000}']
 *
 * --jobs 同时几个进程，--seconds 到点不再开新的一盘，--profile 覆盖默认性格里的几项。
 * 开局 3 手在天元附近随机，避免每盘一样。
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Board, DEFAULT_HUMAN_PROFILE, getRule, positionFromMoves } from '../packages/core/src/index.ts';
import { boardLines, decideHuman, forcedBlock, humanThinkMs, localMove, markWin } from '../packages/engine/src/browser.ts';
import { createRapfi } from './rapfi-node.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const SECONDS = Number(arg('--seconds', '50'));
const JOBS = Number(arg('--jobs', '4'));
const RULE = 'renju';

async function play(rapfi, profile, foe, humanBlack, times) {
  const analyze = async (rule, moves, o) => {
    const pos = positionFromMoves(rule, moves);
    return rapfi.analyze(boardLines(pos), o).map((c) => markWin(pos, c));
  };
  const rule = getRule(RULE);
  const board = new Board();
  const moves = [];
  for (let n = 0; n < 225; n++) {
    const stone = n % 2 ? 'white' : 'black';
    const pos = positionFromMoves(RULE, moves);
    let move;
    if (n === 0) move = { x: 7, y: 7 };
    else if (n < 3) {
      do move = { x: 6 + Math.floor(Math.random() * 3) + (n === 2 ? Math.floor(Math.random() * 3) - 1 : 0), y: 6 + Math.floor(Math.random() * 3) };
      while (!board.isEmpty(move.x, move.y));
    } else if ((stone === 'black') === humanBlack) {
      const d = await decideHuman({ rule: RULE, moves, profile }, analyze);
      move = d.move;
      times.push(humanThinkMs(d.ease, profile) / 1000);
    } else if (foe === '中等') move = localMove(pos, 3);
    else {
      // 房间里「困难」的做法：7.5 万步，前 3 个候选里差 5% 以内随机
      const block = forcedBlock(pos);
      const cs = block ? [{ move: block.move, winrate: 0.5 }] : await analyze(RULE, moves, { nodes: 75_000, maxMs: 10_000, nbest: 3 });
      const pool = cs.filter((c) => !(c.mate < 0) && cs[0].winrate - c.winrate <= 0.05);
      move = (cs[0].mate !== undefined || !pool.length ? cs[0] : pool[Math.floor(Math.random() * pool.length)]).move;
    }
    if (!move || rule.forbidden(board, move.x, move.y, stone)) return stone === 'black' === humanBlack ? 0 : 1;
    board.place(move.x, move.y, stone);
    moves.push(move);
    if (rule.isWin(board, move.x, move.y, stone)) return stone === 'black' === humanBlack ? 1 : 0;
  }
  return 0.5;
}

if (process.argv.includes('--worker')) {
  const profile = { ...DEFAULT_HUMAN_PROFILE, ...JSON.parse(arg('--profile', '{}')) };
  const rapfi = await createRapfi();
  const end = Date.now() + SECONDS * 1000;
  const out = { 中等: [], 困难: [], times: [] };
  for (let i = Number(arg('--worker')); Date.now() < end; i++) {
    const foe = i % 2 ? '困难' : '中等';
    out[foe].push(await play(rapfi, profile, foe, i % 4 < 2, out.times));
  }
  process.send(out, () => process.exit(0));
} else {
  const all = await Promise.all(
    Array.from({ length: JOBS }, (_, i) => new Promise((ok, fail) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2), '--worker', String(i)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
      child.on('message', ok);
      child.on('exit', (code) => code && fail(new Error(`进程退出（${code}）`)));
    })),
  );
  for (const foe of ['中等', '困难']) {
    const r = all.flatMap((o) => o[foe]);
    console.log(`对${foe}：${r.length} 盘，得分率 ${Math.round((100 * r.reduce((a, b) => a + b, 0)) / r.length)}%`);
  }
  const t = all.flatMap((o) => o.times).sort((a, b) => a - b);
  const q = (p) => t[Math.floor(p * (t.length - 1))].toFixed(1);
  console.log(`思考时间（${t.length} 手）：10% ${q(0.1)} 秒，一半 ${q(0.5)} 秒，90% ${q(0.9)} 秒，最长 ${q(1)} 秒`);
}
