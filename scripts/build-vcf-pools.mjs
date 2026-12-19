/**
 * 汇总并去重以下 VCF 题库，应用 vcf-repair.json，并对缺少手数的题库
 * （kaibao/*.json 与 D:\zProject\gomoku-quest-download\vcf_export\gomoku_quest_vcf.json）
 * 运行内置连珠 VCF 求解器验证精确攻方手数，严格按精确手数分级并互斥拆分为挑战池与练习池。
 *
 * 用法（在 renju-online 根目录执行）：
 *   node scripts/build-vcf-pools.mjs
 * 可选参数：
 *   --src   D:\zProject\gomoku-lab\public\puzzles
 *   --gq    D:\zProject\gomoku-quest-download\vcf_export\gomoku_quest_vcf.json
 *   --out   D:\zProject\renju-online\data\vcf
 *   --ratio 0.25   （每个难度里划入「挑战题池」的比例，默认 25%）
 *   --no-solve     （跳过内置 VCF 求解器，仅扫描已有 meta/文本手数）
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
const GQ_FILE = arg('--gq', 'D:\\zProject\\gomoku-quest-download\\vcf_export\\gomoku_quest_vcf.json');
const OUT_DIR = arg('--out', path.resolve('data/vcf'));
const WEB_OUT_DIR = arg('--web-out', path.resolve('apps/web/public/vcf'));
const CHALLENGE_RATIO = Math.min(0.95, Math.max(0.05, Number(arg('--ratio', '0.75')) || 0.75));
const RESET_POOL = hasFlag('--reset-pool');
const ENABLE_SOLVER = !hasFlag('--no-solve');

const COLS = 'ABCDEFGHIJKLMNO';
const SIZE = 15;
const CELL_COUNT = SIZE * SIZE;
const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

// ===== 坐标工具 =====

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

function parseDepthFromText(p) {
  if (typeof p.comment === 'string' && p.comment.includes('正解')) {
    const body = p.comment.split(/正解[:：]/)[1] || '';
    const coords = parseCoords(body);
    if (coords.length > 0) return coords.length;
  }
  const text = `${p.title || ''} ${p.prompt || ''}`;
  const m = text.match(/(\d+)\s*手/);
  if (m) {
    const n = Number(m[1]);
    if (n > 0 && n <= 40) return n;
  }
  return null;
}

// ===== 严格按总手数（ply = 2*d - 1）分级，与五子棋冒险官方分类完全一致（不向下兼容） =====

function depthToLevel(depth) {
  if (!Number.isFinite(depth) || depth <= 0) return null;
  if (depth === 2) return 1; // 3 手 (ply=3)
  if (depth === 3) return 2; // 5 手 (ply=5)
  if (depth === 4) return 3; // 7 手 (ply=7)
  if (depth === 5) return 4; // 9 手 (ply=9)
  if (depth === 6) return 5; // 11 手 (ply=11)
  if (depth >= 7) return 6;  // 13 手+ (ply>=13)
  return null; // d=1 (1 手) 单独统计，不混入 3 手级
}

function detectKind(side, text, endType) {
  if (side === 'black') return 'black_five';
  if (endType === 'forbidden') return 'white_forbidden';
  if (/禁手|抓禁|forbidden/i.test(text || '')) return 'white_forbidden';
  return 'white_five';
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function readJson(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

// ===== 内置连珠 VCF 求解器（支持黑禁手与白抓禁） =====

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
  // 只扫描 ±4 范围内同线的空点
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
      fourCount++;
    } else if (wins.length === 1) {
      fourCount++;
    } else if (depth < 2) {
      // 检查是否形成活三：某空点落黑后能形成两头空活四（wins.length >= 2）且该点非禁手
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
    if (!isOverlineAt(board, nr, nc)) {
      const wins = threatWinsInDir(board, nr, nc, dr, dc, 1, null);
      if (wins.length >= 2) {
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
      // 粗筛：±2 范围内至少有一个同色子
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
      // 先确认能形成冲四，再检查黑禁手，避免对大量无关空点做递归禁手计算
      if (color === 1 && isBlackForbidden(board, r, c)) continue;

      moves.push({ idx, r, c, winPts: [...winPts], isOpenFour: winPts.size >= 2 || dirFourCount >= 2 });
    }
  }
  // 优先搜索活四/双四
  moves.sort((a, b) => (b.isOpenFour ? 1 : 0) - (a.isOpenFour ? 1 : 0));
  return moves;
}

/**
 * 迭代加深求解最短纯 VCF：
 *   返回 { d, endType }（d 为攻方手数，endType 为 'five' | 'openFour' | 'forbidden'）
 *   无解、超出节点上限或超时返回 null。
 */
function solveVCF(board, attacker, maxAttackerMoves = 13, maxNodes = 3000, maxMs = 50) {
  const defender = attacker === 1 ? 2 : 1;
  const deadline = Date.now() + maxMs;
  let nodes = 0;
  let aborted = false;

  // 立即成五判断
  const initWins = findImmediateWins(board, attacker);
  if (initWins.length > 0) return { d: 1, endType: 'five' };

  function dfs(remainingMoves, totalMoves) {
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
        return { d: totalMoves - remainingMoves + 1, endType: 'five' };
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
      if (mv.isOpenFour) {
        return { d: usedMove, endType: 'openFour' };
      }
      // 单威胁点：防守方必须堵 mv.winPts[0]
      const blockIdx = mv.winPts[0];
      const br = Math.floor(blockIdx / SIZE);
      const bc = blockIdx % SIZE;

      // 白抓禁：黑方唯一防点是禁手 -> 白方直接获胜！
      if (defender === 1) {
        board[mv.idx] = attacker;
        const blockIsForbidden = isBlackForbidden(board, br, bc);
        board[mv.idx] = 0;
        if (blockIsForbidden) {
          return { d: usedMove, endType: 'forbidden' };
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
      const res = dfs(remainingMoves - 1, totalMoves);
      board[blockIdx] = 0;
      board[mv.idx] = 0;
      if (res) return res;
    }
    return null;
  }

  for (let limit = 1; limit <= maxAttackerMoves; limit++) {
    if (aborted) break;
    const res = dfs(limit, limit);
    if (res) return res;
  }
  return null;
}

// ===== 加载 meta 与 repair =====

const meta = readJson(path.join(SRC_DIR, 'vcf-meta.json')) || {};
const repair = readJson(path.join(SRC_DIR, 'vcf-repair.json')) || {};

const batchSources = [
  { tag: 'b1001', file: 'vcf-batch-1001.json', metaPrefix: 'b-0-' },
  { tag: 'b2002', file: 'vcf-batch-2002.json', metaPrefix: 'b-1-' },
  { tag: 'b3003', file: 'vcf-batch-3003.json', metaPrefix: 'b-2-' },
];

const materialSources = [
  { tag: 'mat', file: 'vcf-material.json', metaOffset: 0 },
  { tag: 'mat3', file: 'vcf-material-3.json', metaOffset: 1000000 },
  { tag: 'mat12', file: 'vcf-material-12.json', metaOffset: 2000000 },
];

const seen = new Map();
const seenExact = new Set();
const seenShifted = new Map();
const dupPairs = {};
const all = [];
const skippedByDepth = {};
const rawDepthByFile = {};
const gqSetVsSolved = {};

const stats = {
  totalScanned: 0,
  metaMatched: 0,
  repairApplied: 0,
  repairSkippedBad: 0,
  depthFromSource: 0,
  solverSolved: 0,
  solverUnsolved: 0,
  skippedMissingDepth: 0,
  duplicatesRemoved: 0,
  duplicatesExact: 0,
  duplicatesSymmetry: 0,
  suspectedTranslated: 0,
};

/**
 * 对 15x15 棋盘执行全部 8 种 D4 对称变换（4 旋转 × 2 镜像），
 * 返回字典序最小的规范签名、原始坐标签名与平移归一化签名。
 */
function transformRC(r, c, t) {
  const max = SIZE - 1;
  switch (t) {
    case 0: return [r, c];
    case 1: return [c, max - r];
    case 2: return [max - r, max - c];
    case 3: return [max - c, r];
    case 4: return [r, max - c];
    case 5: return [c, r];
    case 6: return [max - r, c];
    default: return [max - c, max - r];
  }
}

function buildSymmetrySigs(side, blackCoords, whiteCoords) {
  const bRC = blackCoords.map(coordToRC).filter(Boolean);
  const wRC = whiteCoords.map(coordToRC).filter(Boolean);
  const exactB = bRC.map(([r, c]) => r * SIZE + c).sort((a, b) => a - b);
  const exactW = wRC.map(([r, c]) => r * SIZE + c).sort((a, b) => a - b);
  const exactSig = `${side}|${exactB.join(',')}|${exactW.join(',')}`;

  let canonSig = null;
  let shiftedSig = null;
  for (let t = 0; t < 8; t++) {
    const tb = bRC.map(([r, c]) => transformRC(r, c, t));
    const tw = wRC.map(([r, c]) => transformRC(r, c, t));
    const bStr = tb.map(([r, c]) => r * SIZE + c).sort((a, b) => a - b).join(',');
    const wStr = tw.map(([r, c]) => r * SIZE + c).sort((a, b) => a - b).join(',');
    const sig = `${side}|${bStr}|${wStr}`;
    if (canonSig === null || sig < canonSig) canonSig = sig;

    // 平移归一化（仅用于疑似重复统计，不删除）
    let minR = SIZE;
    let minC = SIZE;
    for (const [r, c] of tb) { if (r < minR) minR = r; if (c < minC) minC = c; }
    for (const [r, c] of tw) { if (r < minR) minR = r; if (c < minC) minC = c; }
    const sbStr = tb.map(([r, c]) => (r - minR) * SIZE + (c - minC)).sort((a, b) => a - b).join(',');
    const swStr = tw.map(([r, c]) => (r - minR) * SIZE + (c - minC)).sort((a, b) => a - b).join(',');
    const sSig = `${side}|${sbStr}|${swStr}`;
    if (shiftedSig === null || sSig < shiftedSig) shiftedSig = sSig;
  }
  return { exactSig, canonSig, shiftedSig };
}

function recordDupPair(srcA, srcB) {
  const key = srcA <= srcB ? `${srcA} <-> ${srcB}` : `${srcB} <-> ${srcA}`;
  dupPairs[key] = (dupPairs[key] || 0) + 1;
}

function recordRawDepth(file, depth) {
  if (!rawDepthByFile[file]) rawDepthByFile[file] = {};
  const dk = depth === null || depth === undefined ? 'unknown' : String(depth);
  rawDepthByFile[file][dk] = (rawDepthByFile[file][dk] || 0) + 1;
}

function recordGqCross(setName, depth, endType) {
  if (!gqSetVsSolved[setName]) gqSetVsSolved[setName] = {};
  const k = depth === null ? 'unsolved' : endType === 'forbidden' ? `${depth}(禁)` : String(depth);
  gqSetVsSolved[setName][k] = (gqSetVsSolved[setName][k] || 0) + 1;
}

function pushPuzzle(item) {
  stats.totalScanned += 1;
  recordRawDepth(item.source, item.depth);

  const bSorted = [...new Set(item.black)].sort();
  const wSorted = [...new Set(item.white)].sort();
  if (!bSorted.length && !wSorted.length) return;

  if (item.depth === null || !Number.isFinite(item.depth) || item.depth <= 0) {
    stats.skippedMissingDepth += 1;
    skippedByDepth.unknown = (skippedByDepth.unknown || 0) + 1;
    return;
  }

  if (item.level === null) {
    const dk = String(item.depth);
    skippedByDepth[dk] = (skippedByDepth[dk] || 0) + 1;
    return;
  }

  const { exactSig, canonSig, shiftedSig } = buildSymmetrySigs(item.side, bSorted, wSorted);
  if (seen.has(canonSig)) {
    const prev = seen.get(canonSig);
    stats.duplicatesRemoved += 1;
    if (seenExact.has(exactSig)) {
      stats.duplicatesExact += 1;
    } else {
      stats.duplicatesSymmetry += 1;
    }
    recordDupPair(prev.source, item.source);
    return;
  }
  seen.set(canonSig, { source: item.source, id: item.id });
  seenExact.add(exactSig);

  if (seenShifted.has(shiftedSig)) {
    stats.suspectedTranslated += 1;
  } else {
    seenShifted.set(shiftedSig, { source: item.source, id: item.id });
  }

  all.push({
    id: item.id,
    level: item.level,
    depth: item.depth,
    ply: item.depth * 2 - 1,
    side: item.side,
    rule: item.rule || 'renju',
    kind: item.kind,
    black: bSorted,
    white: wSorted,
    title: item.title,
    hint: item.hint || '',
    source: item.source,
    _hash: hashString(canonSig),
  });
}

function lookupMetaOrRepair(metaKey) {
  const rep = repair[metaKey];
  if (rep) {
    if (rep.bad) {
      stats.repairSkippedBad += 1;
      return { bad: true, depth: null, endType: null };
    }
    if (Number.isFinite(Number(rep.d)) && Number(rep.d) > 0) {
      stats.repairApplied += 1;
      return { bad: false, depth: Number(rep.d), endType: rep.e || null };
    }
  }
  const m = meta[metaKey];
  if (m && Number.isFinite(Number(m.d)) && Number(m.d) > 0) {
    stats.metaMatched += 1;
    return { bad: false, depth: Number(m.d), endType: m.e || null };
  }
  return { bad: false, depth: null, endType: null };
}

// 1. 生成批次题库：vcf-batch-1001 / 2002 / 3003
for (const { tag, file, metaPrefix } of batchSources) {
  const data = readJson(path.join(SRC_DIR, file));
  const list = Array.isArray(data?.puzzles) ? data.puzzles : Array.isArray(data) ? data : [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const side = p.side === 'white' || p.side === 2 ? 'white' : 'black';
    const black = parseCoords(p.blackStones);
    const white = parseCoords(p.whiteStones);
    const metaKey = `${metaPrefix}${i}`;
    const info = lookupMetaOrRepair(metaKey);
    if (info.bad) continue;
    let depth = info.depth;
    let endType = info.endType;
    if (depth === null) {
      depth = parseDepthFromText(p);
      if (depth !== null) stats.depthFromSource += 1;
    }
    const text = `${p.prompt || ''} ${p.comment || ''} ${p.title || ''}`;
    pushPuzzle({
      id: `${tag}-${i + 1}`,
      level: depthToLevel(depth),
      depth,
      side,
      rule: p.rule || 'renju',
      kind: detectKind(side, text, endType),
      black,
      white,
      title: p.title || `${side === 'black' ? '黑先' : '白先'} VCF #${i + 1}`,
      hint: p.prompt || '',
      source: file,
    });
  }
}

// 2. 实战挖题题库：vcf-material / vcf-material-3 / vcf-material-12
for (const { tag, file, metaOffset } of materialSources) {
  const data = readJson(path.join(SRC_DIR, file));
  const items = Array.isArray(data?.items) ? data.items : [];
  for (let idx = 0; idx < items.length; idx++) {
    const p = items[idx];
    const itemIndex = Number.isFinite(Number(p.i)) ? Number(p.i) : idx;
    const side = p.a === 'white' || p.a === 2 ? 'white' : 'black';
    const black = parseMaterialPairs(p.b);
    const white = parseMaterialPairs(p.w);
    const metaKey = `m-${metaOffset + itemIndex}`;
    const info = lookupMetaOrRepair(metaKey);
    if (info.bad) continue;
    let depth = info.depth;
    let endType = info.endType;
    if (depth === null && Number.isFinite(Number(p.d)) && Number(p.d) > 0) {
      depth = Number(p.d);
      stats.depthFromSource += 1;
    }
    const text = `${p.src || ''}`;
    pushPuzzle({
      id: `${tag}-${itemIndex}`,
      level: depthToLevel(depth),
      depth,
      side,
      rule: 'renju',
      kind: detectKind(side, text, endType),
      black,
      white,
      title: `${side === 'black' ? '黑先' : '白先'} VCF ${depth ?? '?'} 手 · 实战 #${itemIndex}`,
      hint: p.src || '',
      source: file,
    });
  }
}

// 3. 优先扫描五子棋冒险（Gomoku Quest）题库（放宽求解上限，尽量解透深题）
if (fs.existsSync(GQ_FILE)) {
  const gqData = readJson(GQ_FILE);
  const problems = Array.isArray(gqData?.problems) ? gqData.problems : [];
  console.log(`[Gomoku Quest] 发现 ${problems.length} 题，优先扫描并求解（单题上限 12000 节点 / 250ms）...`);
  const gqStart = Date.now();
  let gqSolved = 0;
  let gqUnsolved = 0;
  for (let i = 0; i < problems.length; i++) {
    const p = problems[i];
    const { black, white } = parseGomokuQuestBoard(p.board);
    if (!black.length && !white.length) continue;
    const side = p.side_to_move === 'white' ? 'white' : 'black';
    const attacker = side === 'white' ? 2 : 1;
    let depth = null;
    let endType = null;
    if (ENABLE_SOLVER) {
      const solved = solveVCF(buildBoardArray(black, white), attacker, 15, 12000, 250);
      if (solved) {
        depth = solved.d;
        endType = solved.endType;
        stats.solverSolved += 1;
        gqSolved += 1;
      } else {
        stats.solverUnsolved += 1;
        gqUnsolved += 1;
      }
    }
    recordGqCross(p.set || 'unknown', depth, endType);
    const kind =
      p.category === 'white_forbidden'
        ? 'white_forbidden'
        : detectKind(side, p.category_label || '', endType);
    pushPuzzle({
      id: `gq-${p.id || i + 1}`,
      level: depthToLevel(depth),
      depth,
      side,
      rule: 'renju',
      kind,
      black,
      white,
      title: `五子棋冒险 · ${p.set} #${p.line || i + 1}`,
      hint: p.category === 'white_forbidden' ? '白先抓禁（利用禁手取胜）' : '找出连续冲四取胜（VCF）',
      source: `gomoku-quest/${p.set || 'unknown'}`,
    });
    if ((i + 1) % 200 === 0 || i === problems.length - 1) {
      const elapsed = (Date.now() - gqStart) / 1000;
      const rate = (i + 1) / Math.max(elapsed, 0.001);
      const eta = Math.max(0, (problems.length - i - 1) / rate);
      console.log(`  [Gomoku Quest] ${i + 1}/${problems.length} | 已解 ${gqSolved} / 未解 ${gqUnsolved} | 用时 ${elapsed.toFixed(1)}s | 预计剩余 ${eta.toFixed(1)}s`);
    }
  }
} else {
  console.log(`[Gomoku Quest] 未找到文件：${GQ_FILE}`);
}

// 4. 仅扫描 kaibao/ 中确认属于纯 VCF 的 3 个题库（跳过 VCT / 综合题文件）
const KAIBAO_VCF_ALLOWLIST = new Set([
  'RenjuPortalVCF.json',
  '实战VCF_1052题.json',
  '白先VCF_puzzle.json',
]);
const kaibaoDir = path.join(SRC_DIR, 'kaibao');
if (fs.existsSync(kaibaoDir)) {
  const kaibaoFiles = fs
    .readdirSync(kaibaoDir)
    .filter((f) => KAIBAO_VCF_ALLOWLIST.has(f))
    .sort();
  console.log(`[kaibao VCF] 仅扫描确认纯 VCF 的 ${kaibaoFiles.length} 个文件（单题上限 8000 节点 / 120ms）...`);
  for (let fi = 0; fi < kaibaoFiles.length; fi++) {
    const file = kaibaoFiles[fi];
    const data = readJson(path.join(kaibaoDir, file));
    const sourceName = `kaibao/${file}`;
    const baseTag = file.replace(/\.json$/i, '');
    const fileStart = Date.now();
    let fTotal = 0;
    let fSolved = 0;
    let fUnsolved = 0;

    if (data && Array.isArray(data.puzzles)) {
      const list = data.puzzles;
      // Format A: _puzzle.json ({ puzzles: [{ side, stones, mode, ... }] })
      for (let i = 0; i < list.length; i++) {
        fTotal += 1;
        const p = list[i];
        const coords = parseCoords(p.stones);
        const black = [];
        const white = [];
        coords.forEach((c, idx) => (idx % 2 === 0 ? black.push(c) : white.push(c)));
        const side = p.side === 2 || file.includes('白先') ? 'white' : 'black';
        const attacker = side === 'white' ? 2 : 1;
        let depth = parseDepthFromText(p);
        let endType = null;
        if (depth !== null) {
          stats.depthFromSource += 1;
        } else if (ENABLE_SOLVER && (black.length || white.length)) {
          const solved = solveVCF(buildBoardArray(black, white), attacker, 13, 8000, 120);
          if (solved) {
            depth = solved.d;
            endType = solved.endType;
            stats.solverSolved += 1;
            fSolved += 1;
          } else {
            stats.solverUnsolved += 1;
            fUnsolved += 1;
          }
        }
        pushPuzzle({
          id: `kb-${baseTag}-${i + 1}`,
          level: depthToLevel(depth),
          depth,
          side,
          rule: 'renju',
          kind: detectKind(side, p.comment || '', endType),
          black,
          white,
          title: `${baseTag} #${i + 1}`,
          hint: '找出连续冲四取胜（VCF）',
          source: sourceName,
        });
        if ((i + 1) % 300 === 0) {
          const el = ((Date.now() - fileStart) / 1000).toFixed(1);
          console.log(`    ${file}: ${i + 1}/${list.length} (已解 ${fSolved} / 未解 ${fUnsolved}, ${el}s)`);
        }
      }
    } else if (Array.isArray(data)) {
      // Format B: array of arrays of "H10,1" / "H11,2"
      for (let i = 0; i < data.length; i++) {
        const arr = data[i];
        if (!Array.isArray(arr) || arr.length === 0) continue;
        const { black, white } = parseKaibaoArray(arr);
        if (!black.length && !white.length) continue;
        fTotal += 1;
        const side = file.includes('白先')
          ? 'white'
          : file.includes('黑先')
            ? 'black'
            : black.length > white.length
              ? 'white'
              : 'black';
        const attacker = side === 'white' ? 2 : 1;
        let depth = null;
        let endType = null;
        if (ENABLE_SOLVER) {
          const solved = solveVCF(buildBoardArray(black, white), attacker, 13, 8000, 120);
          if (solved) {
            depth = solved.d;
            endType = solved.endType;
            stats.solverSolved += 1;
            fSolved += 1;
          } else {
            stats.solverUnsolved += 1;
            fUnsolved += 1;
          }
        }
        pushPuzzle({
          id: `kb-${baseTag}-${i + 1}`,
          level: depthToLevel(depth),
          depth,
          side,
          rule: 'renju',
          kind: detectKind(side, baseTag, endType),
          black,
          white,
          title: `${baseTag} #${i + 1}`,
          hint: '找出连续冲四取胜（VCF）',
          source: sourceName,
        });
        if (fTotal % 300 === 0) {
          const el = ((Date.now() - fileStart) / 1000).toFixed(1);
          console.log(`    ${file}: ${fTotal}/${data.length} (已解 ${fSolved} / 未解 ${fUnsolved}, ${el}s)`);
        }
      }
    }
    const elapsed = ((Date.now() - fileStart) / 1000).toFixed(1);
    console.log(`  [kaibao ${fi + 1}/${kaibaoFiles.length}] ${file}: 共 ${fTotal} 题 | 已解 ${fSolved} / 未解 ${fUnsolved} | 用时 ${elapsed}s`);
  }
}

// ===== 按难度分组，优先保留服务端分配配置（allocation.json 与现有分池），互斥切分挑战池与练习池 =====

const existingPracticeIds = new Set();
const existingChallengeIds = new Set();
let savedAllocation = null;
if (!RESET_POOL) {
  const prevPractice = readJson(path.join(OUT_DIR, 'practice.json'));
  const prevChallenge = readJson(path.join(OUT_DIR, 'challenge.json'));
  if (Array.isArray(prevPractice)) for (const x of prevPractice) if (x?.id) existingPracticeIds.add(x.id);
  if (Array.isArray(prevChallenge)) for (const x of prevChallenge) if (x?.id) existingChallengeIds.add(x.id);
  const allocData = readJson(path.join(OUT_DIR, 'allocation.json'));
  if (allocData && typeof allocData === 'object') savedAllocation = allocData;
}

const VCF_KINDS_ORDER = ['black_five', 'white_five', 'white_forbidden'];
const challenge = [];
const practice = [];
const byLevel = new Map();
for (const item of all) {
  const arr = byLevel.get(item.level) || [];
  arr.push(item);
  byLevel.set(item.level, arr);
}

const summary = {
  totalUnique: all.length,
  challengeRatio: CHALLENGE_RATIO,
  usedServerAllocation: Boolean(savedAllocation),
  challengeCount: 0,
  practiceCount: 0,
  ...stats,
  skippedByDepth,
  rawDepthByFile,
  gqSetVsSolved,
  levels: {},
};

const countByKind = (arr) =>
  arr.reduce(
    (acc, x) => {
      acc[x.kind] = (acc[x.kind] || 0) + 1;
      return acc;
    },
    { black_five: 0, white_five: 0, white_forbidden: 0 },
  );

for (let lvl = 1; lvl <= 6; lvl++) {
  const group = (byLevel.get(lvl) || []).sort((a, b) => a._hash - b._hash);
  const lvlAlloc = savedAllocation?.[String(lvl)];
  const cSlice = [];
  const pSlice = [];

  for (const kind of VCF_KINDS_ORDER) {
    const bucket = group.filter((x) => x.kind === kind);
    if (bucket.length === 0) continue;

    // 优先沿用已有练习/挑战归属，避免每次更新把题重新洗牌
    const keptPractice = bucket.filter((x) => existingPracticeIds.has(x.id));
    const keptChallenge = bucket.filter((x) => !existingPracticeIds.has(x.id) && existingChallengeIds.has(x.id));
    const fresh = bucket.filter((x) => !existingPracticeIds.has(x.id) && !existingChallengeIds.has(x.id));

    let ordered = [...keptPractice, ...keptChallenge, ...fresh];
    let targetPractice;

    const allocVal = lvlAlloc?.[kind];
    if (Number.isInteger(allocVal) && allocVal >= 0) {
      // 严格按服务端 allocation.json 的练习题数
      targetPractice = Math.min(ordered.length, Math.max(0, allocVal));
    } else if (existingPracticeIds.size > 0 || existingChallengeIds.size > 0) {
      // 没有 allocation.json 但有现有分池：保留现有归属，新增题按 (1 - CHALLENGE_RATIO) 分配
      const newPracticeCount = Math.round(fresh.length * (1 - CHALLENGE_RATIO));
      targetPractice = Math.min(ordered.length, keptPractice.length + newPracticeCount);
      ordered = [...keptPractice, ...fresh.slice(0, newPracticeCount), ...keptChallenge, ...fresh.slice(newPracticeCount)];
    } else {
      // 全新初始化：默认少部分练习（1 - CHALLENGE_RATIO），大部分挑战（CHALLENGE_RATIO）
      const challengeCount = Math.min(
        ordered.length,
        Math.max(ordered.length > 0 ? 1 : 0, Math.round(ordered.length * CHALLENGE_RATIO)),
      );
      targetPractice = ordered.length - challengeCount;
    }

    for (let i = 0; i < ordered.length; i++) {
      const { _hash, ...rest } = ordered[i];
      if (i < targetPractice) {
        pSlice.push({ ...rest, pool: 'practice' });
      } else {
        cSlice.push({ ...rest, pool: 'challenge' });
      }
    }
  }

  challenge.push(...cSlice);
  practice.push(...pSlice);
  summary.levels[lvl] = {
    total: group.length,
    challenge: cSlice.length,
    practice: pSlice.length,
    challengeKinds: countByKind(cSlice),
    practiceKinds: countByKind(pSlice),
  };
}

summary.challengeCount = challenge.length;
summary.practiceCount = practice.length;

const LEVEL_NAMES = {
  1: '3 手（d=2）',
  2: '5 手（d=3）',
  3: '7 手（d=4）',
  4: '9 手（d=5）',
  5: '11 手（d=6）',
  6: '13 手+（d≥7）',
};

const allDepthKeys = [
  ...new Set(Object.values(rawDepthByFile).flatMap((m) => Object.keys(m))),
].sort((a, b) => {
  if (a === 'unknown') return 1;
  if (b === 'unknown') return -1;
  return Number(a) - Number(b);
});

const fileNames = Object.keys(rawDepthByFile);
const sourceSummaryRows = fileNames.map((f) => {
  const m = rawDepthByFile[f];
  const total = Object.values(m).reduce((a, b) => a + b, 0);
  const unknown = m.unknown || 0;
  const known = total - unknown;
  const target = Object.entries(m).reduce((acc, [dk, cnt]) => {
    const n = Number(dk);
    return Number.isFinite(n) && n >= 2 ? acc + cnt : acc;
  }, 0);
  return `| ${f} | ${total} | ${known} | ${target} | ${unknown} |`;
});

const gqSets = Object.keys(gqSetVsSolved).sort();
const gqRows = gqSets.map((setName) => {
  const entries = Object.entries(gqSetVsSolved[setName])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k, v]) => `${k}:${v}`)
    .join(', ');
  return `| ${setName} | ${entries} |`;
});

const topDupPairs = Object.entries(dupPairs)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 15);

const reportLines = [
  '# VCF 题库全量分级与互斥分池报告',
  '',
  `- 扫描总题数：**${stats.totalScanned}**（meta 命中：**${stats.metaMatched}**，repair 修正：**${stats.repairApplied}**，repair 剔除坏题：**${stats.repairSkippedBad}**，源码/文本提取：**${stats.depthFromSource}**，内置求解器解出：**${stats.solverSolved}**，未解出/非纯 VCF：**${stats.solverUnsolved}**，缺失手数：**${stats.skippedMissingDepth}**）`,
  `- 入库前去重移除：**${stats.duplicatesRemoved}**（完全相同坐标：**${stats.duplicatesExact}**，旋转/镜像对称重复：**${stats.duplicatesSymmetry}**）`,
  `- 平移疑似重复（仅统计未剔除，因靠边可能改变 VCF 成立性）：**${stats.suspectedTranslated}**`,
  `- 总入库去重题数：**${summary.totalUnique}**`,
  `- 挑战池（${summary.totalUnique ? Math.round((summary.challengeCount / summary.totalUnique) * 100) : 0}%）：**${summary.challengeCount}**`,
  `- 练习池（${summary.totalUnique ? Math.round((summary.practiceCount / summary.totalUnique) * 100) : 0}%）：**${summary.practiceCount}**`,
  ...(topDupPairs.length
    ? [
        '',
        '## 重复题主要来源分布（Top 15）',
        '',
        '| 来源对 | 重复题数 |',
        '| --- | ---: |',
        ...topDupPairs.map(([pair, cnt]) => `| ${pair} | ${cnt} |`),
      ]
    : []),
  '',
  '## 按精确攻方手数分级统计（不向下兼容）',
  '',
  '| 等级 | 手数 | 总计 | 挑战池 | 练习池 | 黑先连五(挑/练) | 白先连五(挑/练) | 白先抓禁(挑/练) |',
  '| --- | --- | ---: | ---: | ---: | --- | --- | --- |',
  ...[1, 2, 3, 4, 5, 6].map((lvl) => {
    const s = summary.levels[lvl];
    return `| ${lvl} 级 | ${LEVEL_NAMES[lvl]} | ${s.total} | ${s.challenge} | ${s.practice} | ${s.challengeKinds.black_five}/${s.practiceKinds.black_five} | ${s.challengeKinds.white_five}/${s.practiceKinds.white_five} | ${s.challengeKinds.white_forbidden}/${s.practiceKinds.white_forbidden} |`;
  }),
  '',
  '## 跳过的非目标手数统计（skippedByDepth）',
  '',
  ...(Object.keys(skippedByDepth).length
    ? [
        '| 手数 | 跳过数量 |',
        '| --- | ---: |',
        ...Object.entries(skippedByDepth)
          .sort((a, b) => {
            if (a[0] === 'unknown') return 1;
            if (b[0] === 'unknown') return -1;
            return Number(a[0]) - Number(b[0]);
          })
          .map(([d, c]) => `| ${d} | ${c} |`),
      ]
    : ['无']),
  '',
  '## 各来源扫描概览',
  '',
  '| 来源 | 总题数 | 有精确手数 | 命中目标等级(3/5/7/9/11/13+) | 缺失/未解 |',
  '| --- | ---: | ---: | ---: | ---: |',
  ...sourceSummaryRows,
  '',
  ...(gqRows.length
    ? [
        '## 五子棋冒险（Gomoku Quest）原分组 vs 求解器实测攻方手数',
        '',
        '| 原分组 | 实测攻方手数分布（Top 8） |',
        '| --- | --- |',
        ...gqRows,
        '',
      ]
    : []),
  '## 全部题库原始攻方手数分布（汇总）',
  '',
  '| 手数 | 总计 |',
  '| --- | ---: |',
  ...allDepthKeys.map((dk) => {
    const total = fileNames.reduce((acc, f) => acc + (rawDepthByFile[f][dk] || 0), 0);
    return `| ${dk} | ${total} |`;
  }),
  '',
];

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'challenge.json'), JSON.stringify(challenge));
fs.writeFileSync(path.join(OUT_DIR, 'practice.json'), JSON.stringify(practice));
fs.writeFileSync(path.join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(OUT_DIR, 'report.md'), reportLines.join('\n'), 'utf8');

// 额外输出前端按「池 × 等级」拆分的静态 JSON 分片与 manifest.json
fs.mkdirSync(WEB_OUT_DIR, { recursive: true });
const toCompact = ({ pool: _pool, rule: _rule, ...rest }) => rest;
const manifest = {
  version: 1,
  generatedAt: new Date().toISOString(),
  totalUnique: summary.totalUnique,
  challengeCount: summary.challengeCount,
  practiceCount: summary.practiceCount,
  levels: {},
};
for (let lvl = 1; lvl <= 6; lvl++) {
  const cList = challenge.filter((x) => x.level === lvl).map(toCompact);
  const pList = practice.filter((x) => x.level === lvl).map(toCompact);
  fs.writeFileSync(path.join(WEB_OUT_DIR, `challenge-${lvl}.json`), JSON.stringify(cList));
  fs.writeFileSync(path.join(WEB_OUT_DIR, `practice-${lvl}.json`), JSON.stringify(pList));
  manifest.levels[lvl] = {
    level: lvl,
    label: LEVEL_NAMES[lvl],
    challenge: cList.length,
    practice: pList.length,
    challengeKinds: summary.levels[lvl].challengeKinds,
    practiceKinds: summary.levels[lvl].practiceKinds,
  };
}
fs.writeFileSync(path.join(WEB_OUT_DIR, 'manifest.json'), JSON.stringify(manifest));

console.log(`Done! Scanned: ${stats.totalScanned}, Meta: ${stats.metaMatched}, Repair: ${stats.repairApplied} (bad skipped: ${stats.repairSkippedBad})`);
console.log(`Solver: solved ${stats.solverSolved}, unsolved ${stats.solverUnsolved}`);
console.log(`Unique admitted puzzles: ${summary.totalUnique} (duplicates removed: ${stats.duplicatesRemoved})`);
console.log(`Challenge pool: ${summary.challengeCount}, Practice pool: ${summary.practiceCount}`);
console.log(`Web shards written to: ${WEB_OUT_DIR} (manifest.json + 12 shards)`);
console.log(`Report written to: ${path.join(OUT_DIR, 'report.md')}`);
