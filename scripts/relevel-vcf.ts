/**
 * 用游戏自己的判题（apps/web/src/endgame/vcf.ts，有禁手规则）重算每道残局题的攻方步数，改到正确等级。
 * 解不出的、一步就赢的直接删掉；挑战池只到 5 级，6 级（攻方 7 步以上）的挑战题并进练习池。
 *
 * 用法（仓库根目录）：
 *   node --experimental-strip-types --no-warnings scripts/relevel-vcf.ts            一次算完并改写 apps/web/public/vcf
 *   node ... scripts/relevel-vcf.ts --part 0/4   只算四分之一，结果存 .vcf-relevel/part-0.json（可开 4 个窗口并行）
 *   node ... scripts/relevel-vcf.ts --apply      合并 .vcf-relevel 里的结果并改写题库
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Vcf } from '../apps/web/src/endgame/vcf.ts';

const DIR = 'apps/web/public/vcf';
const TMP = '.vcf-relevel';
const L = 'ABCDEFGHIJKLMNO';
const MAX_CHALLENGE_LEVEL = 5;

type Raw = { id: string; level: number; depth: number; ply?: number; side: 'black' | 'white'; kind: string; black: string[]; white: string[]; title: string; hint?: string; source: string };
type Pool = 'challenge' | 'practice';

const pt = (c: string) => ({ x: L.indexOf(c[0]!.toUpperCase()), y: 15 - Number(c.slice(1)) });
const levelOf = (d: number) => (d >= 7 ? 6 : d - 1); // 攻方 2 步 = 3 手 = 1 级 … 6 步 = 11 手 = 5 级，7 步以上 6 级

function load(): { pool: Pool; p: Raw }[] {
  const out: { pool: Pool; p: Raw }[] = [];
  for (const pool of ['challenge', 'practice'] as const) {
    for (let lv = 1; lv <= 6; lv++) {
      const list = JSON.parse(readFileSync(join(DIR, `${pool}-${lv}.json`), 'utf8')) as Raw[];
      for (const p of list) out.push({ pool, p });
    }
  }
  return out;
}

/** 攻方最少几步赢；解不出返回 null */
function minDepth(p: Raw): number | null {
  const stones = [...p.black.map((c) => ({ ...pt(c), stone: 'black' as const })), ...p.white.map((c) => ({ ...pt(c), stone: 'white' as const }))];
  const solve = (d: number, budget: number) => new Vcf('renju', stones).solve(p.side, d, budget) !== null;
  for (let d = 1; d <= Math.min(p.depth, 6); d++) if (solve(d, 200_000)) return d;
  if (p.depth >= 7 && solve(p.depth, 1_000_000)) return p.depth;
  return null;
}

const args = process.argv.slice(2);
const all = load();
const partArg = args[args.indexOf('--part') + 1];

if (!args.includes('--apply')) {
  const [k, n] = args.includes('--part') ? partArg!.split('/').map(Number) : [0, 1];
  const res: Record<string, number | null> = {};
  all.forEach(({ p }, i) => {
    if (i % n! !== k) return;
    res[p.id] = minDepth(p);
  });
  mkdirSync(TMP, { recursive: true });
  writeFileSync(join(TMP, `part-${k}.json`), JSON.stringify(res));
  console.log(`算完 ${Object.keys(res).length} 道`);
  if (args.includes('--part')) process.exit(0);
}

// 合并并改写题库
const depth: Record<string, number | null> = {};
for (const f of readdirSync(TMP)) Object.assign(depth, JSON.parse(readFileSync(join(TMP, f), 'utf8')));
const shards = new Map<string, Raw[]>();
for (const pool of ['challenge', 'practice'] as const) for (let lv = 1; lv <= 6; lv++) shards.set(`${pool}-${lv}`, []);
let removed = 0;
let moved = 0;
for (const { pool, p } of all) {
  if (!(p.id in depth)) throw new Error(`缺少 ${p.id} 的结果，先把所有 --part 算完`);
  const d = depth[p.id];
  if (d === null || d === undefined || d < 2) {
    removed++;
    continue;
  }
  const level = levelOf(d);
  if (d !== p.depth) {
    moved++;
    const fix = (s?: string) => s?.replace(/(\d+)\s*手/, `${d} 手`);
    p.title = fix(p.title)!;
    p.hint = fix(p.hint);
  }
  const target: Pool = pool === 'challenge' && level <= MAX_CHALLENGE_LEVEL ? 'challenge' : 'practice';
  shards.get(`${target}-${level}`)!.push({ ...p, level, depth: d, ply: d * 2 - 1 });
}
const kinds = (list: Raw[]) => ({
  black_five: list.filter((x) => x.kind === 'black_five').length,
  white_five: list.filter((x) => x.kind === 'white_five').length,
  white_forbidden: list.filter((x) => x.kind === 'white_forbidden').length,
});
const LABELS = ['', '3 手（d=2）', '5 手（d=3）', '7 手（d=4）', '9 手（d=5）', '11 手（d=6）', '13 手+（d≥7）'];
const levels: Record<string, unknown> = {};
let challengeCount = 0;
let practiceCount = 0;
for (let lv = 1; lv <= 6; lv++) {
  const c = shards.get(`challenge-${lv}`)!;
  const pr = shards.get(`practice-${lv}`)!;
  challengeCount += c.length;
  practiceCount += pr.length;
  levels[lv] = { level: lv, label: LABELS[lv], challenge: c.length, practice: pr.length, challengeKinds: kinds(c), practiceKinds: kinds(pr) };
}
for (const [name, list] of shards) writeFileSync(join(DIR, `${name}.json`), JSON.stringify(list));
const manifest = { version: 1, generatedAt: new Date().toISOString(), totalUnique: challengeCount + practiceCount, challengeCount, practiceCount, levels };
writeFileSync(join(DIR, 'manifest.json'), JSON.stringify(manifest));
console.log(`删掉 ${removed} 道，改级 ${moved} 道；挑战 ${challengeCount}、练习 ${practiceCount}`);
