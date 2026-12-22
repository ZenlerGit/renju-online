/**
 * 批量解三手胜题库：对 data/sanshou/kaibao.json 的每道题做精确 VCT 证明（scripts/vct-explain.mjs 的搜索），
 * 输出能直接在后台「上传题集」补答案的标准格式。
 *
 * 用法（仓库根目录）：
 *   node scripts/solve-sanshou.mjs --jobs 12 --rapfi <Rapfi 网页版目录>   # 分 12 个进程跑全部，跑完合并
 *   node scripts/solve-sanshou.mjs --set 三手胜1-入门题 --limit 5            # 只跑一部分（单进程）
 *   node scripts/solve-sanshou.mjs --merge                                   # 只合并已有结果
 * 参数：--depth 最多几手非冲四威胁（默认 5），--ms 每题最长毫秒（默认 120000），--retry 重跑没解出的题。
 *
 * 依赖 gomoku-lab 的 vcf-generator（D:/zProject/gomoku-lab），Rapfi 只用来排先试哪一手，可不给。
 * 中途停了再跑会跳过已有结果。
 * 输出：
 *   data/sanshou/solve/part-<k>.json  每个进程的原始结果（含证明树）
 *   data/sanshou/answers.json         解出的题，标准格式（answer = 主变化，solution = 证明树）
 *   data/sanshou/solve/report.md      统计和没解出的题
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const has = (n) => args.includes(n);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = path.join(ROOT, 'data/sanshou/kaibao.json');
const OUT_DIR = path.join(ROOT, 'data/sanshou/solve');
const ANSWERS = path.join(ROOT, 'data/sanshou/answers.json');
const DEPTH = Number(arg('--depth', '5')) || 5;
const MS = Number(arg('--ms', '120000')) || 120000;
const JOBS = Number(arg('--jobs', '0')) || 0;
const SHARD = arg('--shard', '');
const SET = arg('--set', '');
const LIMIT = Number(arg('--limit', '0')) || 0;

const all = JSON.parse(fs.readFileSync(BASE, 'utf8')).puzzles;
fs.mkdirSync(OUT_DIR, { recursive: true });

if (has('--merge')) {
  merge();
} else if (JOBS > 0) {
  await runJobs();
  merge();
} else {
  await solveShard();
}

/** 分 JOBS 个子进程，每个跑 id 哈希落在自己那份的题 */
async function runJobs() {
  const pass = args.filter((a, i) => a !== '--jobs' && args[i - 1] !== '--jobs');
  const started = Date.now();
  await Promise.all(
    Array.from({ length: JOBS }, (_, k) => new Promise((ok) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...pass, '--shard', `${k}/${JOBS}`], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
      child.stdout.on('data', (d) => process.stdout.write(String(d).split('\n').filter(Boolean).map((l) => `[${k}] ${l}\n`).join('')));
      child.on('exit', ok);
    })),
  );
  console.log(`全部进程结束，用时 ${Math.round((Date.now() - started) / 60000)} 分钟`);
}

async function solveShard() {
  const S = await import(pathToFileURL(path.join(ROOT, 'scripts/vct-explain.mjs')).href);
  const [k, n] = SHARD ? SHARD.split('/').map(Number) : [0, 1];
  const file = path.join(OUT_DIR, `part-${k}.json`);
  const done = new Map(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).map((r) => [r.id, r]) : []);
  let list = all.filter((p, i) => i % n === k && (!SET || p.set === SET));
  if (LIMIT) list = list.slice(0, LIMIT);
  for (const p of list) {
    const prev = done.get(p.id);
    if (prev && (prev.status === 'win' || !has('--retry'))) continue;
    const rec = solveOne(S, p);
    done.set(p.id, rec);
    console.log(`${p.set} 第 ${p.no} 题 ${p.side === 'black' ? '黑先' : '白先'}：${rec.status === 'win' ? `解出 · 威胁 ${rec.threats} · ${rec.answer.join(' ')}` : rec.status === 'budget' ? '超时' : `${DEPTH} 手威胁内没找到`} · ${rec.ms}ms`);
    fs.writeFileSync(file, JSON.stringify([...done.values()]));
  }
}

/**
 * 主变化：每个威胁取第一个应法往下走；防无可防的威胁，取一个人最先想到的堵法（堵在攻方要走的点上）走到成五。
 * 黑棋因禁手堵不了时有一手 at 为 null（停一手）。
 */
function mainLine(node, A, D, out = []) {
  if (!node) return out;
  const push = (line) => { for (const m of line) out.push({ at: m.at, p: m.p, note: m.note }); };
  if (node.type === 'vcf') return push(node.line), out;
  if (node.type === 'four') {
    out.push({ at: node.at, p: A, note: 'four' }, { at: node.block, p: D, note: 'block' });
    return mainLine(node.child, A, D, out);
  }
  out.push({ at: node.at, p: A, note: node.shape });
  if (node.defenses.length) {
    out.push({ at: node.defenses[0].at, p: D, note: 'defend' });
    return mainLine(node.defenses[0].child, A, D, out);
  }
  if (node.futile?.length) {
    out.push({ at: node.futile[0].at, p: D, note: 'defend' });
    push(node.futile[0].line);
  }
  return out;
}

/** 把主变化在棋盘上走一遍：每手都合法，最后攻方成五（或黑棋堵不了，因禁手停一手） */
function replayOk(S, b, line, A, stoppedByForbidden) {
  const placed = [];
  let ok = line.length > 0;
  for (const m of line) {
    if (b.cells[m.at] || !b.legal(m.at, m.p, 'renju')) { ok = false; break; }
    b.put(m.at, m.p);
    placed.push(m.at);
  }
  const last = line[line.length - 1];
  if (ok && !stoppedByForbidden) ok = last.p === A && b.wonAt(last.at, A, 'renju');
  for (const q of placed.reverse()) b.undo(q);
  return ok;
}

function solveOne(S, p) {
  S.resetCaches();
  const A = p.side === 'black' ? S.BLACK : S.WHITE;
  const b = new S.Board(15);
  for (const [list, id] of [[p.black, S.BLACK], [p.white, S.WHITE]]) {
    for (const c of list) b.put((15 - Number(c.slice(1))) * 15 + (c.charCodeAt(0) - 65), id);
  }
  const t0 = performance.now();
  const search = S.makeSearch(S.budget({ timeMs: MS, nodeLimit: 2e9 }));
  const rec = { id: p.id, set: p.set, no: p.no, side: p.side, status: 'not-found' };
  try {
    let node = null;
    for (let t = 0; t <= DEPTH && !node; t++) node = search.attack(b, A, t);
    if (node) {
      const main = mainLine(node, A, A === S.BLACK ? S.WHITE : S.BLACK);
      // 主变化：黑棋因禁手堵不了（停一手）时到那一手为止，后面就是攻方成五
      const cut = main.findIndex((m) => m.at == null);
      rec.status = 'win';
      rec.threats = S.threatCount(node);
      rec.answer = (cut < 0 ? main : main.slice(0, cut)).map((m) => S.name(m.at));
      rec.notes = (cut < 0 ? main : main.slice(0, cut)).map((m) => m.note);
      rec.solution = S.serialize(b, A, node);
      rec.checked = replayOk(S, b, cut < 0 ? main : main.slice(0, cut), A, cut >= 0);
      const st = S.leafStats(node);
      rec.branches = st.lines;
      rec.maxPly = st.maxPly;
    }
  } catch (e) {
    if (!(e instanceof S.BudgetExceeded)) throw e;
    rec.status = 'budget';
  }
  rec.ms = Math.round(performance.now() - t0);
  return rec;
}

/** 合并各进程结果，写标准格式的答案文件和报告 */
function merge() {
  const byId = new Map();
  for (const f of fs.readdirSync(OUT_DIR).filter((f) => /^part-\d+\.json$/.test(f))) {
    for (const r of JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), 'utf8'))) byId.set(r.id, r);
  }
  const solved = [];
  const sets = new Map();
  for (const p of all) {
    const r = byId.get(p.id);
    const s = sets.get(p.set) ?? { total: 0, win: 0, budget: 0, none: 0, todo: 0, threats: {}, misses: [] };
    sets.set(p.set, s);
    s.total++;
    if (!r) { s.todo++; continue; }
    if (r.status === 'win') {
      s.win++;
      if (!r.checked) s.unchecked = (s.unchecked ?? 0) + 1;
      s.threats[r.threats] = (s.threats[r.threats] ?? 0) + 1;
      solved.push({ set: p.set, no: p.no, side: p.side, black: p.black, white: p.white, answer: r.answer, threats: r.threats, solution: r.solution });
    } else {
      s[r.status === 'budget' ? 'budget' : 'none']++;
      s.misses.push(`${p.no}${r.status === 'budget' ? '（超时）' : ''}`);
    }
  }
  fs.writeFileSync(ANSWERS, `{"format":"renju-sanshou","version":1,"puzzles":[\n${solved.map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`);
  const lines = ['# 三手胜题库求解报告', '', `生成时间：${new Date().toISOString()}；威胁数 = 主变化里非冲四的进攻手数（最坏应对下）。`, '', '| 题集 | 题数 | 解出 | 超时 | 没找到 | 未跑 | 威胁数分布 | 没解出的题号 |', '|---|---:|---:|---:|---:|---:|---|---|'];
  let tot = 0, win = 0;
  for (const [name, s] of sets) {
    tot += s.total;
    win += s.win;
    lines.push(`| ${name} | ${s.total} | ${s.win} | ${s.budget} | ${s.none} | ${s.todo} | ${Object.entries(s.threats).map(([k, v]) => `${k}:${v}`).join(' ')} | ${s.misses.join('、')} |`);
  }
  lines.push('', `合计 ${tot} 题，解出 ${win} 题；主变化复盘没走通的：${[...sets].filter(([, s]) => s.unchecked).map(([n, s]) => `${n} ${s.unchecked} 题`).join('、') || '无'}。`);
  fs.writeFileSync(path.join(OUT_DIR, 'report.md'), `${lines.join('\n')}\n`);
  console.log(`合并完：${win} / ${tot} 题解出 → ${ANSWERS}`);
}
