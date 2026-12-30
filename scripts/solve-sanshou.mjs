/**
 * 给三手胜题库补答案：内容目录（RENJU_CONTENT，默认仓库旁边的 renju-content）sanshou/puzzles.json 里没答案的题，用 Rapfi 解，答案直接写回去。
 *
 *   node scripts/solve-sanshou.mjs [--jobs 8] [--ms 10000] [--limit 5]
 *
 * --jobs 同时几个进程，--ms 每题最多想多久，--limit 只跑前几道。再跑一次只会算还没答案的题。
 * 引擎说必胜还不算：双方都由引擎接着下，每手按网站的规则检查（占用、禁手），攻方真的连五才写进答案。
 * 写入时带上 answerBy：engine 是引擎下赢的，proof 是对手每种防法都证明过的。
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Board, getRule, parseCoord, toCoord } from '../packages/core/src/index.ts';
import { createRapfi } from './rapfi-node.mjs';

const SELF = fileURLToPath(import.meta.url);
const FILE = resolve(process.env.RENJU_CONTENT ?? resolve(dirname(SELF), '../../renju-content'), 'sanshou/puzzles.json');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const MS = Number(arg('--ms', '10000'));
const JOBS = Number(arg('--jobs', '8'));
const LIMIT = Number(arg('--limit', 'Infinity'));
const MAX_MOVES = 100;

/** 解一道题，返回从题目局面到攻方连五的完整着法；解不出返回 null */
function solve(rapfi, puzzle) {
  const board = new Board();
  const stones = [];
  const put = (pt, stone) => {
    board.place(pt.x, pt.y, stone);
    stones.push({ row: pt.y, col: pt.x, p: stone === 'black' ? 1 : 2 });
  };
  for (const stone of ['black', 'white']) for (const c of puzzle[stone]) put(parseCoord(c), stone);
  const rule = getRule('renju');
  const line = [];
  let stone = puzzle.side;
  while (line.length < MAX_MOVES) {
    const attacking = stone === puzzle.side;
    const { move, win } = rapfi.best(stones, stone === 'black' ? 1 : 2, line.length === 0 ? MS : attacking ? 4000 : 500);
    if (!move || (line.length === 0 && !win)) return null;
    const pt = { x: move.col, y: move.row };
    if (!board.isEmpty(pt.x, pt.y) || rule.forbidden(board, pt.x, pt.y, stone)) return null;
    put(pt, stone);
    line.push(toCoord(pt));
    if (rule.isWin(board, pt.x, pt.y, stone)) return attacking ? line : null;
    stone = stone === 'black' ? 'white' : 'black';
  }
  return null;
}

if (process.argv.includes('--worker')) {
  const rapfi = await createRapfi();
  process.send({ ready: true });
  process.on('message', (puzzle) => process.send({ id: puzzle.id, answer: solve(rapfi, puzzle) }));
} else {
  const data = JSON.parse(readFileSync(FILE, 'utf8'));
  // 子数对不上正常对局的题，引擎读不了
  const todo = data.puzzles.filter((p) => !p.answer.length && p.black.length - p.white.length === (p.side === 'black' ? 0 : 1)).slice(0, LIMIT);
  const byId = new Map(todo.map((p) => [p.id, p]));
  const total = todo.length;
  const save = () => writeFileSync(FILE, `{"format":"renju-sanshou","version":1,"puzzles":[\n${data.puzzles.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`);
  let done = 0;
  let solved = 0;
  await Promise.all(
    Array.from({ length: Math.min(JOBS, total) }, () => new Promise((ok, fail) => {
      const child = spawn(process.execPath, [SELF, '--worker', '--ms', String(MS)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
      let current = null;
      child.on('message', (m) => {
        if (m.id) {
          done++;
          if (m.answer) {
            solved++;
            Object.assign(byId.get(m.id), { answer: m.answer, answerBy: 'engine' });
          }
          if (done % 50 === 0) {
            save();
            console.log(`${done} / ${total}，解出 ${solved}`);
          }
        }
        current = todo.shift() ?? null;
        if (current) child.send(current);
        else child.disconnect(), child.kill(), ok();
      });
      child.on('exit', (code) => current && fail(new Error(`解「${current.set}」第 ${current.no} 题时进程退出（${code}）`)));
    })),
  );
  save();
  console.log(`跑完 ${total} 题，解出 ${solved}；题库共 ${data.puzzles.length} 题，有答案 ${data.puzzles.filter((p) => p.answer.length).length}`);
}
