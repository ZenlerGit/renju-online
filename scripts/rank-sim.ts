/**
 * 段位模拟：虚拟玩家按真实水平和每天局数下完一个赛季，再换一次季。配对、加星、水平分都用线上同一套代码。
 * node --experimental-strip-types scripts/rank-sim.ts [输出.json] [star 设置的 JSON，只写要改的]
 */
import { writeFileSync } from 'node:fs';
import { canMeet, carryStar, DEFAULT_MATCH_CONFIG, newRating, newStar, normalizeStar, segName, settleStar, TOP_SEG, type Rating, type StarState } from '../packages/core/src/index.ts';
import { rateGame } from '../apps/server/src/match/rate.ts';

const C = normalizeStar({ ...DEFAULT_MATCH_CONFIG.star, ...(JSON.parse(process.argv[3] ?? '{}') as object) });
const RC = DEFAULT_MATCH_CONFIG.rating;
const TOP = { start: C.top.start, spread: C.top.swing, minSpread: C.top.swing };
const MAX_GAP = DEFAULT_MATCH_CONFIG.near.max;

let seed = 20270103;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const chance = (d: number) => 1 / (1 + 10 ** (-d / 400));
/** 对平均水平的人胜率 p，比他高多少分 */
const skill = (p: number) => -400 * Math.log10(1 / p - 1);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export const RATES = [0.45, 0.5, 0.55, 0.6, 0.65, 0.7];
export const DAILY = [2, 5, 10];

/** 一直保持固定胜率（对手永远一样强）的人要多少局到天元；超过 cap 局算到不了 */
function fixed(p: number, cap = 5000, people = 400) {
  const reach: number[] = [];
  const after = Object.fromEntries(DAILY.map((d) => [d, [] as number[]]));
  for (let k = 0; k < people; k++) {
    let s = newStar(C);
    let at = Infinity;
    for (let g = 1; g <= cap && (at === Infinity || g <= 900); g++) {
      s = settleStar(s, { score: rnd() < p ? 1 : 0, rating: newRating(RC), topScore: s.score }, C).next;
      if (s.seg === TOP_SEG && at === Infinity) at = g;
      for (const d of DAILY) if (g === d * 90) after[d]!.push(s.seg);
    }
    reach.push(at);
  }
  const got = reach.filter(Number.isFinite);
  return { rate: p, median: median(reach), share: got.length / people, after: Object.fromEntries(DAILY.map((d) => [d, median(after[d]!)!])) };
}

interface P { skill: number; daily: number; probe: number | null; star: StarState; rating: Rating; games: number; top: number | null; last: number; lastRating: number; back: number | null }

/** 一池子人按显示的段位配对，下 days 天 */
function season(pool: P[], days: number) {
  let tied = 0;
  let played = 0;
  for (let day = 0; day < days; day++) {
    for (let round = 0; round < Math.max(...DAILY); round++) {
      const here = pool.filter((p) => p.daily > round).map((p) => ({ p, key: p.star.seg + (p.star.seg === TOP_SEG ? p.star.score / 1e5 : 0) + rnd() * 0.9 * (p.star.seg === TOP_SEG ? 1e-3 : 1) })).sort((a, b) => a.key - b.key).map((x) => x.p);
      for (let i = 0; i + 1 < here.length; i += 2) {
        const [a, b] = [here[i]!, here[i + 1]!];
        if (Math.abs(a.star.seg - b.star.seg) > MAX_GAP || !canMeet(a.star.seg, b.star.seg)) { i--; tied++; continue; }
        played++;
        const first = rnd() < chance(a.skill - b.skill) ? 1 : 0;
        const r = rateGame([[a.rating], [b.rating]], first, RC);
        const pts = (p: P): Rating => ({ ...newRating(TOP), score: p.star.seg === TOP_SEG ? p.star.score : C.top.start });
        const t = a.star.seg === TOP_SEG || b.star.seg === TOP_SEG ? rateGame([[pts(a)], [pts(b)]], first, TOP) : null;
        for (const [k, p] of [a, b].entries()) {
          p.star = settleStar(p.star, { score: (k === 0 ? first : 1 - first) as 0 | 1, rating: p.rating, topScore: t?.[k]![0]!.score ?? 0 }, C).next;
          p.rating = r[k]![0]!;
          p.games++;
          if (p.star.seg === TOP_SEG) p.top ??= p.games;
          if (p.star.seg >= p.last) p.back ??= p.games;
        }
      }
    }
  }
  return { played, tied };
}

const corr = (xs: number[], ys: number[]) => {
  const m = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const [mx, my] = [m(xs), m(ys)];
  const s = (f: (i: number) => number) => xs.reduce((a, _, i) => a + f(i), 0);
  return s((i) => (xs[i]! - mx) * (ys[i]! - my)) / Math.sqrt(s((i) => (xs[i]! - mx) ** 2) * s((i) => (ys[i]! - my) ** 2));
};

function world(size: number, spread: number) {
  const fresh = (sk: number, daily: number, probe: number | null): P => ({ skill: sk, daily, probe, star: newStar(C), rating: newRating(RC), games: 0, top: null, last: 99, lastRating: 0, back: null });
  const pool = Array.from({ length: size }, () => { const u = rnd(); return fresh(normal() * spread, u < 0.5 ? 2 : u < 0.85 ? 5 : 10, null); });
  const each = Math.max(4, Math.round(size / 100));
  for (const r of RATES) for (const d of DAILY) for (let i = 0; i < each; i++) pool.push(fresh(skill(r), d, r));
  const count = (seg: (p: P) => number) => { const n = Array<number>(27).fill(0); for (const p of pool) n[seg(p)]!++; return n; };
  const one = season(pool, C.days);
  const groups = RATES.flatMap((r) => DAILY.map((d) => {
    const g = pool.filter((p) => p.probe === r && p.daily === d);
    return { rate: r, daily: d, games: median(g.map((p) => p.games))!, seg: median(g.map((p) => p.star.seg))!, topShare: g.filter((p) => p.top).length / g.length, topGames: median(g.flatMap((p) => p.top ?? [])) ?? null };
  }));
  const people = pool.length;
  const end = count((p) => p.star.seg);
  const tops = pool.filter((p) => p.star.seg === TOP_SEG);
  const scores = tops.map((p) => Math.round(p.star.score)).sort((a, b) => a - b);
  const byRating = Array.from({ length: 27 }, (_, s) => { const g = pool.filter((p) => p.star.seg === s); return g.length ? Math.round(median(g.map((p) => p.rating.score))!) : null; });
  const order = { all: corr(pool.map((p) => p.skill), pool.map((p) => p.star.seg)), top: tops.length > 5 ? corr(tops.map((p) => p.skill), tops.map((p) => p.star.score)) : null };
  const reached = pool.filter((p) => p.top);
  const top = { people: reached.length, games: median(reached.map((p) => p.top!)) ?? null, rate: median(reached.map((p) => chance(p.skill))) ?? null };
  const topDays = median(pool.flatMap((p) => (p.top ? p.top / p.daily : []))) ?? null;
  for (const p of pool) Object.assign(p, { last: p.star.seg, star: carryStar(p.star.best, C), games: 0, top: null, back: null });
  const starts = count((p) => p.star.seg);
  season(pool, C.days);
  const back = Array.from({ length: 9 }, (_, t) => {
    const g = pool.filter((p) => Math.floor(p.last / 3) === t && (t < 8 || p.last !== TOP_SEG));
    return g.length ? { name: C.tiers[t]!.name, people: g.length, share: g.filter((p) => p.back).length / g.length, games: median(g.flatMap((p) => p.back ?? [])) ?? null } : null;
  }).filter(Boolean);
  const g = pool.filter((p) => p.last === TOP_SEG);
  back.push(g.length ? { name: segName(TOP_SEG, C), people: g.length, share: g.filter((p) => p.back).length / g.length, games: median(g.flatMap((p) => p.back ?? [])) ?? null } : null);
  return { size, spread, people, ...one, end, starts, end2: count((p) => p.star.seg), groups, scores: { n: scores.length, low: scores[0], mid: median(scores), high: scores.at(-1) }, byRating, order, topDays, top, back: back.filter(Boolean) };
}

const out = { names: Array.from({ length: 27 }, (_, i) => segName(i, C)), fixed: RATES.map((p) => fixed(p)), big: world(2000, 200), small: world(150, 200) };
if (process.argv[2] && process.argv[2] !== '-') writeFileSync(process.argv[2], JSON.stringify(out));
const big = (w: ReturnType<typeof world>) => {
  const tiers = (n: number[]) => Array.from({ length: 9 }, (_, i) => `${C.tiers[i]!.name}${((100 * (n[i * 3]! + n[i * 3 + 1]! + n[i * 3 + 2]!)) / w.people).toFixed(0)}%`).join(' ');
  console.log(`\n== ${w.people} 人，水平差 ${w.spread}，${w.played} 局，落单 ${w.tied}，相关 ${w.order.all.toFixed(2)} 天元内 ${w.order.top?.toFixed(2)}`);
  console.log('季末', tiers(w.end), `天元 ${((100 * w.end[26]!) / w.people).toFixed(1)}%`, JSON.stringify(w.scores), '到天元中位天数', w.topDays?.toFixed(0), JSON.stringify(w.top));
  console.log('换季起点', tiers(w.starts), '\n次季末', tiers(w.end2), `天元 ${((100 * w.end2[26]!) / w.people).toFixed(1)}%`);
  console.log('各段水平分中位', w.byRating.join(' '));
  for (const g of w.groups) console.log(g.rate, `每天${g.daily}`, out.names[g.seg], g.seg, `天元 ${(g.topShare * 100).toFixed(0)}%`, g.topGames);
  for (const b of w.back) console.log('回原位', b!.name, b!.people, `${(b!.share * 100).toFixed(0)}%`, b!.games);
};
for (const f of out.fixed) console.log('固定胜率', f.rate, '到天元中位', f.median, `${(f.share * 100).toFixed(0)}%`, JSON.stringify(f.after));
big(out.big);
big(out.small);
