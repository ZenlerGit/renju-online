/**
 * 把开宝五子棋 App 的非 VCF 题集和五子棋小工具（renjutool.top）的三手胜题整理成三手胜基础题库（标准格式）。
 *
 *   node --experimental-strip-types scripts/build-sanshou.ts [开宝题集目录] [小工具题集目录]
 *
 * 输出到仓库外的内容目录 sanshou/puzzles.json（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content），再到后台「VCT 残局」换基础题库。同一局面（含旋转/镜像）只留第一次出现的，后面的记进 alsoIn；已有的答案照旧保留。
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { recognize, winInOf, type SanshouPuzzle, type SetMeta } from '../apps/server/src/sanshouPool.ts';

const KAIBAO = process.argv[2] ?? 'D:/zProject/gomoku-lab/public/puzzles/kaibao';
const TOOL = process.argv[3] ?? 'D:/zProject/renjutool-puzzles';
const OUT = resolve(process.env.RENJU_CONTENT ?? resolve(import.meta.dirname, '../../renju-content'), 'sanshou/puzzles.json');

/** answerBy：engine 是引擎下赢的，proof 是对手每种防法都证明过的（见 scripts/solve-sanshou.mjs） */
type Puzzle = SanshouPuzzle & { answerBy?: 'engine' | 'proof' };

const KAIBAO_SETS: [string, Partial<SetMeta>][] = [
  ['三手胜1-入门题.json', { goal: '三手胜', difficulty: '入门' }],
  ['三手胜2-初级题.json', { goal: '三手胜', difficulty: '初级' }],
  ['三手胜3-中级题.json', { goal: '三手胜', difficulty: '中级' }],
  ['三手胜4-高级题.json', { goal: '三手胜', difficulty: '高级' }],
  ['坂田吾朗追诘胜-黑先.json', { goal: '追诘胜', author: '坂田吾朗', book: '坂田吾朗追诘胜' }],
  ['坂田吾朗追诘胜-白先.json', { goal: '追诘胜', author: '坂田吾朗', book: '坂田吾朗追诘胜' }],
  ['天狗道场2020-黑先.json', { book: '天狗道场 2020' }],
  ['天狗道场2020-白先.json', { book: '天狗道场 2020' }],
  ['棋谱控高级题.json', { book: '棋谱控', difficulty: '高级' }],
  ['棋谱控超级题.json', { book: '棋谱控', difficulty: '超级' }],
  ['日本段级位测试题.json', { book: '日本段级位测试', difficulty: '段级位' }],
  ['五子棋九段感觉-习题.json', { book: '五子棋九段感觉' }],
  ['五子棋发阳论残本1.4.json', { set: '发阳论', book: '五子棋发阳论（残本 1.4）' }],
  ['白先胜100题_puzzle.json', { set: '白先胜100题' }],
];

const out: Puzzle[] = [];
const byId = new Map<string, Puzzle>();
const report: string[] = [];

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

function addSet(data: unknown, file: string, meta: Partial<SetMeta>) {
  const r = recognize(data, file, meta);
  if ('error' in r) throw new Error(`${file}：${r.error}`);
  let kept = 0;
  let dup = 0;
  const bad: string[] = [];
  for (const it of r.items) {
    const p = it.puzzle;
    if (!p) {
      bad.push(`第 ${it.no} 题${it.error}`);
      continue;
    }
    const first = byId.get(p.id);
    if (first) {
      dup++;
      first.alsoIn.push(`${p.set} 第 ${p.no} 题`);
      if (p.goal && p.goal !== first.goal) {
        first.note = [first.note, `「${p.set}」第 ${p.no} 题标为${p.goal}`].filter(Boolean).join('；');
        if (p.winIn && !first.winIn) first.winIn = p.winIn;
      }
      continue;
    }
    byId.set(p.id, p);
    out.push(p);
    kept++;
  }
  report.push(`${r.meta.set}：${r.items.length} 条，收 ${kept}，和前面重复 ${dup}${bad.length ? `，跳过 ${bad.join('、')}` : ''}`);
}

for (const [file, meta] of KAIBAO_SETS) addSet(readJson(join(KAIBAO, file)), file, { source: '开宝五子棋 1.5.1（用户提供 APK）', ...meta });
for (const file of readdirSync(TOOL).sort()) {
  // 网站教操作用的演示，不是题
  if (file === '例题演示.json') continue;
  const data = readJson(join(TOOL, file)) as { puzzles?: { mode?: number }[] };
  // mode 67 是三手胜；题号是在这个题集的三手胜题里第几道
  const puzzles = data.puzzles?.filter((p) => p.mode === 67) ?? [];
  if (!puzzles.length) continue;
  const set = file.replace(/(_puzzle)?\.json$/, '');
  addSet({ ...data, puzzles }, file, { set, source: '五子棋小工具（renjutool.top）', difficulty: set.startsWith('入门') ? '入门' : '' });
}

if (existsSync(OUT)) {
  for (const old of (readJson(OUT) as { puzzles: Puzzle[] }).puzzles) {
    const p = byId.get(old.id);
    if (p && old.answer.length) Object.assign(p, { answer: old.answer, answerBy: old.answerBy });
  }
}

// 题目要求只认题集名上写了的；坂田的追诘胜、白先胜 100 题的 VCT 是原书的要求，留着
for (const p of out) {
  if (p.goal !== '三手胜') continue;
  p.goal = /三手[胜詰]/.test(p.set) ? '三手胜' : /五手[胜詰]/.test(p.set) ? '五手胜' : '';
  p.winIn = winInOf(p.goal);
}

// 超难题：下面几套整套算；别的题集里没解出的、答案 25 手以上的（题集名标了三手胜的不看手数），挪到「其他难题」，原来的题号记进 alsoIn
const HARD_SETS = ['棋谱控高级题', '棋谱控超级题', '五子棋九段感觉-习题', '发阳论'];
let hardNo = 0;
for (const p of out) {
  if (!HARD_SETS.includes(p.set)) {
    if (p.answer.length > 0 && (p.answer.length < 25 || p.goal === '三手胜')) continue;
    p.alsoIn.unshift(`${p.set} 第 ${p.no} 题`);
    p.set = '其他难题';
    p.no = ++hardNo;
  }
  p.difficulty = '超难';
}
// 玩家端的先后：三手胜、五手胜、综合、超难题，「其他难题」垫底
const rank = (p: Puzzle) => (p.set === '其他难题' ? 4 : p.difficulty === '超难' ? 3 : p.goal === '三手胜' ? 0 : p.goal === '五手胜' ? 1 : 2);
out.sort((a, b) => rank(a) - rank(b));
writeFileSync(OUT, `{"format":"renju-sanshou","version":1,"puzzles":[\n${out.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`);
console.log(report.join('\n'));
console.log(`共 ${out.length} 题 → ${OUT}`);
