/**
 * 用 Rapfi（本地 pbrain-rapfi.exe 或 gomocalc/gomoku-lab 的 rapfi-single.js WASM）
 * 补解 D:\zProject\renju-online\data\vcf\other_vcf_solved.json 中仍为 solved=false 的题目。
 *
 * 特点：
 *   1. 支持两种后端：
 *      - 原生 exe（推荐，最快）：--exe D:\path\to\pbrain-rapfi.exe
 *      - Node 直接加载 WASM（默认回退）：--engine-js D:\zProject\renju\gomocalc\rapfi-single.js
 *        （也可指向 D:\zProject\gomoku-lab\public\rapfi\full\rapfi-single.js）
 *   2. 严格回放验证：Rapfi 返回的 PV（支持 MESSAGE PV / INFO BESTLINE / INFO PV）
 *      必须通过与 solve-gomoku-quest.mjs / solve-other-vcf-packs.mjs 完全一致的
 *      verifyGivenLine()（含修复后同线双跳四与 depth<4 的 isBlackForbidden()）。
 *   3. 增量 Checkpoint：每完成 --checkpoint 题（默认 20）原地安全写盘一次，随时 Ctrl+C 不丢进度。
 *   4. 支持先跑 --limit 5 测试验证，再全量运行。
 *
 * 用法（在 renju-online 根目录执行）：
 *   node scripts/solve-unsolved-with-rapfi.mjs --limit 5
 *   node scripts/solve-unsolved-with-rapfi.mjs --time-ms 5000 --max-d 20
 *   node scripts/solve-unsolved-with-rapfi.mjs --exe D:\tools\pbrain-rapfi.exe --time-ms 8000
 *
 * 可选参数：
 *   --in           内容目录的 vcf/other_vcf_solved.json
 *   --out          默认同 --in（原地更新）
 *   --exe          原生 pbrain-rapfi.exe 路径（可选；传入后优先走子进程 stdin/stdout）
 *   --engine-js    rapfi-single.js 路径（默认 D:\zProject\renju\gomocalc\rapfi-single.js）
 *   --data-file    rapfi.data 路径（默认与 --engine-js 同目录自动探测）
 *   --time-ms      单题预算毫秒（默认 5000）
 *   --max-d        搜索最大攻方手数（默认 20）
 *   --threads      Rapfi 线程数（原生 exe 有效，默认 1）
 *   --hash-mb      置换表 MB（默认 128）
 *   --checkpoint   每解多少题写盘一次（默认 20）
 *   --limit        仅跑前 N 道未解题（默认 0=全部）
 *   --include-bad  是否也跑 method=skipped_repair_bad 的题
 *   --mode         search | vcf（默认 search：兼容普通搜索+VCF/VCT 杀棋）
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const hasFlag = (name) => args.includes(name);

const IN_FILE = path.resolve(arg('--in', path.join(process.env.RENJU_CONTENT ?? '../renju-content', 'vcf/other_vcf_solved.json')));
const OUT_FILE = path.resolve(arg('--out', IN_FILE));
const EXE_PATH = arg('--exe', '');
const ENGINE_JS = arg('--engine-js', 'D:\\zProject\\renju\\gomocalc\\rapfi-single.js');
const DATA_FILE = arg('--data-file', '');
const TIME_MS = Math.max(200, Number(arg('--time-ms', '5000')) || 5000);
const MAX_D = Math.max(1, Number(arg('--max-d', '20')) || 20);
const THREADS = Math.max(1, Number(arg('--threads', '1')) || 1);
const HASH_MB = Math.max(16, Number(arg('--hash-mb', '128')) || 128);
const CHECKPOINT_EVERY = Math.max(1, Number(arg('--checkpoint', '20')) || 20);
const LIMIT = Math.max(0, Number(arg('--limit', '0')) || 0);
const INCLUDE_BAD = hasFlag('--include-bad');
const MODE = arg('--mode', 'search'); // 'search' | 'vcf'

// ===== 坐标与棋盘工具 =====

const COLS = 'ABCDEFGHIJKLMNO';
const SIZE = 15;
const CELL_COUNT = SIZE * SIZE;
const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

function coordToRC(coord) {
  if (typeof coord !== 'string' || coord.length < 2) return null;
  const col = COLS.indexOf(coord[0].toUpperCase());
  const rank = Number(coord.slice(1));
  const row = SIZE - rank;
  if (col < 0 || !Number.isInteger(row) || row < 0 || row >= SIZE) return null;
  return [row, col];
}

function rcToCoord(r, c) {
  return `${COLS[c]}${SIZE - r}`;
}

function inBounds(r, c) {
  return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
}

function buildBoardArray(black, white) {
  const board = new Int8Array(CELL_COUNT);
  for (const coord of black) {
    const rc = coordToRC(coord);
    if (rc) board[rc[0] * SIZE + rc[1]] = 1;
  }
  for (const coord of white) {
    const rc = coordToRC(coord);
    if (rc) board[rc[0] * SIZE + rc[1]] = 2;
  }
  return board;
}

// ===== 连珠规则与禁手判定（与 solve-other-vcf-packs.mjs 修复版一致） =====

function countLine(board, r, c, dr, dc, color) {
  let cnt = 1;
  let nr = r + dr;
  let nc = c + dc;
  while (inBounds(nr, nc) && board[nr * SIZE + nc] === color) {
    cnt++;
    nr += dr;
    nc += dc;
  }
  nr = r - dr;
  nc = c - dc;
  while (inBounds(nr, nc) && board[nr * SIZE + nc] === color) {
    cnt++;
    nr -= dr;
    nc -= dc;
  }
  return cnt;
}

function isWinAt(board, r, c, color) {
  for (const [dr, dc] of DIRS) {
    const cnt = countLine(board, r, c, dr, dc, color);
    if (color === 1 ? cnt === 5 : cnt >= 5) return true;
  }
  return false;
}

function isOverlineAt(board, r, c) {
  for (const [dr, dc] of DIRS) {
    if (countLine(board, r, c, dr, dc, 1) >= 6) return true;
  }
  return false;
}

function threatWinsInDir(board, r, c, dr, dc, color, seenSet) {
  const wins = [];
  for (let s = -4; s <= 4; s++) {
    if (s === 0) continue;
    const nr = r + dr * s;
    const nc = c + dc * s;
    if (!inBounds(nr, nc)) continue;
    const idx = nr * SIZE + nc;
    if (board[idx] !== 0) continue;
    if (seenSet && seenSet.has(idx)) continue;
    board[idx] = color;
    const cnt = countLine(board, nr, nc, dr, dc, color);
    board[idx] = 0;
    if (color === 1 ? cnt === 5 : cnt >= 5) {
      if (seenSet) seenSet.add(idx);
      wins.push(idx);
    }
  }
  return wins;
}

function isBlackForbidden(board, r, c, depth = 0) {
  const idx = r * SIZE + c;
  if (board[idx] !== 0) return false;
  board[idx] = 1;
  // 正好五连优先获胜，不算禁手
  if (isWinAt(board, r, c, 1)) {
    board[idx] = 0;
    return false;
  }
  if (isOverlineAt(board, r, c)) {
    board[idx] = 0;
    return true;
  }
  let fourCount = 0;
  let threeCount = 0;
  for (const [dr, dc] of DIRS) {
    const wins = threatWinsInDir(board, r, c, dr, dc, 1, null);
    if (wins.length >= 2) {
      // 连续 4 子两头空才是 1 个真活四；否则如 B.BBB.B / BB.BB.BB 为同线双跳四（四四禁手）
      const runLen = countLine(board, r, c, dr, dc, 1);
      fourCount += runLen === 4 && wins.length === 2 ? 1 : 2;
    } else if (wins.length === 1) {
      fourCount++;
    } else if (depth < 4) {
      if (formsOpenThreeInDir(board, r, c, dr, dc, depth + 1)) {
        threeCount++;
      }
    }
  }
  board[idx] = 0;
  return fourCount >= 2 || threeCount >= 2;
}

function formsOpenThreeInDir(board, r, c, dr, dc, depth) {
  for (let s = -4; s <= 4; s++) {
    if (s === 0) continue;
    const nr = r + dr * s;
    const nc = c + dc * s;
    if (!inBounds(nr, nc)) continue;
    const idx = nr * SIZE + nc;
    if (board[idx] !== 0) continue;
    board[idx] = 1;
    let isOpenFour = false;
    if (!isOverlineAt(board, nr, nc) && countLine(board, nr, nc, dr, dc, 1) === 4) {
      const wins = threatWinsInDir(board, nr, nc, dr, dc, 1, null);
      if (wins.length === 2) {
        isOpenFour = true;
      }
    }
    board[idx] = 0;
    if (isOpenFour && !isBlackForbidden(board, nr, nc, depth)) {
      return true;
    }
  }
  return false;
}

function findImmediateWins(board, color) {
  const wins = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const idx = r * SIZE + c;
      if (board[idx] !== 0) continue;
      board[idx] = color;
      const ok = isWinAt(board, r, c, color);
      board[idx] = 0;
      if (ok) wins.push(idx);
    }
  }
  return wins;
}

/**
 * 严格回放验证候选序列（兼容攻防交替与仅攻方序列）。
 * 返回 { ok, d, endType, line, reason }
 */
function verifyGivenLine(black, white, side, coords) {
  if (!Array.isArray(coords) || coords.length === 0) {
    return { ok: false, reason: 'empty_line' };
  }
  const attacker = side === 'white' ? 2 : 1;
  const defender = attacker === 1 ? 2 : 1;

  const tryReplay = (attackOnlyMode) => {
    const b = buildBoardArray(black, white);
    const outLine = [];
    let attMoves = 0;

    for (let i = 0; i < coords.length; i++) {
      const coord = coords[i];
      const rc = coordToRC(coord);
      if (!rc) return { ok: false, reason: `bad_coord:${coord}` };
      const [r, c] = rc;
      const idx = r * SIZE + c;
      if (b[idx] !== 0) return { ok: false, reason: `occupied:${coord}` };

      const isAttackTurn = attackOnlyMode ? true : i % 2 === 0;
      const color = isAttackTurn ? attacker : defender;

      if (color === 1 && isBlackForbidden(b, r, c)) {
        if (!isAttackTurn) {
          return { ok: false, reason: `defender_forbidden_unexpected:${coord}` };
        }
        return { ok: false, reason: `attacker_forbidden:${coord}` };
      }

      if (isAttackTurn) {
        const defWins = findImmediateWins(b, defender);
        if (defWins.length >= 2) return { ok: false, reason: `defender_has_double_win_before:${coord}` };

        b[idx] = attacker;
        attMoves += 1;
        outLine.push(rcToCoord(r, c));

        if (isWinAt(b, r, c, attacker)) {
          return { ok: true, d: attMoves, endType: 'five', line: outLine };
        }

        const winPts = new Set();
        let dirFourCount = 0;
        for (const [dr, dc] of DIRS) {
          const w = threatWinsInDir(b, r, c, dr, dc, attacker, winPts);
          if (w.length > 0) dirFourCount++;
        }

        if (winPts.size === 0) {
          return { ok: false, reason: `not_a_four:${coord}` };
        }

        if (winPts.size >= 2 || dirFourCount >= 2) {
          if (defWins.length === 1 && defWins[0] !== idx) {
            return {
              ok: false,
              reason: `missed_defender_five:${rcToCoord(Math.floor(defWins[0] / SIZE), defWins[0] % SIZE)}`,
            };
          }
          return { ok: true, d: attMoves, endType: 'openFour', line: outLine };
        }

        const blockIdx = [...winPts][0];
        const br = Math.floor(blockIdx / SIZE);
        const bc = blockIdx % SIZE;

        if (defWins.length === 1 && defWins[0] !== idx) {
          return {
            ok: false,
            reason: `missed_defender_five:${rcToCoord(Math.floor(defWins[0] / SIZE), defWins[0] % SIZE)}`,
          };
        }

        if (defender === 1 && isBlackForbidden(b, br, bc)) {
          return { ok: true, d: attMoves, endType: 'forbidden', line: outLine };
        }

        if (attackOnlyMode) {
          b[blockIdx] = defender;
          if (isWinAt(b, br, bc, defender)) {
            return { ok: false, reason: `defender_counter_win:${rcToCoord(br, bc)}` };
          }
          outLine.push(rcToCoord(br, bc));
        } else if (i === coords.length - 1) {
          return { ok: false, reason: 'incomplete_vcf_line' };
        } else {
          const nextRc = coordToRC(coords[i + 1]);
          if (!nextRc || nextRc[0] * SIZE + nextRc[1] !== blockIdx) {
            return { ok: false, reason: `wrong_defense:${coords[i + 1]}_expected_${rcToCoord(br, bc)}` };
          }
        }
      } else {
        b[idx] = defender;
        outLine.push(rcToCoord(r, c));
        if (isWinAt(b, r, c, defender)) {
          return { ok: false, reason: `defender_won:${coord}` };
        }
      }
    }
    return { ok: false, reason: 'no_terminal_win' };
  };

  const r1 = tryReplay(false);
  if (r1.ok) return r1;
  if (coords.length >= 2) {
    const r2 = tryReplay(true);
    if (r2.ok) return r2;
  }
  return r1;
}

// ===== 坐标解析（Gomocup 输出 -> A1..O15） =====

function parseGomocupCoordToken(tok) {
  if (!tok) return null;
  const s = tok.trim();
  const mXY = s.match(/^(\d{1,2}),(\d{1,2})$/);
  if (mXY) {
    const c = Number(mXY[1]);
    const y = Number(mXY[2]);
    const r = SIZE - 1 - y;
    if (c >= 0 && c < SIZE && r >= 0 && r < SIZE) return rcToCoord(r, c);
    return null;
  }
  const mAlg = s.match(/^([A-Oa-o])(\d{1,2})$/);
  if (mAlg) {
    const col = mAlg[1].toUpperCase();
    const rank = Number(mAlg[2]);
    if (COLS.includes(col) && rank >= 1 && rank <= SIZE) return `${col}${rank}`;
  }
  return null;
}

function extractPvFromMessages(lines) {
  let bestPv = [];
  let bestScore = '';
  let lastMove = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const direct = parseGomocupCoordToken(line);
    if (direct) {
      lastMove = direct;
      continue;
    }
    if (/^INFO\s+EVAL\s+/i.test(line)) {
      bestScore = line.replace(/^INFO\s+EVAL\s+/i, '').trim();
      continue;
    }
    if (/^INFO\s+BESTLINE\s+/i.test(line)) {
      const tokens = line.replace(/^INFO\s+BESTLINE\s+/i, '').trim().split(/\s+/);
      const coords = [];
      for (const t of tokens) {
        const c = parseGomocupCoordToken(t);
        if (c) coords.push(c);
      }
      if (coords.length > 0) bestPv = coords;
      continue;
    }
    if (/^INFO\s+PV\s+/i.test(line)) {
      const tokens = line.replace(/^INFO\s+PV\s+/i, '').trim().split(/\s+/);
      const coords = [];
      for (const t of tokens) {
        const c = parseGomocupCoordToken(t);
        if (c) coords.push(c);
      }
      if (coords.length > 0) bestPv = coords;
      continue;
    }
    if (/^MESSAGE\b/i.test(line)) {
      const mEv = line.match(/\bEV\s+([+\-]?\w+)/i);
      if (mEv) bestScore = mEv[1];
      const mPv = line.match(/\bPV\s+(.+)$/i);
      if (mPv) {
        const tokens = mPv[1].split(/\s+/);
        const coords = [];
        for (const t of tokens) {
          const c = parseGomocupCoordToken(t);
          if (c) coords.push(c);
          else break;
        }
        if (coords.length > 0) bestPv = coords;
      }
    }
  }
  return { pv: bestPv, move: lastMove, score: bestScore };
}

// ===== Rapfi 引擎适配器：1) 原生 exe =====

function createNativeRapfi(exePath) {
  const proc = spawn(exePath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  const waiters = [];

  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (waiters.length > 0) {
        const w = waiters[0];
        w.lines.push(line);
        if (w.done(line)) {
          waiters.shift();
          clearTimeout(w.timer);
          w.resolve(w.lines);
        }
      }
    }
  });

  const send = (cmd) => {
    proc.stdin.write(`${cmd}\n`);
  };

  const sendAndWait = (cmd, doneFn, timeoutMs) =>
    new Promise((resolve) => {
      const w = {
        lines: [],
        done: doneFn,
        resolve,
        timer: setTimeout(() => {
          const idx = waiters.indexOf(w);
          if (idx >= 0) waiters.splice(idx, 1);
          resolve(w.lines);
        }, timeoutMs),
      };
      waiters.push(w);
      send(cmd);
    });

  return {
    name: `native:${path.basename(exePath)}`,
    async init() {
      await sendAndWait(`START ${SIZE}`, (l) => /^OK\b/i.test(l.trim()), 15000);
      send(`INFO rule 4`);
      send(`INFO thread_num ${THREADS}`);
      send(`INFO hash_size ${HASH_MB * 1024}`);
      send(`INFO timeout_match 0`);
      send(`INFO time_left 999999999`);
      send(`INFO max_depth ${MAX_D * 2}`);
    },
    async solvePosition(black, white, side, timeMs) {
      send(`INFO timeout_turn ${timeMs}`);
      const ownColor = side === 'white' ? 2 : 1;
      const cmdLines = ['BOARD'];
      for (const coord of black) {
        const rc = coordToRC(coord);
        if (rc) cmdLines.push(`${rc[1]},${SIZE - 1 - rc[0]},${ownColor === 1 ? 1 : 2}`);
      }
      for (const coord of white) {
        const rc = coordToRC(coord);
        if (rc) cmdLines.push(`${rc[1]},${SIZE - 1 - rc[0]},${ownColor === 2 ? 1 : 2}`);
      }
      cmdLines.push('DONE');
      const lines = await sendAndWait(
        cmdLines.join('\n'),
        (l) => /^\d{1,2},\d{1,2}$/.test(l.trim()) || /^ERROR\b/i.test(l.trim()),
        timeMs + 5000
      );
      return extractPvFromMessages(lines);
    },
    close() {
      try {
        send('END');
        proc.kill();
      } catch {
        // ignore
      }
    },
  };
}

// ===== Rapfi 引擎适配器：2) 本地 Emscripten rapfi-single.js (WASM) =====

async function createWasmRapfi(engineJsPath, dataFileOverride) {
  if (!fs.existsSync(engineJsPath)) {
    throw new Error(`未找到 rapfi-single.js：${engineJsPath}`);
  }
  const dir = path.dirname(engineJsPath);
  const wasmPath = path.join(dir, path.basename(engineJsPath).replace(/\.js$/i, '.wasm'));
  const dataPath = dataFileOverride || path.join(dir, path.basename(engineJsPath).replace(/\.js$/i, '.data'));

  let outLines = [];
  const moduleFactory = require(engineJsPath);

  if (typeof moduleFactory !== 'function') {
    throw new Error(
      `${engineJsPath} 不是标准的模块化 Emscripten factory；请改用 --exe 指定原生 pbrain-rapfi.exe，或指向支持 Node 的 rapfi-single.js。`
    );
  }

  // 只保留 PV / EVAL / 坐标 / ERROR 等关键行，丢弃大量 REALTIME/NODES/SPEED 进度输出，防止 JS 堆 OOM
  const pushLine = (raw) => {
    const text = String(raw ?? '').trim();
    if (!text) return;
    if (text.startsWith('MESSAGE REALTIME')) return;
    if (
      text.startsWith('INFO NODES') ||
      text.startsWith('INFO TOTALNODES') ||
      text.startsWith('INFO TOTALTIME') ||
      text.startsWith('INFO SPEED') ||
      text.startsWith('INFO DEPTH') ||
      text.startsWith('INFO SELDEPTH') ||
      text.startsWith('INFO WINRATE') ||
      text.startsWith('INFO NUMPV')
    ) {
      return;
    }
    if (outLines.length >= 200) outLines.shift();
    outLines.push(text);
  };

  let dataArrayBuffer = null;
  if (fs.existsSync(dataPath)) {
    const buf = fs.readFileSync(dataPath);
    dataArrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
  const wasmBinary = fs.existsSync(wasmPath) ? fs.readFileSync(wasmPath) : undefined;

  const mod = await moduleFactory({
    noInitialRun: false,
    wasmBinary,
    getPreloadedPackage: (remotePackageName) => {
      if (dataArrayBuffer && String(remotePackageName).endsWith('.data')) return dataArrayBuffer;
      return null;
    },
    locateFile: (file) => {
      if (file.endsWith('.wasm') && fs.existsSync(wasmPath)) return wasmPath;
      if (file.endsWith('.data') && fs.existsSync(dataPath)) return dataPath;
      return path.join(dir, file);
    },
    receiveStdout: pushLine,
    receiveStderr: () => {},
    print: pushLine,
    printErr: () => {},
  });

  const sendCommand = mod.sendCommand || mod.cwrap?.('gomocup_loop_command', null, ['string']);
  if (!sendCommand) {
    throw new Error('WASM 模块未导出 sendCommand / gomocup_loop_command');
  }

  const runCmd = (cmd) => {
    outLines = [];
    sendCommand(cmd);
    return outLines.slice();
  };

  return {
    name: `wasm:${path.basename(engineJsPath)}`,
    async init() {
      runCmd(`START ${SIZE}`);
      runCmd(`INFO RULE 4`);
      runCmd(`INFO MAX_MEMORY ${Math.min(HASH_MB, 64) * 1024 * 1024}`);
      runCmd(`INFO TIMEOUT_MATCH 0`);
      runCmd(`INFO TIME_LEFT 999999999`);
      runCmd(`INFO MAX_DEPTH ${MAX_D * 2}`);
      runCmd(`INFO SHOW_DETAIL 2`);
    },
    async solvePosition(black, white, side, timeMs) {
      runCmd(`START ${SIZE}`);
      runCmd(`INFO RULE 4`);
      runCmd(`INFO MAX_MEMORY ${Math.min(HASH_MB, 64) * 1024 * 1024}`);
      runCmd(`INFO TIMEOUT_MATCH 0`);
      runCmd(`INFO TIME_LEFT 999999999`);
      runCmd(`INFO TIMEOUT_TURN ${timeMs}`);
      runCmd(`INFO MAX_DEPTH ${MAX_D * 2}`);
      runCmd(`INFO SHOW_DETAIL 2`);
      const ownColor = side === 'white' ? 2 : 1;
      const entries = [];
      for (const coord of black) {
        const rc = coordToRC(coord);
        if (rc) entries.push(`${rc[1]},${SIZE - 1 - rc[0]},${ownColor === 1 ? 1 : 2}`);
      }
      for (const coord of white) {
        const rc = coordToRC(coord);
        if (rc) entries.push(`${rc[1]},${SIZE - 1 - rc[0]},${ownColor === 2 ? 1 : 2}`);
      }
      const lines = [];
      lines.push(...runCmd(`YXBOARD${entries.length ? ` ${entries.join(' ')}` : ''} DONE`));
      lines.push(...runCmd(MODE === 'vcf' ? 'YXVCT' : 'YXNBEST 1'));
      return extractPvFromMessages(lines);
    },
    close() {
      try {
        runCmd('END');
      } catch {
        // ignore
      }
    },
  };
}

// ===== 统计与写盘 =====

function classifyKind(side, endType) {
  if (side === 'black') return 'black_five';
  if (endType === 'forbidden') return 'white_forbidden';
  return 'white_five';
}

function finalizeFields(e) {
  e.kind = e.solved ? classifyKind(e.side, e.endType) : null;
  e.dDiffFromGiven = e.solved && e.givenD !== null ? e.d - e.givenD : null;
  e.dDiffFromMeta = e.solved && e.metaD !== null ? e.d - e.metaD : null;
  e.endTypeMatchMeta = e.solved && e.metaEndType ? e.endType === e.metaEndType : null;
}

function createFileStats() {
  return {
    total: 0,
    repairBadSkipped: 0,
    solved: 0,
    unsolved: 0,
    shortest: 0,
    answerVerified: 0,
    answerVerifyFailed: 0,
    solverWithD: 0,
    solverNoAnswer: 0,
    rapfiSolved: 0,
    dMatchGiven: 0,
    dShorterGiven: 0,
    dLongerGiven: 0,
    dMatchMeta: 0,
    dMismatchMeta: 0,
    endTypeMatchMeta: 0,
    endTypeMismatchMeta: 0,
    bySide: { black: 0, white: 0 },
    byEndType: { five: 0, openFour: 0, forbidden: 0 },
    byKind: { black_five: 0, white_five: 0, white_forbidden: 0 },
  };
}

function buildStats(entries) {
  const byFile = {};
  const overall = createFileStats();
  const acc = (b, e) => {
    b.total += 1;
    if (e.method === 'skipped_repair_bad') {
      b.repairBadSkipped += 1;
      return;
    }
    if (e.answerVerifyFailed) b.answerVerifyFailed += 1;
    if (e.solved) {
      b.solved += 1;
      if (e.shortest) b.shortest += 1;
      if (e.method === 'answer_verified') b.answerVerified += 1;
      else if (e.method === 'solver_with_d') b.solverWithD += 1;
      else if (e.method === 'solver_no_answer') b.solverNoAnswer += 1;
      else if (e.method === 'rapfi_verified') b.rapfiSolved += 1;

      if (e.dDiffFromGiven === 0) b.dMatchGiven += 1;
      else if (e.dDiffFromGiven !== null && e.dDiffFromGiven < 0) b.dShorterGiven += 1;
      else if (e.dDiffFromGiven !== null && e.dDiffFromGiven > 0) b.dLongerGiven += 1;
      if (e.dDiffFromMeta === 0) b.dMatchMeta += 1;
      else if (e.dDiffFromMeta !== null) b.dMismatchMeta += 1;
      if (e.endTypeMatchMeta === true) b.endTypeMatchMeta += 1;
      else if (e.endTypeMatchMeta === false) b.endTypeMismatchMeta += 1;
      b.bySide[e.side] = (b.bySide[e.side] || 0) + 1;
      if (e.endType) b.byEndType[e.endType] = (b.byEndType[e.endType] || 0) + 1;
      if (e.kind) b.byKind[e.kind] = (b.byKind[e.kind] || 0) + 1;
    } else {
      b.unsolved += 1;
    }
  };
  for (const e of entries) {
    if (!byFile[e.source]) byFile[e.source] = createFileStats();
    acc(byFile[e.source], e);
    acc(overall, e);
  }
  return { overall, byFile };
}

function saveProgress(data, entries, backendName) {
  const stats = buildStats(entries);
  const meta = {
    ...(data.meta || {}),
    generatedAt: new Date().toISOString(),
    rapfiPass: {
      backend: backendName,
      timeMs: TIME_MS,
      maxD: MAX_D,
      mode: MODE,
      ranAt: new Date().toISOString(),
    },
    overall: stats.overall,
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify({ meta, statsByFile: stats.byFile, problems: entries }, null, 2), 'utf8');
  return stats;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0.0s';
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m${s}s`;
}

async function main() {
  if (!fs.existsSync(IN_FILE)) {
    console.error(`未找到输入文件：${IN_FILE}（请先等 solve-other-vcf-packs.mjs 跑完写盘）`);
    process.exit(1);
  }
  const data = JSON.parse(fs.readFileSync(IN_FILE, 'utf8'));
  const entries = Array.isArray(data.problems) ? data.problems : [];

  let targets = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.method === 'skipped_repair_bad' && !INCLUDE_BAD) continue;
    if (!e.solved) targets.push(i);
  }
  if (LIMIT > 0) targets = targets.slice(0, LIMIT);

  console.log(`读取：${IN_FILE}（共 ${entries.length} 题，待 Rapfi 补解 ${targets.length} 题）`);
  if (targets.length === 0) {
    console.log('没有需要补解的题目。');
    return;
  }

  const engine = EXE_PATH
    ? createNativeRapfi(EXE_PATH)
    : await createWasmRapfi(ENGINE_JS, DATA_FILE);

  console.log(`启动引擎：${engine.name} | 单题 ${TIME_MS}ms | 最大 d=${MAX_D} | checkpoint=${CHECKPOINT_EVERY}`);
  await engine.init();

  const start = Date.now();
  let newlySolved = 0;
  let verifyFailed = 0;
  let noPv = 0;

  try {
    for (let k = 0; k < targets.length; k++) {
      const idx = targets[k];
      const e = entries[idx];
      const t0 = Date.now();
      const result = await engine.solvePosition(e.black, e.white, e.side, TIME_MS);
      const elapsedMs = Date.now() - t0;

      if (result.pv && result.pv.length > 0) {
        const v = verifyGivenLine(e.black, e.white, e.side, result.pv);
        if (v.ok) {
          e.solved = true;
          e.method = 'rapfi_verified';
          e.d = v.d;
          e.ply = v.d * 2 - 1;
          e.endType = v.endType;
          e.line = v.line;
          e.shortest = false;
          e.round = 4;
          e.elapsedMs = elapsedMs;
          e.rapfiScore = result.score || null;
          finalizeFields(e);
          newlySolved += 1;
        } else {
          verifyFailed += 1;
          e.rapfiVerifyReason = v.reason;
          e.rapfiRawPv = result.pv;
          e.rapfiScore = result.score || null;
        }
      } else {
        noPv += 1;
        e.rapfiMove = result.move || null;
        e.rapfiScore = result.score || null;
      }

      if ((k + 1) % CHECKPOINT_EVERY === 0 || k === targets.length - 1) {
        const stats = saveProgress(data, entries, engine.name);
        const elapsed = (Date.now() - start) / 1000;
        const rate = (k + 1) / Math.max(elapsed, 0.001);
        const eta = Math.max(0, (targets.length - k - 1) / rate);
        console.log(
          `[Rapfi] ${k + 1}/${targets.length} | 新解 ${newlySolved} | PV校验未过 ${verifyFailed} | 无PV ${noPv} | 累计已解 ${stats.overall.solved}/${stats.overall.total - stats.overall.repairBadSkipped} | 用时 ${formatDuration(elapsed)} | 预计剩余 ${formatDuration(eta)}`
        );
      }
    }
  } finally {
    engine.close();
  }

  console.log(`\n完成！已更新：${OUT_FILE}`);
  console.log(`本轮 Rapfi 新解 ${newlySolved} / ${targets.length}（PV校验未过 ${verifyFailed}，无PV ${noPv}）`);
}

main().catch((err) => {
  console.error('运行失败：', err);
  process.exit(1);
});
