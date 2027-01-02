/**
 * 独立求解 Gomoku Quest（4,200 题）纯 VCF / 白先抓禁题库，保留严格最短的完整攻防路线（line）。
 * 复用 scripts/build-vcf-pools.mjs 中的棋盘解析、连珠禁手判定与 VCF 搜索逻辑，并改造为带
 * 严格最短性标记（shortest）与严格胜法/手数校验的迭代加深求解器（IDDFS）。
 *
 * 用法（在 renju-online 根目录执行）：
 *   node scripts/solve-gomoku-quest.mjs
 * 可选参数：
 *   --gq        D:\zProject\gomoku-quest-download\vcf_export\gomoku_quest_vcf.json
 *   --out       D:\zProject\renju-online\data\vcf\gomoku_quest_solved.json
 *   --r1-nodes  20000
 *   --r1-ms     400
 *   --r2-nodes  200000
 *   --r2-ms     5000
 *   --no-strict     （关闭严格胜法约束，允许 w* 以 openFour/five 提前结束）
 *   --skip-r2       （仅跑第一轮）
 *   --only-unsolved （从已有 --out 结果文件读取，仅重跑其中 solved=false 的题目并原地更新）
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const hasFlag = (name) => args.includes(name);

const GQ_FILE = arg('--gq', 'D:\\zProject\\gomoku-quest-download\\vcf_export\\gomoku_quest_vcf.json');
const OUT_FILE = arg('--out', path.resolve(process.env.RENJU_CONTENT ?? '../renju-content', 'vcf/gomoku_quest_solved.json'));
const R1_NODES = Math.max(1000, Number(arg('--r1-nodes', '20000')) || 20000);
const R1_MS = Math.max(50, Number(arg('--r1-ms', '400')) || 400);
const R2_NODES = Math.max(1000, Number(arg('--r2-nodes', '200000')) || 200000);
const R2_MS = Math.max(100, Number(arg('--r2-ms', '5000')) || 5000);
const STRICT_MODE = !hasFlag('--no-strict');
const SKIP_R2 = hasFlag('--skip-r2');
const ONLY_UNSOLVED = hasFlag('--only-unsolved');

// ===== 常量与分组映射 =====

const COLS = 'ABCDEFGHIJKLMNO';
const SIZE = 15;
const CELL_COUNT = SIZE * SIZE;
const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/**
 * 精确映射原分组 -> 题型分类与目标攻方手数 d（ply = 2*d - 1）
 *   bg3/bg5/bg7/bg9 → black_five, d = 2/3/4/5
 *   wg3/wg5/wg7/wg9 → white_five, d = 2/3/4/5
 *   w1/w3/w5/w7/w9  → white_forbidden, d = 1/2/3/4/5
 *   a11             → 杂项 VCF（按实际求解结果归入 black_five / white_five / white_forbidden），d = 6
 */
const SET_CONFIG = {
  bg3: { kind: 'black_five', side: 'black', targetD: 2, requiredEndType: 'non-forbidden' },
  bg5: { kind: 'black_five', side: 'black', targetD: 3, requiredEndType: 'non-forbidden' },
  bg7: { kind: 'black_five', side: 'black', targetD: 4, requiredEndType: 'non-forbidden' },
  bg9: { kind: 'black_five', side: 'black', targetD: 5, requiredEndType: 'non-forbidden' },
  wg3: { kind: 'white_five', side: 'white', targetD: 2, requiredEndType: 'non-forbidden' },
  wg5: { kind: 'white_five', side: 'white', targetD: 3, requiredEndType: 'non-forbidden' },
  wg7: { kind: 'white_five', side: 'white', targetD: 4, requiredEndType: 'non-forbidden' },
  wg9: { kind: 'white_five', side: 'white', targetD: 5, requiredEndType: 'non-forbidden' },
  w1: { kind: 'white_forbidden', side: 'white', targetD: 1, requiredEndType: 'forbidden' },
  w3: { kind: 'white_forbidden', side: 'white', targetD: 2, requiredEndType: 'forbidden' },
  w5: { kind: 'white_forbidden', side: 'white', targetD: 3, requiredEndType: 'forbidden' },
  w7: { kind: 'white_forbidden', side: 'white', targetD: 4, requiredEndType: 'forbidden' },
  w9: { kind: 'white_forbidden', side: 'white', targetD: 5, requiredEndType: 'forbidden' },
  a11: { kind: null, side: null, targetD: 6, requiredEndType: 'any' },
};

// ===== 坐标与棋盘工具（复用 build-vcf-pools.mjs） =====

function coordToRC(coord) {
  const col = COLS.indexOf(coord[0].toUpperCase());
  const rank = Number(coord.slice(1));
  const row = SIZE - rank;
  if (col < 0 || !Number.isInteger(row) || row < 0 || row >= SIZE) return null;
  return [row, col];
}

function rcToCoord(r, c) {
  return `${COLS[c]}${SIZE - r}`;
}

function parseGomokuQuestBoard(boardRows) {
  const black = [];
  const white = [];
  if (!Array.isArray(boardRows)) return { black, white };
  for (let r = 0; r < boardRows.length && r < SIZE; r++) {
    const line = boardRows[r];
    if (typeof line !== 'string') continue;
    for (let c = 0; c < line.length && c < SIZE; c++) {
      const ch = line[c];
      if (ch === 'B') black.push(rcToCoord(r, c));
      else if (ch === 'W') white.push(rcToCoord(r, c));
    }
  }
  return { black, white };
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

// ===== 连珠规则与禁手判定（复用 build-vcf-pools.mjs） =====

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

/** 统计在 (r,c) 落 color 后，在某方向上立即形成成五威胁的空点数 */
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

/** 判定黑棋在空点 (r,c) 落子是否禁手（长连 / 双四 / 双三） */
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

/** 找出 color 所有立即成五点 */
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

/** 找出攻方能形成冲四/活四威胁的候选点 */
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

function endTypeAllowed(endType, requiredEndType) {
  if (!requiredEndType || requiredEndType === 'any') return true;
  if (requiredEndType === 'forbidden') return endType === 'forbidden';
  if (requiredEndType === 'non-forbidden') return endType !== 'forbidden';
  return true;
}

/**
 * 迭代加深求解最短纯 VCF（IDDFS，从 d=1 逐层搜到 targetD）：
 *   requiredEndType: 'any' | 'forbidden' | 'non-forbidden'
 *   返回 { d, endType, line, shortest, nodes, elapsedMs, aborted }
 *   - line: 完整攻+防坐标数组，长度严格为 2 * d - 1（以攻方制胜手结尾）
 *   - shortest: 只有在 1 .. d-1 层都没有触发节点上限或超时截断时才为 true
 *   无解返回 null。
 */
function solveVCF(board, attacker, targetD = 6, maxNodes = 20000, maxMs = 400, requiredEndType = 'any') {
  const defender = attacker === 1 ? 2 : 1;
  const startMs = Date.now();
  const deadline = startMs + maxMs;
  let nodes = 0;
  let aborted = false;

  // 立即成五判断（d = 1，绝对最短）
  const initWins = findImmediateWins(board, attacker);
  if (initWins.length > 0 && endTypeAllowed('five', requiredEndType)) {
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

  function dfs(remainingMoves, totalMoves, path) {
    if (aborted) return null;
    nodes++;
    if (nodes > maxNodes || ((nodes & 63) === 0 && Date.now() > deadline)) {
      aborted = true;
      return null;
    }

    // 防守方若已经有双冲五威胁，攻方无法只靠冲四赢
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
        if (endTypeAllowed('five', requiredEndType)) {
          const moveCoord = rcToCoord(fr, fc);
          return {
            d: totalMoves - remainingMoves + 1,
            endType: 'five',
            line: [...path, moveCoord],
          };
        }
        return null;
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
        if (endTypeAllowed('openFour', requiredEndType)) {
          return {
            d: usedMove,
            endType: 'openFour',
            line: [...path, mvCoord],
          };
        }
        // 严格抓禁模式下，活四/双四不算抓禁制胜，跳过继续寻找禁手路线
        continue;
      }

      // 单威胁点：防守方必须堵 mv.winPts[0]
      const blockIdx = mv.winPts[0];
      const br = Math.floor(blockIdx / SIZE);
      const bc = blockIdx % SIZE;

      // 白抓禁：黑方唯一防点是禁手 -> 白方直接获胜
      if (defender === 1) {
        board[mv.idx] = attacker;
        const blockIsForbidden = isBlackForbidden(board, br, bc);
        board[mv.idx] = 0;
        if (blockIsForbidden) {
          if (endTypeAllowed('forbidden', requiredEndType)) {
            return {
              d: usedMove,
              endType: 'forbidden',
              line: [...path, mvCoord],
            };
          }
          // 严格非抓禁模式下，不把抓禁当作普通白先 VCF
          continue;
        }
      }

      if (remainingMoves <= 1) continue;

      // 若防守方堵点同时反杀成五，则此手无效
      board[mv.idx] = attacker;
      board[blockIdx] = defender;
      const defCounterWin = isWinAt(board, br, bc, defender);
      if (defCounterWin) {
        board[blockIdx] = 0;
        board[mv.idx] = 0;
        continue;
      }

      path.push(mvCoord, rcToCoord(br, bc));
      const res = dfs(remainingMoves - 1, totalMoves, path);
      path.pop();
      path.pop();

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

// ===== 校验与统计工具 =====

function classifyKind(setName, side, endType) {
  const cfg = SET_CONFIG[setName];
  if (cfg && cfg.kind) return cfg.kind;
  if (side === 'black') return 'black_five';
  if (endType === 'forbidden') return 'white_forbidden';
  return 'white_five';
}

function checkMatchesWinType(setName, endType) {
  const cfg = SET_CONFIG[setName];
  if (!cfg) return true;
  return endTypeAllowed(endType, cfg.requiredEndType);
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0.0s';
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m${s}s`;
}

function readJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function createBucket() {
  return {
    total: 0,
    solved: 0,
    unsolved: 0,
    shortest: 0,
    strictPass: 0,
    dMatch: 0,
    dShorter: 0,
    winTypeMatch: 0,
    winTypeMismatch: 0,
    fallbackSolved: 0,
    endTypes: {},
  };
}

function buildStats(entries) {
  const bySet = {};
  const byKind = {
    black_five: createBucket(),
    white_five: createBucket(),
    white_forbidden: createBucket(),
    a11: createBucket(),
  };
  const overall = createBucket();

  function accumulate(b, e) {
    b.total += 1;
    if (e.solved) {
      b.solved += 1;
      if (e.shortest) b.shortest += 1;
      if (e.matchesTargetD) b.dMatch += 1;
      else if (e.d < e.targetD) b.dShorter += 1;
      if (e.matchesWinType) b.winTypeMatch += 1;
      else b.winTypeMismatch += 1;
      if (e.strictPass) b.strictPass += 1;
      const et = e.endType || 'unknown';
      b.endTypes[et] = (b.endTypes[et] || 0) + 1;
    } else {
      b.unsolved += 1;
      if (e.fallback) b.fallbackSolved += 1;
    }
  }

  for (const e of entries) {
    if (!bySet[e.set]) {
      bySet[e.set] = { targetD: e.targetD, ...createBucket() };
    }
    accumulate(bySet[e.set], e);
    const kKey = e.set === 'a11' ? 'a11' : (byKind[e.kind] ? e.kind : 'a11');
    accumulate(byKind[kKey], e);
    accumulate(overall, e);
  }

  // a11 按实际求解结果细分
  const a11ByResolvedKind = {
    black_five: 0,
    white_five: 0,
    white_forbidden: 0,
    unsolved: 0,
  };
  for (const e of entries) {
    if (e.set !== 'a11') continue;
    if (!e.solved) a11ByResolvedKind.unsolved += 1;
    else a11ByResolvedKind[e.kind] = (a11ByResolvedKind[e.kind] || 0) + 1;
  }

  return {
    ...overall,
    w1Count: bySet.w1 ? bySet.w1.total : 0,
    w1Solved: bySet.w1 ? bySet.w1.solved : 0,
    w1StrictPass: bySet.w1 ? bySet.w1.strictPass : 0,
    a11ByResolvedKind,
    bySet,
    byKind,
  };
}

function fmtPct(num, den) {
  if (!den) return '0.0%';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function printSummary(stats, label) {
  console.log(`\n========== ${label} ==========`);
  console.log(`模式: ${STRICT_MODE ? '严格模式（按胜法约束求解 + 核验目标手数 d）' : '宽松模式（任意最短 VCF）'}`);
  console.log(
    `总题数: ${stats.total} | 已解: ${stats.solved} (${fmtPct(stats.solved, stats.total)}) | 未解: ${stats.unsolved} | shortest=true: ${stats.shortest} | 严格通过(最短+同d+同胜法): ${stats.strictPass} (${fmtPct(stats.strictPass, stats.total)})`
  );
  console.log(
    `对照目标 d: 恰好一致 ${stats.dMatch} | 更短 ${stats.dShorter} | 胜法一致 ${stats.winTypeMatch} | 胜法不符 ${stats.winTypeMismatch} | 严格未解但有非严格回退解 ${stats.fallbackSolved}`
  );
  console.log(
    `【特别标注】w1（白先抓禁 1 手题）: 共 ${stats.w1Count} 题 | 已解 ${stats.w1Solved} 题 | 严格通过 ${stats.w1StrictPass} 题`
  );

  console.log('\n按题型分类统计（分开统计解出数）:');
  const kindLabels = {
    black_five: 'black_five (黑先VCF)',
    white_five: 'white_five (白先VCF)',
    white_forbidden: 'white_forbidden (白先抓禁)',
    a11: 'a11 (杂项11手VCF)',
  };
  for (const [k, labelText] of Object.entries(kindLabels)) {
    const v = stats.byKind[k];
    if (!v || v.total === 0) continue;
    const etStr = Object.entries(v.endTypes)
      .map(([et, cnt]) => `${et}:${cnt}`)
      .join(', ');
    console.log(
      `  ${labelText.padEnd(28)} 总${String(v.total).padStart(4)} | 已解${String(v.solved).padStart(4)} (${fmtPct(v.solved, v.total).padStart(5)}) | 未解${String(v.unsolved).padStart(4)} | 严格通过${String(v.strictPass).padStart(4)} | 短于d:${v.dShorter}${v.fallbackSolved ? ` | 回退解:${v.fallbackSolved}` : ''}${etStr ? ` | ${etStr}` : ''}`
    );
  }
  if (stats.byKind.a11 && stats.byKind.a11.total > 0) {
    const a = stats.a11ByResolvedKind;
    console.log(
      `    └─ a11 实解归类: black_five:${a.black_five} | white_five:${a.white_five} | white_forbidden:${a.white_forbidden} | unsolved:${a.unsolved}`
    );
  }

  console.log('\n按原分组明细:');
  const setOrder = Object.keys(SET_CONFIG);
  const allSets = [...new Set([...setOrder, ...Object.keys(stats.bySet)])];
  for (const name of allSets) {
    const s = stats.bySet[name];
    if (!s) continue;
    const tag = name === 'w1' ? ' [1手题]' : '';
    const etStr = Object.entries(s.endTypes)
      .map(([k, v]) => `${k}:${v}`)
      .join(', ');
    console.log(
      `  ${name.padEnd(4)}${tag} (目标d=${s.targetD}): 总${String(s.total).padStart(4)} | 已解${String(s.solved).padStart(4)} | 未解${String(s.unsolved).padStart(4)} | 严格通过:${String(s.strictPass).padStart(4)} | 短于d:${s.dShorter}${s.fallbackSolved ? ` | 回退:${s.fallbackSolved}` : ''}${etStr ? ` | ${etStr}` : ''}`
    );
  }
}

function applySolution(e, res, roundNo) {
  e.solved = true;
  e.d = res.d;
  e.ply = res.d * 2 - 1;
  e.endType = res.endType;
  e.line = res.line;
  e.shortest = res.shortest;
  e.kind = classifyKind(e.set, e.side, res.endType);
  e.matchesTargetD = res.d === e.targetD;
  e.matchesWinType = checkMatchesWinType(e.set, res.endType);
  e.strictPass = Boolean(e.shortest && e.matchesTargetD && e.matchesWinType);
  e.round = roundNo;
  e.nodes = res.nodes;
  e.elapsedMs = res.elapsedMs;
  e.fallback = null;
}

function solveOne(e, maxNodes, maxMs) {
  const attacker = e.side === 'white' ? 2 : 1;
  const board = buildBoardArray(e.black, e.white);
  const cfg = SET_CONFIG[e.set];
  const reqEnd = STRICT_MODE && cfg ? cfg.requiredEndType : 'any';
  const res = solveVCF(board, attacker, e.targetD, maxNodes, maxMs, reqEnd);
  return { res, reqEnd, attacker, board };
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
    const unsolvedCount = entries.filter((e) => !e.solved).length;
    console.log(`共读取 ${entries.length} 题，其中待补跑未解题 ${unsolvedCount} 道 | 严格模式: ${STRICT_MODE ? '开启' : '关闭'}`);
  } else {
    if (!fs.existsSync(GQ_FILE)) {
      console.error(`未找到源题库文件：${GQ_FILE}`);
      process.exit(1);
    }

    console.log(`读取题库：${GQ_FILE}`);
    const gqData = readJson(GQ_FILE);
    const rawProblems = Array.isArray(gqData?.problems) ? gqData.problems : [];
    console.log(`共读取 ${rawProblems.length} 道题 | 严格模式: ${STRICT_MODE ? '开启' : '关闭'}`);

    entries = rawProblems.map((p, idx) => {
      const setName = p.set || 'unknown';
      const cfg = SET_CONFIG[setName] || { kind: null, side: null, targetD: 6, requiredEndType: 'any' };
      const side = cfg.side || (p.side_to_move === 'white' ? 'white' : 'black');
      const { black, white } = parseGomokuQuestBoard(p.board);
      return {
        id: `gq-${p.id || idx + 1}`,
        rawId: p.id ?? idx + 1,
        set: setName,
        lineNo: p.line ?? idx + 1,
        side,
        targetD: cfg.targetD,
        requiredEndType: cfg.requiredEndType,
        kind: cfg.kind || (side === 'black' ? 'black_five' : 'white_five'),
        black,
        white,
        solved: false,
        d: null,
        ply: null,
        endType: null,
        line: null,
        shortest: false,
        matchesTargetD: false,
        matchesWinType: false,
        strictPass: false,
        fallback: null,
        round: null,
        nodes: 0,
        elapsedMs: 0,
      };
    });

    // ===== 第一轮：快跑全量 =====
    console.log(`\n[Round 1] 全量快跑 ${entries.length} 题（单题上限 ${R1_NODES} 节点 / ${R1_MS}ms）...`);
    const r1Start = Date.now();
    let r1Solved = 0;
    let r1StrictPass = 0;
    let r1Unsolved = 0;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.black.length && !e.white.length) {
        r1Unsolved += 1;
        continue;
      }
      const { res } = solveOne(e, R1_NODES, R1_MS);
      if (res) {
        applySolution(e, res, 1);
        r1Solved += 1;
        if (e.strictPass) r1StrictPass += 1;
      } else {
        r1Unsolved += 1;
      }

      if ((i + 1) % 200 === 0 || i === entries.length - 1) {
        const elapsed = (Date.now() - r1Start) / 1000;
        const rate = (i + 1) / Math.max(elapsed, 0.001);
        const eta = Math.max(0, (entries.length - i - 1) / rate);
        console.log(
          `  [R1] ${i + 1}/${entries.length} | 已解 ${r1Solved} (严格通过 ${r1StrictPass}) / 未解 ${r1Unsolved} | 用时 ${formatDuration(elapsed)} | 预计剩余 ${formatDuration(eta)}`
        );
      }
    }
  }

  // ===== 第二轮：只对未解出或 shortest: false 的题放宽预算重跑 =====
  const retryIndices = [];
  if (!SKIP_R2) {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.solved || !e.shortest) {
        retryIndices.push(i);
      }
    }
  }

  if (retryIndices.length > 0) {
    console.log(
      `\n[Round 2] 重跑 ${retryIndices.length} 题（未解或 shortest=false，单题上限 ${R2_NODES} 节点 / ${R2_MS}ms）...`
    );
    const r2Start = Date.now();
    let r2NewlySolved = 0;
    let r2NewlyStrict = 0;
    let r2StillUnsolved = 0;

    for (let k = 0; k < retryIndices.length; k++) {
      const e = entries[retryIndices[k]];
      if (!e.black.length && !e.white.length) {
        r2StillUnsolved += 1;
        continue;
      }
      const { res, reqEnd, attacker, board } = solveOne(e, R2_NODES, R2_MS);
      if (res) {
        const wasUnsolved = !e.solved;
        const wasNotStrict = !e.strictPass;
        if (wasUnsolved || res.d < e.d || (res.d === e.d && res.shortest)) {
          applySolution(e, res, 2);
        }
        if (wasUnsolved) r2NewlySolved += 1;
        if (wasNotStrict && e.strictPass) r2NewlyStrict += 1;
      } else {
        if (!e.solved) {
          r2StillUnsolved += 1;
          // 严格模式下没找到对应胜法的解时，补跑一次无约束求解作为排查参考（fallback）
          if (STRICT_MODE && reqEnd !== 'any') {
            const fb = solveVCF(board, attacker, e.targetD, R2_NODES, R2_MS, 'any');
            if (fb) {
              e.fallback = {
                d: fb.d,
                ply: fb.d * 2 - 1,
                endType: fb.endType,
                line: fb.line,
                shortest: fb.shortest,
              };
            }
          }
        }
      }

      if ((k + 1) % 50 === 0 || k === retryIndices.length - 1) {
        const elapsed = (Date.now() - r2Start) / 1000;
        const rate = (k + 1) / Math.max(elapsed, 0.001);
        const eta = Math.max(0, (retryIndices.length - k - 1) / rate);
        console.log(
          `  [R2] ${k + 1}/${retryIndices.length} | 新解 ${r2NewlySolved} / 新严格通过 ${r2NewlyStrict} / 仍未解 ${r2StillUnsolved} | 用时 ${formatDuration(elapsed)} | 预计剩余 ${formatDuration(eta)}`
        );
      }
    }
  } else if (!SKIP_R2) {
    console.log('\n[Round 2] 全部题目已在第一轮解出并验证 shortest=true，无需重跑。');
  }

  // ===== 统计与落盘 =====
  const stats = buildStats(entries);
  printSummary(stats, 'Gomoku Quest 求解结果汇总');

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  const payload = {
    meta: {
      source: GQ_FILE,
      generatedAt: new Date().toISOString(),
      strictMode: STRICT_MODE,
      round1: { maxNodes: R1_NODES, maxMs: R1_MS },
      round2: SKIP_R2 ? null : { maxNodes: R2_NODES, maxMs: R2_MS },
      totalProblems: entries.length,
      solved: stats.solved,
      unsolved: stats.unsolved,
      shortest: stats.shortest,
      strictPass: stats.strictPass,
      dMatch: stats.dMatch,
      dShorter: stats.dShorter,
      winTypeMatch: stats.winTypeMatch,
      winTypeMismatch: stats.winTypeMismatch,
      fallbackSolved: stats.fallbackSolved,
      w1Count: stats.w1Count,
      w1Solved: stats.w1Solved,
      w1StrictPass: stats.w1StrictPass,
      a11ByResolvedKind: stats.a11ByResolvedKind,
    },
    statsByKind: stats.byKind,
    statsBySet: stats.bySet,
    problems: entries.map((e) => ({
      id: e.id,
      rawId: e.rawId,
      set: e.set,
      lineNo: e.lineNo,
      side: e.side,
      kind: e.kind,
      targetD: e.targetD,
      requiredEndType: e.requiredEndType,
      solved: e.solved,
      d: e.d,
      ply: e.ply,
      endType: e.endType,
      line: e.line,
      shortest: e.shortest,
      matchesTargetD: e.matchesTargetD,
      matchesWinType: e.matchesWinType,
      strictPass: e.strictPass,
      fallback: e.fallback,
      round: e.round,
      nodes: e.nodes,
      elapsedMs: e.elapsedMs,
      black: e.black,
      white: e.white,
    })),
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`\n结果已写入：${OUT_FILE}`);
}

main();
