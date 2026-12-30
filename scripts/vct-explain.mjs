/**
 * 残局讲解原型：精确 VCT 证明 + 人类陷阱分析。
 *
 * 地基借用 gomoku-lab 的 vcf-generator（Board：连珠禁手按 RIF 递归判定；solve：精确 VCF 与/或搜索，
 * 已处理“堵四时反四”）。这里在它上面加一层“非冲四的威胁手”（活三、跳三、做 VCF 的手）：
 *
 *   威胁手 m：落下后若对方停一手，我方有 VCF。
 *   对方的应法集合 = 全盘所有合法点 p 中，“下在 p 之后我方不再有 VCF”的点。
 *     —— 这一条是精确的：不在集合里的点，我方直接走 VCF 获胜（VCF 全是冲四，对方没有空闲手），
 *        反冲四、反活四、借冲四落子破点、给黑棋造禁手，都会让 p 进集合，不会漏。
 *   每个应法都要继续证明能杀，才算这手威胁成立。
 *
 * 用法（renju-online 根目录）：
 *   node scripts/vct-explain.mjs --file 三手胜1-入门题 [--limit 5] [--from 1] [--depth 3]
 * 输出：内容目录（RENJU_CONTENT，默认仓库旁边的 renju-content）vcf/explain/<题集>.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const LIB = 'D:/zProject/gomoku-lab/vcf-generator/lib/';
const { Board, BLACK, WHITE, other, coordName, budget, BudgetExceeded, AXES } = await import(pathToFileURL(LIB + 'board.mjs').href);
const { solve, principalVariation } = await import(pathToFileURL(LIB + 'solve.mjs').href);
const { createRapfi } = await import(pathToFileURL(path.resolve('scripts/rapfi-node.mjs')).href);

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const SRC = arg('--src', 'D:/zProject/gomoku-lab/public/puzzles/kaibao');
const FILE = arg('--file', '三手胜1-入门题');
const LIMIT = Number(arg('--limit', '0')) || 0;
const FROM = Math.max(1, Number(arg('--from', '1')) || 1);
const MAX_THREATS = Number(arg('--depth', '3')) || 3;
const TRAP_MS = Number(arg('--trap-ms', '8000')) || 8000;  // 每个诱着的判定预算
const MAX_TRAPS = 6;       // 最多几手非冲四威胁
const PUZZLE_MS = Number(arg('--ms', '60000')) || 60000;   // 每题预算
const OUT_DIR = path.resolve(arg('--out', path.join(process.env.RENJU_CONTENT ?? '../renju-content', 'vcf/explain')));
const RULE = 'renju';
const SIZE = 15;
const VCF_MS = Number(arg('--vcf-ms', '400')) || 400;
const VCF_NODES = Number(arg('--vcf-nodes', '60000')) || 60000;
let vcfCalls = 0, vcfBudget = 0, vcfMs = 0, hintCalls = 0;
// Rapfi 只用来排“攻方先试哪一手”，证明仍由下面的穷举完成，它算错也不会让错答案通过。
const RAPFI_MS = Number(arg('--rapfi-ms', '250')) || 250;
const rapfi = args.includes('--rapfi') ? await createRapfi() : null;
const hintCache = new Map();
function hint(b, A) {
  if (!rapfi) return null;
  const key = b.key() + ':' + A;
  if (hintCache.has(key)) return hintCache.get(key);
  const stones = [];
  for (let q = 0; q < b.cells.length; q++) if (b.cells[q]) stones.push({ row: Math.floor(q / SIZE), col: q % SIZE, p: b.cells[q] });
  hintCalls++;
  const r = rapfi.best(stones, A, RAPFI_MS);
  const at = r.move ? r.move.row * SIZE + r.move.col : null;
  hintCache.set(key, at);
  return at;
}
const hintFirst = (list, h, get = (x) => x.at) => h == null ? list : [...list.filter((x) => get(x) === h), ...list.filter((x) => get(x) !== h)];

const name = (q) => (q == null ? 'pass' : coordName(q, SIZE));
const rc = (q) => ({ r: Math.floor(q / SIZE), c: q % SIZE });

// ---------- VCF（带缓存） ----------
const vcfCache = new Map();
function vcf(board, attacker, depth = 12) {
  const key = board.key() + ':' + attacker + ':' + depth;
  if (vcfCache.has(key)) return vcfCache.get(key);
  const t = performance.now(); vcfCalls++;
  const r = solve(board, attacker, { rule: RULE, maxDepth: depth, timeMs: VCF_MS, nodeLimit: VCF_NODES });
  vcfMs += performance.now() - t; if (r.status === 'budget') vcfBudget++;
  const out = r.status === 'win' ? { depth: r.depth, proof: r.proof } : r.status === 'budget' ? { budget: true } : null;
  if (vcfCache.size > 200000) vcfCache.clear();
  vcfCache.set(key, out);
  return out;
}
const vcfLine = (board, attacker, proof) => principalVariation(board, attacker, proof, RULE).map((m) => ({ at: m.at, p: m.player, note: m.note }));

// ---------- 局面工具 ----------
const empties = (b) => { const o = []; for (let q = 0; q < b.cells.length; q++) if (!b.cells[q]) o.push(q); return o; };
// 线上 run：q 方向上 p 的连续子数（含 q 自己，假定 q 已落）
function maxRun(b, q, p) { return Math.max(...b.lengths(q, p)); }
// 一个点“有没有可能形成威胁”的必要条件：经过它的某个五格窗口里我方 ≥2 子且无对方子
function nearMaterial(b, q, p) {
  for (const w of b.incidence[q]) if (b.counts[p][w] >= 2 && b.counts[3 - p][w] === 0) return true;
  return false;
}
function liveFourMoves(b, p) {
  // 走一手就有 ≥2 个成五点（活四 / 白棋双四）
  const out = [];
  for (const m of b.forcingMoves(p, RULE)) if (!m.five && m.wins.length >= 2) out.push(m.at);
  return out;
}
const foursOf = (b, p) => b.forcingMoves(p, RULE).filter((m) => !m.five);
// 某方当前已有的成五点（对方的“四”）
const fivePts = (b, p) => b.winningPoints(p, RULE);
// 黑方在当前局面的禁手点集合（只看有材料的点）
function forbiddenSet(b) {
  const s = new Set();
  for (const q of empties(b)) if (nearMaterial(b, q, BLACK) && !b.legal(q, BLACK, RULE)) s.add(q);
  return s;
}

// ---------- 威胁分类（给人看的） ----------
function axisOf(cells) {
  const a = rc(cells[0]), o = rc(cells[1]);
  const dr = Math.sign(o.r - a.r), dc = Math.sign(o.c - a.c);
  return dr === 0 ? 'h' : dc === 0 ? 'v' : dr === dc ? 'd' : 'a';
}
function shapeOfMove(b, q, p) {
  // 在 q 落下后描述它形成的棋形（b 已含 q）
  const fives = fivePts(b, p);
  const lf = liveFourMoves(b, p);
  const fourGroups = b.fourGroups(q, p, RULE);
  const nFour = new Set(fourGroups.map((g) => axisOf(g.stones))).size;
  // 活三：再走一手能成活四，且新活四包含 q
  let threes = 0;
  const lfThrough = new Set();
  // 按方向计：同一条三两头都能冲成活四，仍然只算一个三
  for (const x of lf) b.withMove(x, p, () => { for (const g of b.fourGroups(x, p, RULE)) if (g.wins.length >= 2 && g.stones.includes(q)) lfThrough.add(axisOf(g.stones)); });
  threes = lfThrough.size;
  if (nFour >= 2) return '双四';
  if (nFour === 1 && fives.length >= 2) return '活四';
  if (nFour === 1 && threes >= 1) return '四三';
  if (nFour === 1) return '冲四';
  if (threes >= 2) return '双活三';
  if (threes === 1) return '活三';
  return '做杀';
}

// ---------- 精确 VCT 搜索 ----------
let lastFail = '';
export function makeSearch(guard) {
  const tt = new Map();
  let nodes = 0;
  const tick = () => { nodes++; guard.check(); };
  const setGuard = (g) => { guard = g; };

  // 防守方应法：p 合法且下在 p 之后攻方不再有 VCF。返回 [{at, kind}]
  function defenses(b, A, threatVcf) {
    const D = other(A);
    const line = threatVcf ? vcfLine(b, A, threatVcf.proof) : null;
    const lineCells = new Set(line ? line.map((m) => m.at).filter((x) => x != null) : []);
    const res = [];
    for (const p of empties(b)) {
      tick();
      if (!b.legal(p, D, RULE)) continue;
      // 快速排除：对方下 p 之后，原 VCF 主线逐手照走仍然成立 → p 不是防点
      if (!lineCells.has(p) && line && b.withMove(p, D, () => replayOk(b, A, line))) continue;
      const still = b.withMove(p, D, () => {
        if (fivePts(b, D).length >= 2) return false;           // 对方反活四/双四：攻方顶多堵一个
        const v = vcf(b, A);
        return v && !v.budget;
      });
      if (!still) res.push(p);
    }
    return res;
  }
  // 按原 VCF 主线逐手重放：每手冲四仍合法且成四、对方的堵点仍是唯一应手、对方堵完没有反四
  function replayOk(b, A, line) {
    const D = other(A), placed = [];
    try {
      if (fivePts(b, D).length) return false;
      for (let i = 0; i < line.length; i++) {
        const m = line[i];
        if (m.at == null) { // 停一手：黑堵点是禁手
          const w = fivePts(b, A);
          if (w.some((q) => b.legal(q, D, RULE))) return false;
          continue;
        }
        if (b.cells[m.at]) return false;
        if (m.p === A) {
          if (!b.legal(m.at, A, RULE)) return false;
          b.put(m.at, A); placed.push(m.at);
          if (m.note === 'five') return b.wonAt(m.at, A, RULE);
          if (fivePts(b, D).length) return false;
          const w = fivePts(b, A);
          if (!w.length) return false;
          const next = line[i + 1];
          if (w.length >= 2) continue;
          if (next && next.p === D && next.at != null && next.at !== w[0]) return false;
        } else {
          b.put(m.at, D); placed.push(m.at);
          if (fivePts(b, D).length) return false;
        }
      }
      return false;
    } finally { for (let k = placed.length - 1; k >= 0; k--) b.undo(placed[k]); }
  }

  // 攻方候选威胁手（不含冲四；冲四在 attack 里单独处理）
  function threatMoves(b, A) {
    const out = [];
    for (const q of empties(b)) {
      if (!nearMaterial(b, q, A)) continue;
      if (!b.legal(q, A, RULE)) continue;
      const info = b.withMove(q, A, () => {
        if (fivePts(b, A).length) return null;                 // 冲四另算
        const v = vcf(b, A);                                    // 对方停一手我方有 VCF
        return v && !v.budget ? v : null;
      });
      if (info) out.push({ at: q, vcf: info });
    }
    return out;
  }

  /**
   * attack(n)：攻方走，最多再用 n 手非冲四威胁，能否必胜。
   * 返回证明节点：
   *   { type:'vcf', line }                                        —— 直接 VCF
   *   { type:'four', at, block, child }                          —— 冲四（不计威胁手）
   *   { type:'threat', at, shape, defenses:[{at, child}] }       —— 威胁手，列出全部应法
   */
  function attack(b, A, n) {
    tick();
    const key = b.key() + ':' + A + ':' + n;
    if (tt.has(key)) return tt.get(key);
    const D = other(A);
    let result = null;
    const v = vcf(b, A);
    if (v && !v.budget) result = { type: 'vcf', line: vcfLine(b, A, v.proof), depth: v.depth };
    else {
      const dFive = fivePts(b, D);
      if (dFive.length === 1) result = forcedBlock(b, A, n, dFive[0]);
      else if (dFive.length === 0 && n > 0) result = tryMoves(b, A, n);
    }
    tt.set(key, result);
    return result;
  }

  // 对方冲四，攻方只能堵。堵完若原来的威胁还在（对方停一手我方仍有 VCF），
  // 对方还得回来防——这一手堵不消耗威胁手数。
  function forcedBlock(b, A, n, at) {
    const D = other(A);
    if (!b.legal(at, A, RULE)) return null;
    return b.withMove(at, A, () => {
      if (fivePts(b, D).length) return null;
      const w = fivePts(b, A);
      if (w.length >= 2) return null; // 堵成活四：上层 VCF 会先找到
      if (w.length === 1) {
        if (!b.legal(w[0], D, RULE)) return null;
        const child = b.withMove(w[0], D, () => attack(b, A, n));
        return child ? { type: 'four', at, block: w[0], child, forced: true } : null;
      }
      const v = vcf(b, A);
      if (v && !v.budget) { const r = threatNode(b, A, at, v, n); return r && { ...r, forced: true }; }
      if (n === 0) return null;
      // 堵完威胁没了：这手堵本身得是新威胁（算一手）
      return null;
    });
  }

  // b 已含攻方刚走的 at；列出对方全部应法，每个都要能杀。childN = 子节点可用威胁手数
  function threatNode(b, A, at, v, childN) {
    const D = other(A);
    if (vcf(b, D)?.depth) return null; // 对方自己有 VCF：威胁不成立
    const defs = defenses(b, A, v);
    const kids = [];
    for (const p of defs) {
      const child = b.withMove(p, D, () => attack(b, A, childN));
      if (!child) { lastFail = name(p) + ' of ' + defs.length + ':' + defs.map(name).join(' '); return null; }
      kids.push({ at: p, child });
    }
    const threatLine = vcfLine(b, A, v.proof);
    // 防无可防：把人最先想到的堵法（堵在威胁主线攻方要走的点上）列出来，配上另一路杀法
    const futile = [];
    if (!kids.length) for (const m of threatLine) {
      if (m.p !== A || m.at == null || futile.length >= 4 || !b.legal(m.at, D, RULE)) continue;
      const alt = b.withMove(m.at, D, () => { const w = vcf(b, A); return w && !w.budget ? vcfLine(b, A, w.proof) : null; });
      if (alt) futile.push({ at: m.at, line: alt });
    }
    return { type: 'threat', at, shape: shapeOfMove(b, at, A), defenses: kids, threatLine, futile };
  }

  function tryMoves(b, A, n) {
    const D = other(A);
    const h = hint(b, A);
    const tryFour = (m) => b.withMove(m.at, A, () => {
      if (fivePts(b, D).length) return null;
      const w = fivePts(b, A);
      if (w.length !== 1 || !b.legal(w[0], D, RULE)) return null; // 活四、堵点禁手：VCF 已覆盖
      const child = b.withMove(w[0], D, () => attack(b, A, n));
      return child ? { type: 'four', at: m.at, block: w[0], child } : null;
    });
    const tryThreat = (c) => b.withMove(c.at, A, () => threatNode(b, A, c.at, c.vcf, n - 1));
    // 静手（做杀）：对方停一手我方能用 n-1 手威胁杀，但不是直接 VCF。
    // 对方可以自由应：应法 = 下了之后我方再也杀不了的点（只查可能影响这棵证明树的点）。
    const tryQuiet = (q) => {
      if (n < 2 || !nearMaterial(b, q, A) || !b.legal(q, A, RULE)) return null;
      return b.withMove(q, A, () => {
        if (fivePts(b, A).length || fivePts(b, D).length) return null;
        const passWin = attack(b, A, n - 1);
        if (!passWin) return null;
        if (vcf(b, D)?.depth) return null;
        const hot = cellsOf(passWin);
        const kids = [];
        for (const p of empties(b)) {
          if (!b.legal(p, D, RULE) || !relevant(b, p, D, hot)) continue;
          const child = b.withMove(p, D, () => attack(b, A, n - 1));
          if (!child) return null;
          if (hot.has(p)) kids.push({ at: p, child });
        }
        return { type: 'threat', at: q, shape: '做杀', quiet: true, defenses: kids, threatLine: flattenMain(passWin, A) };
      });
    };
    const fours = foursOf(b, A);
    const threats = threatMoves(b, A);
    const threatSet = new Set(threats.map((c) => c.at)), fourSet = new Set(fours.map((m) => m.at));
    // 引擎提示的那一手最先试，不论它是冲四、威胁还是静手
    if (h != null) {
      const r = fourSet.has(h) ? tryFour({ at: h }) : threatSet.has(h) ? tryThreat(threats.find((c) => c.at === h)) : tryQuiet(h);
      if (r) return r;
    }
    for (const c of threats) if (c.at !== h) { const r = tryThreat(c); if (r) return r; }
    for (const m of fours) if (m.at !== h) { const r = tryFour(m); if (r) return r; }
    if (n >= 2) for (const q of empties(b)) if (q !== h && !threatSet.has(q) && !fourSet.has(q)) { const r = tryQuiet(q); if (r) return r; }
    return null;
  }
  // 证明树用到的所有格子（攻方着、对方着、成五点）
  function cellsOf(node, out = new Set()) {
    if (!node) return out;
    if (node.type === 'vcf') { for (const m of node.line) if (m.at != null) out.add(m.at); return out; }
    out.add(node.at);
    if (node.type === 'four') { out.add(node.block); return cellsOf(node.child, out); }
    for (const d of node.defenses) { out.add(d.at); cellsOf(d.child, out); }
    return out;
  }
  // 对方下 p 可能影响这棵证明树：与树上某格同线且相距 ≤4，或 p 让对方在某五格窗口里有 ≥3 子
  function relevant(b, p, D, hot) {
    for (const w of b.incidence[p]) if (b.counts[D][w] >= 2 && b.counts[3 - D][w] === 0) return true;
    const a = rc(p);
    for (const q of hot) { const o = rc(q); const dr = o.r - a.r, dc = o.c - a.c; if (Math.max(Math.abs(dr), Math.abs(dc)) <= 4 && (dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc))) return true; }
    return false;
  }

  // 给定一手 m（攻方），找对方一个能化解的应法及理由；用于“诱着为什么不行”
  function refute(b, A, m, n) {
    const D = other(A);
    return b.withMove(m, A, () => {
      const w = fivePts(b, A);
      if (w.length >= 2) return null; // 这手本身就赢
      if (w.length === 1) {
        const block = w[0];
        if (!b.legal(block, D, RULE)) return null;
        const ok = b.withMove(block, D, () => attack(b, A, n));
        return ok ? null : { at: block, forced: true };
      }
      const dv = vcf(b, D);
      if (dv?.depth) return { at: vcfLine(b, D, dv.proof)[0].at, counterVcf: vcfLine(b, D, dv.proof) };
      const v = vcf(b, A);
      if (!(v && !v.budget)) return { at: null, notThreat: true };
      const defs = defenses(b, A, v);
      for (const p of defs) {
        const ok = b.withMove(p, D, () => attack(b, A, n - 1));
        if (!ok) return { at: p };
      }
      return null; // 其实能赢
    });
  }

  return { attack, defenses, threatMoves, refute, threatNode, setGuard, get nodes() { return nodes; } };
}

// ---------- 解释 ----------
// 对方应法 p 属于哪种防守（落 p 前的局面 b，攻方刚走完 m）
function defenseKind(b, A, m, p) {
  const D = other(A);
  const kinds = [];
  const beforeForb = A === BLACK ? forbiddenSet(b) : new Set();
  b.withMove(p, D, () => {
    const f = fivePts(b, D);
    if (f.length >= 2) kinds.push('反活四');
    else if (f.length === 1) kinds.push('反冲四');
    else {
      const lf = liveFourMoves(b, D).length;
      // p 形成对方活三（下一手能成活四）
      const threeThrough = liveFourMoves(b, D).some((x) => b.withMove(x, D, () => b.fourGroups(x, D, RULE).some((g) => g.wins.length >= 2 && g.stones.includes(p))));
      if (threeThrough) kinds.push('反活三');
      else if (lf === 0 && foursOf(b, D).some((x) => b.withMove(x.at, D, () => b.fourGroups(x.at, D, RULE).some((g) => g.stones.includes(p))))) kinds.push('做眠三(留反冲四)');
    }
    if (A === BLACK) {
      const after = forbiddenSet(b);
      const newly = [...after].filter((q) => !beforeForb.has(q));
      if (newly.length) kinds.push('造禁手:' + newly.map(name).join('/'));
    }
  });
  // 和攻方这手是否同一条线、离得多远
  const a = rc(m), o = rc(p);
  const dr = o.r - a.r, dc = o.c - a.c, d = Math.max(Math.abs(dr), Math.abs(dc));
  const same = dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc);
  if (!kinds.some((k) => k.startsWith('反'))) kinds.unshift(same && d <= 4 ? (d === 1 ? '贴身挡' : d >= 3 ? '远端/跳挡' : '挡') : '外线(破后续点)');
  return kinds;
}

// 人类第一眼会想走的着法：冲四、活三、四三，离已有子近，按“诱惑度”排序
function temptingMoves(b, A) {
  const out = [];
  for (const q of empties(b)) {
    if (!nearMaterial(b, q, A) || !b.legal(q, A, RULE)) continue;
    const shape = b.withMove(q, A, () => shapeOfMove(b, q, A));
    if (shape === '做杀') continue;
    const score = { 双四: 9, 四三: 8, 活四: 10, 双活三: 7, 冲四: 4, 活三: 5 }[shape] || 0;
    out.push({ at: q, shape, score });
  }
  return out.sort((x, y) => y.score - x.score);
}

function flattenMain(node, A, out = []) {
  // 主线：每个威胁取第一个应法往下走
  if (!node) return out;
  const D = other(A);
  if (node.type === 'vcf') { for (const m of node.line) out.push({ at: m.at, p: m.p, note: m.note === 'five' ? '成五' : m.note === 'block' ? '堵' : m.note === 'pass' ? '停' : m.note }); return out; }
  if (node.type === 'four') { out.push({ at: node.at, p: A, note: '冲四' }, { at: node.block, p: D, note: '堵' }); return flattenMain(node.child, A, out); }
  out.push({ at: node.at, p: A, note: node.shape });
  if (!node.defenses.length) return out;
  out.push({ at: node.defenses[0].at, p: D, note: '防' });
  return flattenMain(node.defenses[0].child, A, out);
}

function threatCount(node) {
  if (!node || node.type === 'vcf') return 0;
  if (node.type === 'four') return threatCount(node.child);
  return 1 + Math.max(0, ...node.defenses.map((d) => threatCount(d.child)));
}
function leafStats(node, acc = { lines: 0, maxPly: 0 }, ply = 0) {
  if (!node) return acc;
  if (node.type === 'vcf') { acc.lines++; acc.maxPly = Math.max(acc.maxPly, ply + node.line.length); return acc; }
  if (node.type === 'four') return leafStats(node.child, acc, ply + 2);
  if (!node.defenses.length) { acc.lines++; acc.maxPly = Math.max(acc.maxPly, ply + 1 + (node.threatLine?.length || 0)); return acc; }
  for (const d of node.defenses) leafStats(d.child, acc, ply + 2);
  return acc;
}

const NOTE = { five: '成五', block: '堵', four: '冲四', 'unanswerable-four': '活四', pass: '禁手不能堵' };
// 把证明树转成可序列化 + 带讲解的结构
function serialize(b, A, node) {
  const D = other(A);
  if (node.type === 'vcf') return { type: 'vcf', line: node.line.map((m) => ({ m: name(m.at), p: m.p, note: NOTE[m.note] ?? m.note })) };
  if (node.type === 'four') {
    const child = b.withMove(node.at, A, () => b.withMove(node.block, D, () => serialize(b, A, node.child)));
    return { type: 'four', m: name(node.at), block: name(node.block), forced: !!node.forced, child };
  }
  return b.withMove(node.at, A, () => ({
    type: 'threat', m: name(node.at), shape: node.forced ? '堵四·' + node.shape : node.shape, forced: !!node.forced, quiet: !!node.quiet,
    threat: (node.threatLine || []).map((m) => ({ m: name(m.at), p: m.p, note: NOTE[m.note] ?? m.note })),
    futile: (node.futile || []).map((f) => ({ m: name(f.at), line: f.line.map((m) => ({ m: name(m.at), p: m.p, note: NOTE[m.note] ?? m.note })) })),
    defenses: node.defenses.map((d) => ({
      m: name(d.at), kind: defenseKind(b, A, node.at, d.at),
      child: b.withMove(d.at, D, () => serialize(b, A, d.child)),
    })),
  }));
}

// 行棋顺序：主线前两手威胁对调，看还能不能杀
function orderCheck(b, A, S, node) {
  // 找主线上的前两手攻方非冲四着
  const main = flattenMain(node, A);
  const att = main.filter((m) => m.p === A);
  if (att.length < 2 || node.type !== 'threat') return null;
  const first = att[0].at, second = att[1].at;
  if (!b.legal(second, A, RULE)) return { second: name(second), ok: false, why: '先走这手是禁手' };
  const r = S.refute(b, A, second, MAX_THREATS - 1);
  return r ? { second: name(second), ok: false, refute: r.at == null ? null : name(r.at), why: r.notThreat ? '这手单独走不成威胁，对方可以脱先' : r.counterVcf ? '对方先手 VCF 反杀' : '对方有应法化解' } : { second: name(second), ok: true };
}

function explainText(puzzle) {
  const A = puzzle.attacker === 'black' ? '黑' : '白';
  if (!puzzle.solved) return `${puzzle.status === 'budget' ? '时间不够' : `在 ${MAX_THREATS} 手威胁内`}没找到必胜。`;
  const t = puzzle.tree;
  const parts = [];
  if (t.type === 'vcf') parts.push(`${A}方直接 VCF：${t.line.filter((m) => m.p === puzzle.attackerId).map((m) => m.m).join('、')}。`);
  else {
    let n = t, prefix = [];
    while (n.type === 'four') { prefix.push(n.m); n = n.child; }
    if (prefix.length) parts.push(`先冲四 ${prefix.join('、')}，`);
    parts.push(n.defenses.length ? `关键手 ${n.m}（${n.shape}）。对方有 ${n.defenses.length} 种防法：` : `关键手 ${n.m}（${n.shape}）：同时留下两路以上的 VCF，对方怎么防都挡不住。`);
    for (const d of n.defenses) {
      let c = d.child, how;
      if (c.type === 'vcf') how = `VCF ${c.line.filter((m) => m.p === puzzle.attackerId).map((m) => m.m).join('→')}`;
      else { let pre = []; while (c.type === 'four') { pre.push(c.m); c = c.child; } how = `${pre.length ? '冲四 ' + pre.join('、') + ' 后' : ''}${c.type === 'threat' ? `再走 ${c.m}（${c.shape}）` : 'VCF'}`; }
      parts.push(`  · ${d.m}（${d.kind.join('，')}）→ ${how}`);
    }
  }
  for (const tr of puzzle.traps) parts.push(`陷阱：${tr.m}（${tr.shape}）看着能杀，${tr.reason}`);
  if (puzzle.order && !puzzle.order.ok) parts.push(`顺序：若先走 ${puzzle.order.second}，${puzzle.order.why}${puzzle.order.refute ? `（${puzzle.order.refute}）` : ''}。`);
  return parts.join('\n');
}

function trapReason(b, A, m, r, S) {
  const D = other(A);
  if (!r) return null;
  if (r.notThreat) return '但它不构成真正的威胁，对方可以不理。';
  if (r.counterVcf) return `但对方先手 VCF 反杀：${r.counterVcf.filter((x) => x.p === D).map((x) => name(x.at)).join('→')}。`;
  if (r.forced) {
    const kinds = b.withMove(m, A, () => defenseKind(b, A, m, r.at));
    return `对方堵 ${name(r.at)}（${kinds.join('，')}）后攻势断了。`;
  }
  const kinds = b.withMove(m, A, () => defenseKind(b, A, m, r.at));
  return `对方 ${name(r.at)}（${kinds.join('，')}）化解。`;
}

// 证明树里攻方第一手（跳过开头的强制冲四）
function firstAttackerMove(node) { return node.type === 'vcf' ? node.line[0]?.at : node.at; }

// 化解之后用引擎双方各走几手，演示攻方“顺着想”会怎么被反击
function playout(b, prefix, A, plies) {
  if (!rapfi) return [];
  const placed = [], out = [];
  try {
    for (const m of prefix) { b.put(m.at, m.p); placed.push(m.at); }
    let p = A;
    for (let i = 0; i < plies; i++) {
      if (fivePts(b, other(p)).length === 0 && placed.length && b.wonAt(placed[placed.length - 1], other(p), RULE)) break;
      const h = hint(b, p);
      if (h == null || b.cells[h] || !b.legal(h, p, RULE)) break;
      b.put(h, p); placed.push(h);
      out.push({ m: name(h), p, note: b.wonAt(h, p, RULE) ? '成五' : fivePts(b, p).length ? '冲四' : '' });
      if (b.wonAt(h, p, RULE)) break;
      p = other(p);
    }
  } finally { for (let k = placed.length - 1; k >= 0; k--) b.undo(placed[k]); }
  return out;
}

// 诱着的“故事”：人走了诱着 → 对方化解 → 人顺着再走最显眼的冲四/活三 → 对方再化解……
// 最多追两轮，看清楚攻势是怎么被反三、反四、禁手一步步拆掉的。
function trapStory(b, A, S, q, shape, r, n) {
  const D = other(A), line = [{ m: name(q), p: A, note: shape }], said = [];
  const placed = [];
  const put = (at, p) => { b.put(at, p); placed.push(at); };
  try {
    let m = q, ref = r, mShape = shape;
    for (let round = 0; round < 3 && ref; round++) {
      if (round > 0) { line.push({ m: name(m), p: A, note: mShape }); }
      if (ref.counterVcf) {
        b.withMove(m, A, () => {});
        for (const x of ref.counterVcf) line.push({ m: name(x.at), p: x.p, note: x.p === D ? '反杀' : '只能堵' });
        said.push(`${round ? `再走 ${name(m)}（${mShape}），` : ''}对方先手 VCF 反杀`);
        break;
      }
      if (ref.notThreat) { said.push(`${round ? `再走 ${name(m)}，` : ''}这手不构成威胁，对方可以脱先反攻`); break; }
      const kinds = b.withMove(m, A, () => defenseKind(b, A, m, ref.at));
      line.push({ m: name(ref.at), p: D, note: kinds.join('，') });
      said.push(`${round ? `再走 ${name(m)}（${mShape}），` : ''}${ref.forced ? '对方堵' : '对方'} ${name(ref.at)}（${kinds.join('，')}）`);
      put(m, A); put(ref.at, D);
      if (fivePts(b, D).length) { // 对方的防守手带出了四：攻方先得堵
        const blk = fivePts(b, D)[0];
        if (!b.legal(blk, A, RULE)) { said.push(`黑棋堵 ${name(blk)} 是禁手，直接输`); line.push({ m: name(blk), p: A, note: '禁手点' }); break; }
        line.push({ m: name(blk), p: A, note: '只能堵' }); put(blk, A);
        said.push(`攻方只能先堵 ${name(blk)}，失去先手`);
        break;
      }
      // 人顺着想：当前最显眼的进攻手
      const next = temptingMoves(b, A).find((t) => t.at !== m);
      if (!next) break;
      S.setGuard(budget({ timeMs: TRAP_MS / 2, nodeLimit: 2e9 }));
      let r2;
      try { r2 = S.refute(b, A, next.at, n); } catch (err) { if (!(err instanceof BudgetExceeded)) throw err; break; }
      if (!r2) break;
      m = next.at; mShape = next.shape; ref = r2;
    }
  } finally { for (let k = placed.length - 1; k >= 0; k--) b.undo(placed[k]); }
  return { line, reason: said.join('；') + '，攻势断了。' };
}

// ---------- 主流程 ----------
function parsePuzzle(raw, idx) {
  const stones = [];
  for (const v of raw) {
    if (typeof v !== 'string' || !v.includes(',')) continue;
    const [coord, color] = v.split(',');
    const col = coord.charCodeAt(0) - 65, rank = Number(coord.slice(1));
    stones.push({ q: (SIZE - rank) * SIZE + col, p: Number(color), coord });
  }
  // 和应用一致：按预置子总数奇偶定先手
  const attackerId = stones.length % 2 === 0 ? BLACK : WHITE;
  return { index: idx, stones, attackerId };
}

function solveOne(pz) {
  const b = new Board(SIZE);
  for (const s of pz.stones) b.put(s.q, s.p);
  const A = pz.attackerId;
  const guard = budget({ timeMs: PUZZLE_MS, nodeLimit: 2e9 });
  const S = makeSearch(guard);
  const t0 = performance.now();
  const rec = {
    index: pz.index, attacker: A === BLACK ? 'black' : 'white', attackerId: A,
    stones: pz.stones.map((s) => `${s.coord},${s.p}`),
  };
  try {
    let node = null, used = 0;
    for (let n = 0; n <= MAX_THREATS && !node; n++) { node = S.attack(b, A, n); used = n; }
    rec.solved = !!node;
    rec.status = node ? 'win' : 'not-found';
    if (node) {
      rec.threats = threatCount(node);
      rec.tree = serialize(b, A, node);
      rec.main = flattenMain(node, A).map((m) => ({ m: name(m.at), p: m.p, note: m.note }));
      const st = leafStats(node);
      rec.branches = st.lines; rec.maxPly = st.maxPly;
      // 第一手：所有候选（人会想到的冲四/活三/四三 + 全部威胁手）逐个判定能否必胜
      const cands = temptingMoves(b, A);
      const allFirst = new Map(cands.map((c) => [c.at, c.shape]));
      for (const t of S.threatMoves(b, A)) if (!allFirst.has(t.at)) allFirst.set(t.at, b.withMove(t.at, A, () => shapeOfMove(b, t.at, A)));
      const firstWins = [], traps = [], unknown = [];
      const answer = firstAttackerMove(node);
      for (const [q, shape] of allFirst) {
        if (q === answer) { firstWins.push({ m: name(q), shape }); continue; }
        S.setGuard(budget({ timeMs: TRAP_MS, nodeLimit: 2e9 }));
        let r;
        try { r = S.refute(b, A, q, used); } catch (err) { if (!(err instanceof BudgetExceeded)) throw err; unknown.push(name(q)); continue; }
        if (!r) { firstWins.push({ m: name(q), shape }); continue; }
        const tempting = cands.find((c) => c.at === q);
        if (!tempting || traps.length >= MAX_TRAPS) continue;
        const { line, reason } = trapStory(b, A, S, q, shape, r, used);
        traps.push({ m: name(q), shape, score: tempting.score, refute: r.at == null ? null : name(r.at), reason, line });
      }
      rec.firstWins = firstWins;
      rec.unique = firstWins.length === 1;
      rec.undecided = unknown;
      rec.traps = traps;
      S.setGuard(budget({ timeMs: TRAP_MS, nodeLimit: 2e9 }));
      try { rec.order = orderCheck(b, A, S, node); } catch (err) { if (!(err instanceof BudgetExceeded)) throw err; rec.order = null; }
    }
  } catch (e) {
    if (!(e instanceof BudgetExceeded)) throw e;
    rec.solved = false; rec.status = 'budget';
  }
  rec.ms = Math.round(performance.now() - t0);
  rec.nodes = S.nodes;
  rec.text = explainText(rec);
  return rec;
}

/** 换题前清掉缓存和计数 */
function resetCaches() { vcfCache.clear(); hintCache.clear(); vcfCalls = vcfBudget = vcfMs = hintCalls = 0; }

export { vcf, hint, name, fivePts, shapeOfMove, Board, BLACK, WHITE, budget, BudgetExceeded, parsePuzzle, solveOne, flattenMain, serialize, threatCount, leafStats, resetCaches };
const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
const raw = JSON.parse(fs.readFileSync(path.join(SRC, FILE + '.json'), 'utf8'));
const list = (Array.isArray(raw) ? raw : raw.puzzles).map((r, i) => parsePuzzle(r, i + 1)).filter((p) => p.stones.length);
const todo = list.filter((p) => p.index >= FROM).slice(0, LIMIT || undefined);
fs.mkdirSync(OUT_DIR, { recursive: true });
const outFile = path.join(OUT_DIR, FILE + '.json');
const prev = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')).puzzles : [];
const byIdx = new Map(prev.map((p) => [p.index, p]));
for (const pz of todo) {
  vcfCache.clear(); vcfCalls = vcfBudget = vcfMs = hintCalls = 0; hintCache.clear();
  const rec = solveOne(pz);
  byIdx.set(rec.index, rec);
  console.log(`#${rec.index} ${rec.attacker} ${rec.status} 威胁${rec.threats ?? '-'} 首手胜着${rec.firstWins?.map((x) => x.m).join('/') ?? '-'} 陷阱${rec.traps?.length ?? 0} ${rec.ms}ms vcf调用${vcfCalls} 超预算${vcfBudget} vcf耗时${Math.round(vcfMs)} 引擎提示${hintCalls}`);
  fs.writeFileSync(outFile, JSON.stringify({ pack: FILE, rule: RULE, maxThreats: MAX_THREATS, updatedAt: new Date().toISOString(), puzzles: [...byIdx.values()].sort((a, b) => a.index - b.index) }, null, 1));
}
}
