/**
 * 把开宝五子棋 App 里的非 VCF 题集整理成三手胜基础题库（标准格式）。
 *
 *   node --experimental-strip-types scripts/build-sanshou.ts [题集目录]
 *
 * 题集目录默认 D:/zProject/gomoku-lab/public/puzzles/kaibao，输出 data/sanshou/kaibao.json。
 * 同一局面（含旋转/镜像）只留第一次出现的，后面的记进 alsoIn。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { recognize, type SanshouPuzzle, type SetMeta } from '../apps/server/src/sanshouPool.ts';

const SRC = process.argv[2] ?? 'D:/zProject/gomoku-lab/public/puzzles/kaibao';
const OUT = resolve(import.meta.dirname, '../data/sanshou/kaibao.json');
const SOURCE = '开宝五子棋 1.5.1（用户提供 APK）';

const SETS: [string, Partial<SetMeta>][] = [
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
  ['五子棋发阳论残本1.4.json', { book: '五子棋发阳论（残本 1.4）' }],
  ['白先胜100题_puzzle.json', { set: '白先胜100题' }],
];

const out: SanshouPuzzle[] = [];
const byId = new Map<string, SanshouPuzzle>();
const report: string[] = [];
for (const [file, meta] of SETS) {
  const r = recognize(JSON.parse(readFileSync(join(SRC, file), 'utf8')), file, { source: SOURCE, ...meta });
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
mkdirSync(resolve(OUT, '..'), { recursive: true });
writeFileSync(OUT, `{"format":"renju-sanshou","version":1,"puzzles":[\n${out.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`);
console.log(report.join('\n'));
console.log(`共 ${out.length} 题 → ${OUT}`);
