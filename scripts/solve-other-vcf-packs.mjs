/**
 * 批量验证并求解 D:\zProject\gomoku-lab\public\puzzles\ 下的全部纯 VCF 题目包
 * （不含 gomoku-quest，不含 kaibao 中排除的 14 个 VCT/综合题包）。
 *
 * 规则与 scripts/solve-gomoku-quest.mjs 完全一致：
 *   - 复用修复后的 isBlackForbidden()（修复同线双跳四与 recursion depth < 4）
 *   - 黑方正好五连为 five（长连 >=6 为禁手）；白方 >=5 连为 five
 *   - 有效活四 / 双四（黑非禁手、非长连，且防守方下一手不能立即连五）为 openFour
 *   - 白方冲四使黑方唯一防点落入禁手为 forbidden
 *
 * 处理流程：
 *   1. 对有给定答案（material.l / repair.line / batch.comment 正解）的题目，优先按上述规则逐步回放验证，
 *      补全精确 d、ply、endType 和完整攻防 line。
 *   2. 对仅给了长度（meta.d / repair.d / material.d / batch 标题/prompt 的手数）但无答案的题目，
 *      或答案校验未通过的题目，用 IDDFS 求解器验证并补全。
 *   3. 对完全没答案的题目（kaibao 3 个纯 VCF 文件），直接用求解器求解。
 *   4. 对求解失败或 shortest=false 的题目自动多轮放宽预算重跑（R1 -> R2 -> R3），
 *      也支持 --only-unsolved 继续放宽上限单独补跑。
 *
 * 用法（在 renju-online 根目录执行）：
 *   node scripts/solve-other-vcf-packs.mjs
 *
 * 可选参数：
 *   --src            D:\zProject\gomoku-lab\public\puzzles
 *   --out            D:\zProject\renju-online\data\vcf\other_vcf_solved.json
 *   --report         D:\zProject\renju-online\data\vcf\other_vcf_report.md
 *   --r1-nodes       20000
 *   --r1-ms          400
 *   --r2-nodes       200000
 *   --r2-ms          5000
 *   --r3-nodes       1000000
 *   --r3-ms          20000
 *   --max-d          15
 *   --skip-r2        （仅跑第 1 轮）
 *   --skip-r3        （仅跑到第 2 轮）
 *   --include-bad    （对 vcf-repair.json 中标记 bad=true 的题也尝试重跑）
 *   --only-unsolved  （读取已有 --out 文件，仅用 --r3-nodes/--r3-ms 重跑 solved=false 题目并原地更新）
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const hasFlag = (name) => args.includes(name);

const SRC_DIR = arg('--src', 'D:\\zProject\\gomoku-lab\\public\\puzzles');
const OUT_FILE = arg('--out', path.resolve(process.env.RENJU_CONTENT ?? '../renju-content', 'vcf/other_vcf_solved.json'));
const REPORT_FILE = arg('--report', path.resolve(process.env.RENJU_CONTENT ?? '../renju-content', 'vcf/other_vcf_report.md'));

const R1_NODES = Math.max(1000, Number(arg('--r1-nodes', '20000')) || 20000);
const R1_MS = Math.max(50, Number(arg('--r1-ms', '400')) || 400);
const R2_NODES = Math.max(1000, Number(arg('--r2-nodes', '200000')) || 200000);
const R2_MS = Math.max(100, Number(arg('--r2-ms', '5000')) || 5000);
const R3_NODES = Math.max(1000, Number(arg('--r3-nodes', '1000000')) || 1000000);
const R3_MS = Math.max(100, Number(arg('--r3-ms', '20000')) || 20000);
const MAX_D = Math.max(1, Number(arg('--max-d', '15')) || 15);
const SKIP_R2 = hasFlag('--skip-r2');
const SKIP_R3 = hasFlag('--skip-r3');
const INCLUDE_BAD = hasFlag('--include-bad');
const ONLY_UNSOLVED = hasFlag('--only-unsolved');

// ===== 常量 =====

const COLS = 'ABCDEFGHIJKLMNO';
const SIZE = 15;
const CELL_COUNT = SIZE * SIZE;
const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

const BATCH_SOURCES = [
  { tag: 'b1001', file: 'vcf-batch-1001.json', metaPrefix: 'b-0-' },
  { tag: 'b2002', file: 'vcf-batch-2002.json', metaPrefix: 'b-1-' },
  { tag: 'b3003', file: 'vcf-batch-3003.json', metaPrefix: 'b-2-' },
];

const MATERIAL_SOURCES = [
  { tag: 'mat', file: 'vcf-material.json', metaOffset: 0 },
  { tag: 'mat3', file: 'vcf-material-3.json', metaOffset: 1000000 },
  { tag: 'mat12', file: 'vcf-material-12.json', metaOffset: 2000000 },
];

const KAIBAO_VCF_ALLOWLIST = [
  'RenjuPortalVCF.json',
  '实战VCF_1052题.json',
  '白先VCF_puzzle.json',
];

// ===== 坐标与棋盘工具 =====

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

function parseCoords(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const re = /([A-Oa-o])(\d{1,2})/g;
  const out = [];
  let m;
  while ((m = re.exec(raw))) {
    const c = m[1].toUpperCase();
    const r = Number(m[2]);
    if (COLS.includes(c) && r >= 1 && r <= SIZE) out.push(`${c}${r}`);
  }
  return out;
}

function parseMaterialPairs(pairs) {
  if (!Array.isArray(pairs)) return [];
  const out = [];
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const row = Number(pair[0]);
    const col = Number(pair[1]);
    if (Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
      out.push(rcToCoord(row, col));
    }
  }
  return out;
}

function parseLineCoords(rawLine) {
  if (!Array.isArray(rawLine)) return [];
  const out = [];
  for (const step of rawLine) {
    if (typeof step === 'string') {
      const rc = coordToRC(step.trim());
      if (rc) out.push(rcToCoord(rc[0], rc[1]));
    } else if (Array.isArray(step) && step.length >= 2) {
      const r = Number(step[0]);
      const c = Number(step[1]);
      if (Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < SIZE && c >= 0 && c < SIZE) {
        out.push(rcToCoord(r, c));
      }
    }
  }
  return out;
}

function parseKaibaoArray(arr) {
  const black = [];
  const white = [];
  if (!Array.isArray(arr)) return { black, white };
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const m = item.trim().match(/^([A-Oa-o])(\d{1,2}),([12])$/);
    if (!m) continue;
    const c = m[1].toUpperCase();
    const r = Number(m[2]);
    if (!COLS.includes(c) || r < 1 || r > SIZE) continue;
    if (m[3] === '1') black.push(`${c}${r}`);
    else white.push(`${c}${r}`);
  }
  return { black, white };
}

function parseCommentAnswerCoords(comment) {
  if (typeof comment !== 'string' || !comment.includes('正解')) return [];
  const body = comment.split(/正解[:：]/)[1] || '';
  return parseCoords(body);
}

function parseDepthFromText(p) {
  const text = `${p.title || ''} ${p.prompt || ''}`;
  const m = text.match(/(\d+)\s*手/);
  if (m) {
    const n = Number(m[1]);
    if (n > 0 && n <= 40) return n;
  }
  return null;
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

// ===== 连珠规则与禁手判定（同步自 solve-gomoku-quest.mjs 修复版） =====

function inBounds(r, c) {
  return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
}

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

function findFourMoves(board, color) {
  const moves = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const idx = r * SIZE + c;
      if (board[idx] !== 0) continue;
      let hasNear = false;
      for (const [dr, dc] of DIRS) {
        for (const sign of [1, -1]) {
          for (let step = 1; step <= 2; step++) {
            const nr = r + dr * sign * step;
            const nc = c + dc * sign * step;
            if (inBounds(nr, nc) && board[nr * SIZE + nc] === color) {
              hasNear = true;
              break;
            }
          }
          if (hasNear) break;
        }
        if (hasNear) break;
      }
      if (!hasNear) continue;

      board[idx] = color;
      const winPts = new Set();
      let dirFourCount = 0;
      for (const [dr, dc] of DIRS) {
        const w = threatWinsInDir(board, r, c, dr, dc, color, winPts);
        if (w.length > 0) dirFourCount++;
      }
      board[idx] = 0;

      if (winPts.size === 0) continue;
      if (color === 1 && isBlackForbidden(board, r, c)) continue;

      moves.push({ idx, r, c, winPts: [...winPts], isOpenFour: winPts.size >= 2 || dirFourCount >= 2 });
    }
  }
  moves.sort((a, b) => (b.isOpenFour ? 1 : 0) - (a.isOpenFour ? 1 : 0));
  return moves;
}

// ===== 给定答案回放校验（支持“完整攻防序列”和“仅攻方序列”） =====

/**
 * 校验给定答案是否严格满足当前获胜规则：
 *   - 有效活四（黑非长连/非禁手，白随意）且对方下一手不连五 -> openFour
 *   - 成五（黑恰好 5 连，白 >=5 连）-> five
 *   - 白方冲四使黑方唯一防点落入禁手 -> forbidden
 * 返回 { ok, d, endType, line, mode, reason }
 */
function verifyGivenLine(black, white, side, givenCoords) {
  if (!Array.isArray(givenCoords) || givenCoords.length === 0) {
    return { ok: false, reason: 'empty_line' };
  }
  const attacker = side === 'white' ? 2 : 1;
  const defender = attacker === 1 ? 2 : 1;
  const board = buildBoardArray(black, white);

  // 先判定是「完整攻防交替序列」还是「仅攻方序列」
  const mode = tryReplay(board, attacker, defender, givenCoords, true);
  if (mode.ok) return { ...mode, mode: 'alternating' };

  const board2 = buildBoardArray(black, white);
  const attOnly = tryReplay(board2, attacker, defender, givenCoords, false);
  if (attOnly.ok) return { ...attOnly, mode: 'attacker_only' };

  return { ok: false, reason: mode.reason || attOnly.reason || 'invalid_line' };
}

function tryReplay(board, attacker, defender, coords, alternating) {
  const fullLine = [];
  let attMoves = 0;
  let i = 0;

  while (i < coords.length) {
    const coord = coords[i];
    const rc = coordToRC(coord);
    if (!rc) return { ok: false, reason: `bad_coord:${coord}` };
    const [r, c] = rc;
    const idx = r * SIZE + c;
    if (board[idx] !== 0) return { ok: false, reason: `occupied:${coord}` };

    // 防守方是否已经有立即成五点
    const defWins = findImmediateWins(board, defender);
    if (defWins.length >= 2) return { ok: false, reason: 'defender_double_win' };
    if (defWins.length === 1 && defWins[0] !== idx) {
      // 如果这一手直接成五则允许，否则没有堵住对方冲四
      board[idx] = attacker;
      const instantWin = isWinAt(board, r, c, attacker);
      board[idx] = 0;
      if (!instantWin) return { ok: false, reason: `ignored_def_threat:${coord}` };
    }

    // 黑方落子不能是禁手（恰好五连优先）
    if (attacker === 1 && isBlackForbidden(board, r, c)) {
      return { ok: false, reason: `attacker_forbidden:${coord}` };
    }

    board[idx] = attacker;
    attMoves += 1;
    fullLine.push(rcToCoord(r, c));

    // 1. 直接成五
    if (isWinAt(board, r, c, attacker)) {
      return { ok: true, d: attMoves, endType: 'five', line: fullLine };
    }

    // 2. 统计冲四 / 活四 / 双四威胁
    const winPts = new Set();
    let dirFourCount = 0;
    for (const [dr, dc] of DIRS) {
      const w = threatWinsInDir(board, r, c, dr, dc, attacker, winPts);
      if (w.length > 0) dirFourCount++;
    }
    if (winPts.size === 0) {
      return { ok: false, reason: `not_a_four:${coord}` };
    }

    const isOpenFour = winPts.size >= 2 || dirFourCount >= 2;
    if (isOpenFour) {
      // 前面已检查过防守方没有立即成五点（或本手已经堵住唯一防点），故对方下一手不可能连五
      return { ok: true, d: attMoves, endType: 'openFour', line: fullLine };
    }

    // 3. 单威胁点：防守方必须堵 blockIdx
    const blockIdx = [...winPts][0];
    const br = Math.floor(blockIdx / SIZE);
    const bc = blockIdx % SIZE;
    const blockCoord = rcToCoord(br, bc);

    // 白抓禁：黑方唯一防点是禁手 -> 白胜
    if (defender === 1 && isBlackForbidden(board, br, bc)) {
      return { ok: true, d: attMoves, endType: 'forbidden', line: fullLine };
    }

    // 确定防守手坐标
    if (alternating) {
      if (i + 1 >= coords.length) {
        return { ok: false, reason: 'incomplete_line' };
      }
      const nextRc = coordToRC(coords[i + 1]);
      if (!nextRc) return { ok: false, reason: `bad_def_coord:${coords[i + 1]}` };
      if (nextRc[0] * SIZE + nextRc[1] !== blockIdx) {
        return { ok: false, reason: `wrong_def_block:${coords[i + 1]}!=expected:${blockCoord}` };
      }
      i += 2;
    } else {
      i += 1;
    }

    // 执行防守方堵点，若反杀成五则本路线失败
    if (board[blockIdx] !== 0) return { ok: false, reason: `block_occupied:${blockCoord}` };
    board[blockIdx] = defender;
    if (isWinAt(board, br, bc, defender)) {
      return { ok: false, reason: `defender_counter_win:${blockCoord}` };
    }
    fullLine.push(blockCoord);
  }

  return { ok: false, reason: 'line_ended_without_win' };
}

// ===== IDDFS 求解器（与 solve-gomoku-quest.mjs 完全一致） =====

function solveVCF(board, attacker, targetD = MAX_D, maxNodes = 20000, maxMs = 400) {
  const defender = attacker === 1 ? 2 : 1;
  const startMs = Date.now();
  const deadline = startMs + maxMs;
  let nodes = 0;
  let aborted = false;

  const initWins = findImmediateWins(board, attacker);
  if (initWins.length > 0) {
    const fIdx = initWins[0];
    return {
      d: 1,
      endType: 'five',
      line: [rcToCoord(Math.floor(fIdx / SIZE), fIdx % SIZE)],
      shortest: true,
      nodes: 1,
      elapsedMs: Date.now() - startMs,
      aborted: false,
    };
  }

  function dfs(remainingMoves, totalMoves, pathCoords) {
    if (aborted) return null;
    nodes++;
    if (nodes > maxNodes || ((nodes & 63) === 0 && Date.now() > deadline)) {
      aborted = true;
      return null;
    }

    const defWins = findImmediateWins(board, defender);
    if (defWins.length >= 2) return null;

    let candidates;
    if (defWins.length === 1) {
      const fIdx = defWins[0];
      const fr = Math.floor(fIdx / SIZE);
      const fc = fIdx % SIZE;
      board[fIdx] = attacker;
      if (isWinAt(board, fr, fc, attacker)) {
        board[fIdx] = 0;
        return {
          d: totalMoves - remainingMoves + 1,
          endType: 'five',
          line: [...pathCoords, rcToCoord(fr, fc)],
        };
      }
      const winPts = new Set();
      let dirFourCount = 0;
      for (const [dr, dc] of DIRS) {
        const w = threatWinsInDir(board, fr, fc, dr, dc, attacker, winPts);
        if (w.length > 0) dirFourCount++;
      }
      board[fIdx] = 0;
      if (winPts.size === 0) return null;
      if (attacker === 1 && isBlackForbidden(board, fr, fc)) return null;
      candidates = [{ idx: fIdx, r: fr, c: fc, winPts: [...winPts], isOpenFour: winPts.size >= 2 || dirFourCount >= 2 }];
    } else {
      candidates = findFourMoves(board, attacker);
    }

    for (const mv of candidates) {
      if (aborted) return null;
      const usedMove = totalMoves - remainingMoves + 1;
      const mvCoord = rcToCoord(mv.r, mv.c);

      if (mv.isOpenFour) {
        return {
          d: usedMove,
          endType: 'openFour',
          line: [...pathCoords, mvCoord],
        };
      }

      const blockIdx = mv.winPts[0];
      const br = Math.floor(blockIdx / SIZE);
      const bc = blockIdx % SIZE;

      if (defender === 1) {
        board[mv.idx] = attacker;
        const blockIsForbidden = isBlackForbidden(board, br, bc);
        board[mv.idx] = 0;
        if (blockIsForbidden) {
          return {
            d: usedMove,
            endType: 'forbidden',
            line: [...pathCoords, mvCoord],
          };
        }
      }

      if (remainingMoves <= 1) continue;

      board[mv.idx] = attacker;
      board[blockIdx] = defender;
      const defCounterWin = isWinAt(board, br, bc, defender);
      if (defCounterWin) {
        board[blockIdx] = 0;
        board[mv.idx] = 0;
        continue;
      }

      pathCoords.push(mvCoord, rcToCoord(br, bc));
      const res = dfs(remainingMoves - 1, totalMoves, pathCoords);
      pathCoords.pop();
      pathCoords.pop();

      board[blockIdx] = 0;
      board[mv.idx] = 0;
      if (res) return res;
    }
    return null;
  }

  let priorLayerTruncated = false;
  for (let limit = 1; limit <= targetD; limit++) {
    aborted = false;
    const res = dfs(limit, limit, []);
    if (res) {
      return {
        ...res,
        shortest: !priorLayerTruncated,
        nodes,
        elapsedMs: Date.now() - startMs,
        aborted: false,
      };
    }
    if (aborted) {
      priorLayerTruncated = true;
      break;
    }
  }
  return null;
}

// ===== 工具函数 =====

function readJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0.0s';
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m${s}s`;
}

function fmtPct(num, den) {
  if (!den) return '0.0%';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function classifyKind(side, endType) {
  if (side === 'black') return 'black_five';
  if (endType === 'forbidden') return 'white_forbidden';
  return 'white_five';
}

function loadAllEntries() {
  const meta = readJson(path.join(SRC_DIR, 'vcf-meta.json')) || {};
  const repair = readJson(path.join(SRC_DIR, 'vcf-repair.json')) || {};
  const entries = [];

  function makeEntry(base) {
    return {
      id: base.id,
      source: base.source,
      metaKey: base.metaKey || null,
      side: base.side,
      black: base.black,
      white: base.white,
      repairBad: Boolean(base.repairBad),
      hasGivenAnswer: Boolean(base.givenCoords && base.givenCoords.length > 0),
      givenCoords: base.givenCoords || null,
      givenAnswerSource: base.givenAnswerSource || null,
      givenD: base.givenD ?? null,
      metaD: base.metaD ?? null,
      metaEndType: base.metaEndType ?? null,
      repairD: base.repairD ?? null,
      repairEndType: base.repairEndType ?? null,
      solved: false,
      method: null, // 'answer_verified' | 'solver_with_d' | 'solver_no_answer' | 'skipped_repair_bad'
      answerVerifyFailed: false,
      answerVerifyReason: null,
      d: null,
      ply: null,
      endType: null,
      kind: null,
      line: null,
      shortest: false,
      dDiffFromGiven: null, // d - givenD
      dDiffFromMeta: null,  // d - metaD
      endTypeMatchMeta: null,
      round: null,
      nodes: 0,
      elapsedMs: 0,
    };
  }

  // 1. vcf-batch-1001 / 2002 / 3003
  for (const { tag, file, metaPrefix } of BATCH_SOURCES) {
    const data = readJson(path.join(SRC_DIR, file));
    const list = Array.isArray(data?.puzzles) ? data.puzzles : Array.isArray(data) ? data : [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const side = p.side === 'white' || p.side === 2 ? 'white' : 'black';
      const black = parseCoords(p.blackStones);
      const white = parseCoords(p.whiteStones);
      const metaKey = `${metaPrefix}${i}`;
      const m = meta[metaKey] || null;
      const rep = repair[metaKey] || null;

      let givenCoords = null;
      let givenAnswerSource = null;
      if (rep && !rep.bad && Array.isArray(rep.line) && rep.line.length > 0) {
        givenCoords = parseLineCoords(rep.line);
        givenAnswerSource = 'repair.line';
      } else {
        const cCoords = parseCommentAnswerCoords(p.comment);
        if (cCoords.length > 0) {
          givenCoords = cCoords;
          givenAnswerSource = 'comment';
        }
      }

      const textD = parseDepthFromText(p);
      const repD = rep && !rep.bad && Number.isFinite(Number(rep.d)) && Number(rep.d) > 0 ? Number(rep.d) : null;
      const metaD = m && Number.isFinite(Number(m.d)) && Number(m.d) > 0 ? Number(m.d) : null;

      entries.push(
        makeEntry({
          id: `${tag}-${i + 1}`,
          source: file,
          metaKey,
          side,
          black,
          white,
          repairBad: Boolean(rep && rep.bad),
          givenCoords,
          givenAnswerSource,
          givenD: repD ?? textD ?? metaD,
          metaD,
          metaEndType: m?.e || null,
          repairD: repD,
          repairEndType: rep?.e || null,
        })
      );
    }
  }

  // 2. vcf-material / vcf-material-3 / vcf-material-12
  for (const { tag, file, metaOffset } of MATERIAL_SOURCES) {
    const data = readJson(path.join(SRC_DIR, file));
    const items = Array.isArray(data?.items) ? data.items : [];
    for (let idx = 0; idx < items.length; idx++) {
      const p = items[idx];
      const itemIndex = Number.isFinite(Number(p.i)) ? Number(p.i) : idx;
      const side = p.a === 'white' || p.a === 2 ? 'white' : 'black';
      const black = parseMaterialPairs(p.b);
      const white = parseMaterialPairs(p.w);
      const metaKey = `m-${metaOffset + itemIndex}`;
      const m = meta[metaKey] || null;
      const rep = repair[metaKey] || null;

      let givenCoords = null;
      let givenAnswerSource = null;
      if (rep && !rep.bad && Array.isArray(rep.line) && rep.line.length > 0) {
        givenCoords = parseLineCoords(rep.line);
        givenAnswerSource = 'repair.line';
      } else if (Array.isArray(p.l) && p.l.length > 0) {
        givenCoords = parseLineCoords(p.l);
        givenAnswerSource = 'material.l';
      }

      const rawD = Number.isFinite(Number(p.d)) && Number(p.d) > 0 ? Number(p.d) : null;
      const repD = rep && !rep.bad && Number.isFinite(Number(rep.d)) && Number(rep.d) > 0 ? Number(rep.d) : null;
      const metaD = m && Number.isFinite(Number(m.d)) && Number(m.d) > 0 ? Number(m.d) : null;

      entries.push(
        makeEntry({
          id: `${tag}-${itemIndex}`,
          source: file,
          metaKey,
          side,
          black,
          white,
          repairBad: Boolean(rep && rep.bad),
          givenCoords,
          givenAnswerSource,
          givenD: repD ?? rawD ?? metaD,
          metaD,
          metaEndType: m?.e || null,
          repairD: repD,
          repairEndType: rep?.e || null,
        })
      );
    }
  }

  // 3. kaibao 纯 VCF 白名单 3 个文件
  const kaibaoDir = path.join(SRC_DIR, 'kaibao');
  if (fs.existsSync(kaibaoDir)) {
    for (const file of KAIBAO_VCF_ALLOWLIST) {
      const fullPath = path.join(kaibaoDir, file);
      if (!fs.existsSync(fullPath)) continue;
      const data = readJson(fullPath);
      const sourceName = `kaibao/${file}`;
      const baseTag = file.replace(/\.json$/i, '');

      if (data && Array.isArray(data.puzzles)) {
        for (let i = 0; i < data.puzzles.length; i++) {
          const p = data.puzzles[i];
          const coords = parseCoords(p.stones);
          const black = [];
          const white = [];
          coords.forEach((c, idx) => (idx % 2 === 0 ? black.push(c) : white.push(c)));
          const side = p.side === 2 || file.includes('白先') ? 'white' : 'black';
          const textD = parseDepthFromText(p);
          entries.push(
            makeEntry({
              id: `kb-${baseTag}-${i + 1}`,
              source: sourceName,
              side,
              black,
              white,
              givenD: textD,
            })
          );
        }
      } else if (Array.isArray(data)) {
        for (let i = 0; i < data.length; i++) {
          const arr = data[i];
          if (!Array.isArray(arr) || arr.length === 0) continue;
          const { black, white } = parseKaibaoArray(arr);
          if (!black.length && !white.length) continue;
          const side = file.includes('白先')
            ? 'white'
            : file.includes('黑先')
              ? 'black'
              : black.length > white.length
                ? 'white'
                : 'black';
          entries.push(
            makeEntry({
              id: `kb-${baseTag}-${i + 1}`,
              source: sourceName,
              side,
              black,
              white,
            })
          );
        }
      }
    }
  }

  return entries;
}

function finalizeFields(e) {
  e.kind = e.solved ? classifyKind(e.side, e.endType) : null;
  e.dDiffFromGiven = e.solved && e.givenD !== null ? e.d - e.givenD : null;
  e.dDiffFromMeta = e.solved && e.metaD !== null ? e.d - e.metaD : null;
  e.endTypeMatchMeta = e.solved && e.metaEndType ? e.endType === e.metaEndType : null;
}

function applySolution(e, res, roundNo, method) {
  e.solved = true;
  e.method = method;
  e.d = res.d;
  e.ply = res.d * 2 - 1;
  e.endType = res.endType;
  e.line = res.line;
  e.shortest = Boolean(res.shortest);
  e.round = roundNo;
  e.nodes = res.nodes ?? 0;
  e.elapsedMs = res.elapsedMs ?? 0;
  finalizeFields(e);
}

// ===== 统计与报告 =====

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

  function acc(b, e) {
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
  }

  for (const e of entries) {
    if (!byFile[e.source]) byFile[e.source] = createFileStats();
    acc(byFile[e.source], e);
    acc(overall, e);
  }

  return { overall, byFile };
}

function generateMarkdownReport(stats, metaInfo) {
  const lines = [];
  lines.push('# 其他 VCF 题目包验证与求解报告');
  lines.push('');
  lines.push(`- 生成时间：\`${metaInfo.generatedAt}\``);
  lines.push(`- 源目录：\`${metaInfo.sourceDir}\``);
  lines.push(`- 求解预算：R1 \`${metaInfo.round1.maxNodes}\` / \`${metaInfo.round1.maxMs}ms\`，R2 \`${metaInfo.round2 ? `${metaInfo.round2.maxNodes} / ${metaInfo.round2.maxMs}ms` : '跳过'}\`，R3 \`${metaInfo.round3 ? `${metaInfo.round3.maxNodes} / ${metaInfo.round3.maxMs}ms` : '跳过'}\`，最大搜索手数 \`d <= ${metaInfo.maxD}\``);
  lines.push(`- 总体：共 **${stats.overall.total}** 题（含 \`repair.bad\` 跳过 **${stats.overall.repairBadSkipped}** 题）| 成功 **${stats.overall.solved}** (${fmtPct(stats.overall.solved, stats.overall.total - stats.overall.repairBadSkipped)}) | 失败 **${stats.overall.unsolved}** | 答案直验 **${stats.overall.answerVerified}** | 给定长度求解 **${stats.overall.solverWithD}** | 无答案求解 **${stats.overall.solverNoAnswer}**`);
  lines.push('');
  lines.push('## 各文件统计明细');
  lines.push('');
  lines.push('| 文件 | 总题数 | repair坏题跳过 | 成功 | 失败 | 答案直验 | 答案校验失败重解 | 胜法(five/openFour/forbidden) | 攻方(黑/白) |');
  lines.push('| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- | :--- |');

  for (const [file, s] of Object.entries(stats.byFile)) {
    const et = `${s.byEndType.five || 0}/${s.byEndType.openFour || 0}/${s.byEndType.forbidden || 0}`;
    const sd = `${s.bySide.black || 0}/${s.bySide.white || 0}`;
    lines.push(`| \`${file}\` | ${s.total} | ${s.repairBadSkipped} | ${s.solved} | ${s.unsolved} | ${s.answerVerified} | ${s.answerVerifyFailed} | ${et} | ${sd} |`);
  }

  lines.push('');
  lines.push('## 与原步数 / `vcf-meta.json` 对照');
  lines.push('');
  lines.push('| 文件 | 与原 `d` 一致 | 更短 | 更长 | 与 `meta.e` 一致 | 与 `meta.e` 不同 |');
  lines.push('| :--- | ---: | ---: | ---: | ---: | ---: |');
  for (const [file, s] of Object.entries(stats.byFile)) {
    lines.push(`| \`${file}\` | ${s.dMatchGiven} | ${s.dShorterGiven} | ${s.dLongerGiven} | ${s.endTypeMatchMeta} | ${s.endTypeMismatchMeta} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function printSummary(stats) {
  console.log('\n========== 各文件验证与求解报告 ==========');
  const o = stats.overall;
  console.log(
    `总题数: ${o.total} | repair坏题跳过: ${o.repairBadSkipped} | 成功: ${o.solved} (${fmtPct(o.solved, o.total - o.repairBadSkipped)}) | 失败: ${o.unsolved}`
  );
  console.log(
    `来源拆解: 答案直验 ${o.answerVerified} (答案校验失败转求解 ${o.answerVerifyFailed}) | 有长度转求解 ${o.solverWithD} | 无答案求解 ${o.solverNoAnswer}`
  );
  console.log(
    `胜法分布: five=${o.byEndType.five || 0} | openFour=${o.byEndType.openFour || 0} | forbidden=${o.byEndType.forbidden || 0}`
  );
  console.log(
    `原d对照: 一致=${o.dMatchGiven} | 更短=${o.dShorterGiven} | 更长=${o.dLongerGiven} | meta.e一致=${o.endTypeMatchMeta} | meta.e不同=${o.endTypeMismatchMeta}\n`
  );

  for (const [file, s] of Object.entries(stats.byFile)) {
    console.log(
      `  ${file.padEnd(28)} 总${String(s.total).padStart(4)} | 坏跳过${String(s.repairBadSkipped).padStart(3)} | 成功${String(s.solved).padStart(4)} | 失败${String(s.unsolved).padStart(4)} | 直验${String(s.answerVerified).padStart(4)} | 胜法(${s.byEndType.five || 0}/${s.byEndType.openFour || 0}/${s.byEndType.forbidden || 0})`
    );
  }
}

function runSolverRound(entries, indices, roundNo, maxNodes, maxMs, label) {
  if (indices.length === 0) return;
  console.log(`\n[${label}] 待处理 ${indices.length} 题（单题上限 ${maxNodes} 节点 / ${maxMs}ms，最大 d=${MAX_D}）...`);
  const start = Date.now();
  let newlySolved = 0;
  let newlyShortest = 0;
  let stillUnsolved = 0;

  for (let k = 0; k < indices.length; k++) {
    const e = entries[indices[k]];
    if (!e.black.length && !e.white.length) {
      stillUnsolved += 1;
      continue;
    }
    const attacker = e.side === 'white' ? 2 : 1;
    const board = buildBoardArray(e.black, e.white);
    const searchD = e.givenD !== null ? Math.max(MAX_D, e.givenD) : MAX_D;
    const res = solveVCF(board, attacker, searchD, maxNodes, maxMs);
    if (res) {
      const wasUnsolved = !e.solved;
      const wasNotShortest = !e.shortest;
      const method = e.givenD !== null && !e.hasGivenAnswer ? 'solver_with_d' : e.hasGivenAnswer ? 'solver_with_d' : 'solver_no_answer';
      if (wasUnsolved || res.d < e.d || (res.d === e.d && res.shortest)) {
        applySolution(e, res, roundNo, method);
      }
      if (wasUnsolved) newlySolved += 1;
      if (wasNotShortest && e.shortest) newlyShortest += 1;
    } else if (!e.solved) {
      stillUnsolved += 1;
    }

    const step = roundNo === 1 ? 200 : 50;
    if ((k + 1) % step === 0 || k === indices.length - 1) {
      const elapsed = (Date.now() - start) / 1000;
      const rate = (k + 1) / Math.max(elapsed, 0.001);
      const eta = Math.max(0, (indices.length - k - 1) / rate);
      console.log(
        `  [R${roundNo}] ${k + 1}/${indices.length} | 新解 ${newlySolved} | 新最短 ${newlyShortest} | 仍未解 ${stillUnsolved} | 用时 ${formatDuration(elapsed)} | 预计剩余 ${formatDuration(eta)}`
      );
    }
  }
}

function main() {
  let entries;

  if (ONLY_UNSOLVED) {
    if (!fs.existsSync(OUT_FILE)) {
      console.error(`未找到已有结果文件：${OUT_FILE}`);
      process.exit(1);
    }
    console.log(`[补跑模式] 读取已有结果：${OUT_FILE}`);
    const existing = readJson(OUT_FILE);
    entries = Array.isArray(existing?.problems) ? existing.problems : [];
    const targetIndices = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.method === 'skipped_repair_bad' && !INCLUDE_BAD) continue;
      if (!e.solved) targetIndices.push(i);
    }
    console.log(`共读取 ${entries.length} 题，待补跑未解题 ${targetIndices.length} 道`);
    runSolverRound(entries, targetIndices, 3, R3_NODES, R3_MS, '补跑 Round 3');
  } else {
    console.log(`加载题目包：${SRC_DIR}`);
    entries = loadAllEntries();
    console.log(`共加载 ${entries.length} 道题`);

    // 阶段 0：标记 repair.bad 并优先验证所有带答案的题目
    let repairBadCount = 0;
    let ansChecked = 0;
    let ansOk = 0;
    let ansFail = 0;
    const solverQueue = [];

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.repairBad && !INCLUDE_BAD) {
        e.method = 'skipped_repair_bad';
        repairBadCount += 1;
        continue;
      }
      if (e.hasGivenAnswer) {
        ansChecked += 1;
        const v = verifyGivenLine(e.black, e.white, e.side, e.givenCoords);
        if (v.ok) {
          applySolution(e, { d: v.d, endType: v.endType, line: v.line, shortest: false, nodes: 0, elapsedMs: 0 }, 0, 'answer_verified');
          ansOk += 1;
          continue;
        } else {
          e.answerVerifyFailed = true;
          e.answerVerifyReason = v.reason;
          ansFail += 1;
        }
      }
      solverQueue.push(i);
    }

    console.log(
      `[阶段 0 答案校验] repair.bad 跳过 ${repairBadCount} 题 | 检查带答案 ${ansChecked} 题（通过 ${ansOk} / 失败转求解 ${ansFail}）| 进入求解队列 ${solverQueue.length} 题`
    );

    // 阶段 1：Round 1 快跑
    runSolverRound(entries, solverQueue, 1, R1_NODES, R1_MS, 'Round 1');

    // 阶段 2：Round 2 放宽重跑未解或 shortest=false（仅限需要求解器处理的题）
    if (!SKIP_R2) {
      const r2Queue = [];
      for (const i of solverQueue) {
        const e = entries[i];
        if (!e.solved || !e.shortest) r2Queue.push(i);
      }
      runSolverRound(entries, r2Queue, 2, R2_NODES, R2_MS, 'Round 2');
    }

    // 阶段 3：Round 3 继续放宽重跑仍未解的题
    if (!SKIP_R3) {
      const r3Queue = [];
      for (const i of solverQueue) {
        if (!entries[i].solved) r3Queue.push(i);
      }
      runSolverRound(entries, r3Queue, 3, R3_NODES, R3_MS, 'Round 3');
    }
  }

  const stats = buildStats(entries);
  printSummary(stats);

  const metaInfo = {
    sourceDir: SRC_DIR,
    generatedAt: new Date().toISOString(),
    maxD: MAX_D,
    includeBad: INCLUDE_BAD,
    round1: { maxNodes: R1_NODES, maxMs: R1_MS },
    round2: SKIP_R2 ? null : { maxNodes: R2_NODES, maxMs: R2_MS },
    round3: SKIP_R3 ? null : { maxNodes: R3_NODES, maxMs: R3_MS },
    overall: stats.overall,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(
    OUT_FILE,
    JSON.stringify({ meta: metaInfo, statsByFile: stats.byFile, problems: entries }, null, 2),
    'utf8'
  );
  fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true });
  fs.writeFileSync(REPORT_FILE, generateMarkdownReport(stats, metaInfo), 'utf8');

  console.log(`\n结果 JSON 已写入：${OUT_FILE}`);
  console.log(`统计报告已写入：${REPORT_FILE}`);
}

main();
