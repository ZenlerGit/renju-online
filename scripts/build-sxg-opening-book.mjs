// 把「漱星阁开局指南」原始打点数据（gomoku-lab/sxg/sxg-raw-1.2.3.json，原样提取自半步 1.2.3 网页构建）
// 转成开局知识库 JSON：26 开局 → 249 个白 4 变例 → 2418 个五手打点（排名 + 结论）。
//
// 原始字段（不改值）：positions[i] = { id, page, opening, variant, moves[4]{color,r,c}, marks[]{n,label,layer,r,c,outcome,suspect?} }
//   r = 行 0-14 从上往下，c = 列 0-14；显示坐标 = 字母(65+c) + (15-r)，(7,7) = H8。
//   layer: base = 主谱打点，prime = 补充打点（label 带 '）。
//   label 前缀：a = 黑胜类，纯数字 = 中间（平衡/优劣），c = 黑败/白胜类，? = 原书存疑。
//
// 归一化（D4）：黑 1 放 (7,7)；在 8 种旋转/镜像里挑让白 2 落在 (6,7)（直指）或 (6,8)（斜指）的变换；
//   其中再取黑 3 相对坐标字典序最小的；黑 3 落在对称轴上时用白 4 字典序最小兜底，保证确定性。
//   归一后：开局由 (type + 黑3) 决定，变例由 (归一 白4) 决定。
//
// 用法: node scripts/build-sxg-opening-book.mjs [--in raw.json] [--out out.json] [--runtime runtime.json]
//   默认读内容目录的 sxg/sxg-raw-1.2.3.json，写完整知识库 sxg/sxg-opening-book.json，
//   再写一份网页和机器人用的开局库文件（格式见 packages/core/src/opening-book.ts），--runtime 写到别处就是后台「开局 → 打点和结论」能传的文件。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
// 内容不在仓库：默认读写仓库外的内容目录（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content）
const CONTENT = process.env.RENJU_CONTENT ?? path.resolve(ROOT, "../renju-content");
const IN_FILE = arg("--in", path.resolve(CONTENT, "sxg/sxg-raw-1.2.3.json"));
const OUT_FILE = arg("--out", path.resolve(CONTENT, "sxg/sxg-opening-book.json"));
const RUNTIME_FILE = arg("--runtime", path.resolve(CONTENT, "opening-book/sxg-v1.json"));

const SIZE = 15;
const CENTER = 7;

// ---------- 26 开局（RIF 编号 / 拼音 id / 直斜指）----------
const DIRECT = [
  ["寒星", "hanxing", "d1"], ["溪月", "xiyue", "d2"], ["疏星", "shuxing", "d3"],
  ["花月", "huayue", "d4"], ["残月", "canyue", "d5"], ["雨月", "yuyue", "d6"],
  ["金星", "jinxing", "d7"], ["松月", "songyue", "d8"], ["丘月", "qiuyue", "d9"],
  ["新月", "xinyue", "d10"], ["瑞星", "ruixing", "d11"], ["山月", "shanyue", "d12"],
  ["游星", "youxing", "d13"],
];
const INDIRECT = [
  ["长星", "changxing", "i1"], ["峡月", "xiayue", "i2"], ["恒星", "hengxing", "i3"],
  ["水月", "shuiyue", "i4"], ["流星", "liuxing", "i5"], ["云月", "yunyue", "i6"],
  ["浦月", "puyue", "i7"], ["岚月", "lanyue", "i8"], ["银月", "yinyue", "i9"],
  ["明星", "mingxing", "i10"], ["斜月", "xieyue", "i11"], ["名月", "mingyue", "i12"],
  ["彗星", "huixing", "i13"],
];
const OPENING_META = new Map();
for (const [name, id, code] of DIRECT) OPENING_META.set(name, { openingId: id, code, type: "直指" });
for (const [name, id, code] of INDIRECT) OPENING_META.set(name, { openingId: id, code, type: "斜指" });

// ---------- D4 八向变换（相对天元的 (dr, dc)）----------
const D4 = [
  (dr, dc) => [dr, dc],
  (dr, dc) => [dr, -dc],
  (dr, dc) => [-dr, dc],
  (dr, dc) => [-dr, -dc],
  (dr, dc) => [dc, dr],
  (dr, dc) => [-dc, dr],
  (dr, dc) => [dc, -dr],
  (dr, dc) => [-dc, -dr],
];

/** 归一化前的候选目标：直指白 2 落在 (6,7)，斜指白 2 落在 (6,8)。 */
const WHITE2 = { 直指: [CENTER - 1, CENTER], 斜指: [CENTER - 1, CENTER + 1] };

const coordOf = (r, c) => String.fromCharCode(65 + c) + String(SIZE - r);

/**
 * 把前 3 或 4 手归一化到标准朝向。
 * @param moves 前 3/4 手（{r,c}），黑 1/白 2/黑 3[/白 4]
 * @returns {{ type: '直指'|'斜指', t: number, blacks: number[][], white4: number[]|null, moves: number[][] }}
 */
export function normalizeMoves(moves) {
  const [b1, w2, b3] = moves;
  if (!b1 || !w2 || !b3) throw new Error("至少需要前三手");
  if (b1.r !== CENTER || b1.c !== CENTER) throw new Error("黑 1 不在天元，无法按标准朝向归一");
  const rel = (m) => [m.r - CENTER, m.c - CENTER];
  const w2r = rel(w2);
  const absSum = Math.abs(w2r[0]) + Math.abs(w2r[1]);
  const type =
    absSum === 1 ? "直指" : Math.abs(w2r[0]) === 1 && Math.abs(w2r[1]) === 1 ? "斜指" : null;
  if (!type) throw new Error(`白 2 不在相邻位置（${w2.r},${w2.c}）`);
  const target = [WHITE2[type][0] - CENTER, WHITE2[type][1] - CENTER];

  const cands = [];
  for (let t = 0; t < 8; t++) {
    const [wr, wc] = D4[t](...w2r);
    if (wr !== target[0] || wc !== target[1]) continue;
    const b3r = D4[t](...rel(b3));
    const w4r = moves[3] ? D4[t](...rel(moves[3])) : null;
    cands.push({ t, b3: [b3r[0] + CENTER, b3r[1] + CENTER], w4: w4r ? [w4r[0] + CENTER, w4r[1] + CENTER] : null });
  }
  if (!cands.length) throw new Error("找不到把白 2 归到标准朝向的对称变换");
  cands.sort((a, b) => {
    const k1 = a.b3[0] - b.b3[0] || a.b3[1] - b.b3[1];
    if (k1) return k1;
    if (a.w4 && b.w4) return a.w4[0] - b.w4[0] || a.w4[1] - b.w4[1];
    return a.t - b.t;
  });
  const pick = cands[0];
  const out = [];
  for (const m of moves) {
    const [dr, dc] = D4[pick.t](...rel(m));
    out.push([dr + CENTER, dc + CENTER]);
  }
  return { type, t: pick.t, b3: pick.b3, white4: pick.w4, moves: out };
}

/** 把任意坐标按指定 D4 变换转换（绝对坐标）。 */
export function transformPoint(r, c, t) {
  const [dr, dc] = D4[t](r - CENTER, c - CENTER);
  return { r: dr + CENTER, c: dc + CENTER };
}

// ---------- 结论 → verdict ----------
const WIN = new Set(["黑胜", "黑必胜", "黑近胜", "黑有望胜", "黑大优"]);
const BALANCE = new Set(["平衡", "黑小优", "偏黑", "偏白", "白小优"]);
const LOSE = new Set(["黑败", "白近胜", "白大优", "白有望胜"]);
const AMBIGUOUS = new Set(["有望胜", "近胜"]);

function directVerdict(raw) {
  if (raw == null || raw === "") return null;
  if (WIN.has(raw)) return "win";
  if (BALANCE.has(raw)) return "balance";
  if (LOSE.has(raw)) return "lose";
  return null; // 百分比 / 有望胜 / 近胜 另行处理
}

// ---------- 读取原始数据 ----------
const raw = JSON.parse(fs.readFileSync(IN_FILE, "utf8"));
const positions = raw.positions;
if (!Array.isArray(positions) || !positions.length) throw new Error("原始数据里没有 positions");

const fixName = (s) => (s === "鬆月" ? "松月" : s);
const inferNotes = [];

// ---------- 转换 ----------
const openingMap = new Map(); // name -> opening object
const variantKey = new Map(); // `${openingId}|${b3r},${b3c}|${w4r},${w4c}` -> variant
const verdictCounts = { win: 0, balance: 0, lose: 0, unknown: 0 };
let totalPoints = 0;
let uncertainCount = 0;
let winRateCount = 0;
const layerCounts = { base: 0, prime: 0 };

// 按 RIF 顺序建 26 个开局
for (const [name, id, code] of DIRECT) {
  openingMap.set(name, { openingId: id, name, code, type: "直指", _moves3: null, variants: [] });
}
for (const [name, id, code] of INDIRECT) {
  openingMap.set(name, { openingId: id, name, code, type: "斜指", _moves3: null, variants: [] });
}
openingMap.get("松月")._alias = "鬆月";

for (const p of positions) {
  const openName = fixName(p.opening);
  const opening = openingMap.get(openName);
  if (!opening) throw new Error(`未知开局名：${p.opening}（${p.id}）`);
  const meta = OPENING_META.get(openName);
  if (meta.type !== opening.type) throw new Error(`开局 ${openName} 直斜指不一致（${p.id}）`);

  const moves4 = p.moves.slice(0, 4);
  const norm = normalizeMoves(moves4);
  if (norm.type !== opening.type) throw new Error(`${p.id} 白2 方向与开局 ${openName} 不符`);

  // 局面的标准前三手（布局朝向）
  const stdMoves3 = moves4.slice(0, 3).map((m, i) => ({ color: m.color, r: norm.moves[i][0], c: norm.moves[i][1] }));
  const key3 = stdMoves3.map((m) => m.r + "," + m.c).join(";");
  if (!opening._moves3) opening._moves3 = stdMoves3;
  else if (opening._moves3.map((m) => m.r + "," + m.c).join(";") !== key3)
    throw new Error(`${p.id} ${openName} 标准朝向黑3不一致`);

  const w4 = norm.white4;

  // 先构造该变例的打点（先按 n 排序：n 升序，base 在 prime 前）
  const marks = p.marks
    .map((m, idx) => ({ ...m, _idx: idx }))
    .slice()
    .sort((a, b) => a.n - b.n || (a.layer === b.layer ? a._idx - b._idx : a.layer === "prime" ? 1 : -1));

  // 先用直接映射解析 verdict
  const resolved = marks.map((m) => ({ raw: m.outcome, verdict: directVerdict(m.outcome) }));

  // 处理「有望胜」「近胜」：优先按同层前后打点的胜负方向判断黑白；
  // 前后分不出时，再看 label 前缀（a=黑胜类、c=黑败类）与同序号另一层的结论兜底。
  const resolveAmbiguous = (i) => {
    const m = marks[i];
    // 1) 同层前后打点方向：同一变例里打点序号越大，对黑越不利（1 打最强 → 大数平衡/必败）
    const layerMarks = marks.filter((x) => x.layer === m.layer && directVerdict(x.outcome));
    const before = layerMarks.filter((x) => x.n < m.n).pop();
    const after = layerMarks.find((x) => x.n > m.n);
    if (before && after) {
      const vb = directVerdict(before.outcome);
      const va = directVerdict(after.outcome);
      if (vb === va && vb !== "balance") return { verdict: vb, reason: `前后打点同为 ${vb}` };
    }
    if (before) {
      const vb = directVerdict(before.outcome);
      if (vb === "balance") {
        // 前序打点是平衡 → 更后的序号偏白（lose）
        return { verdict: "lose", reason: `前序打点「${before.outcome}」为平衡，序号更后归白` };
      }
    }
    if (after) {
      const va = directVerdict(after.outcome);
      if (va === "balance") {
        // 后续打点是平衡 → 更前的序号偏黑（win）
        return { verdict: "win", reason: `后续打点「${after.outcome}」为平衡，序号更前归黑` };
      }
    }
    // 2) label 前缀：a = 黑胜类，c = 黑败（白胜）类
    const label = String(m.label ?? "");
    if (label.startsWith("a")) return { verdict: "win", reason: "label 前缀 a（黑胜类）" };
    if (label.startsWith("c")) return { verdict: "lose", reason: "label 前缀 c（黑败/白胜类）" };
    // 3) 同序号另一层（prime/base）的结论
    for (let j = 0; j < marks.length; j++) {
      if (j !== i && marks[j].n === m.n && marks[j].layer !== m.layer) {
        const v = directVerdict(marks[j].outcome);
        if (v) return { verdict: v, reason: `同序号 ${marks[j].layer} 层结论「${marks[j].outcome}」` };
      }
    }
    return { verdict: "unknown", reason: "无法判断归属" };
  };

  for (let i = 0; i < marks.length; i++) {
    if (resolved[i].verdict === null && AMBIGUOUS.has(marks[i].outcome)) {
      const { verdict, reason } = resolveAmbiguous(i);
      resolved[i].verdict = verdict;
      inferNotes.push({
        id: p.id,
        opening: openName,
        variant: p.variant,
        rank: marks[i].n,
        layer: marks[i].layer,
        label: marks[i].label,
        coord: coordOf(transformPoint(marks[i].r, marks[i].c, norm.t).r, transformPoint(marks[i].r, marks[i].c, norm.t).c),
        rawOutcome: marks[i].outcome,
        resolved: verdict,
        reason,
      });
    }
  }

  const points = marks.map((m, i) => {
    const isPercent = /^\d+(\.\d+)?%$/.test(String(m.outcome ?? ""));
    const winRate = isPercent ? Number(String(m.outcome).replace("%", "")) : null;
    let verdict = resolved[i].verdict;
    if (verdict === null) verdict = "unknown"; // 空值与百分比
    const uncertain = !!m.suspect || String(m.label ?? "").includes("?");
    verdictCounts[verdict]++;
    layerCounts[m.layer]++;
    totalPoints++;
    if (uncertain) uncertainCount++;
    if (winRate !== null) winRateCount++;
    const tp = transformPoint(m.r, m.c, norm.t); // 打点同样归一到标准朝向
    return {
      rank: m.n,
      coord: coordOf(tp.r, tp.c),
      r: tp.r,
      c: tp.c,
      layer: m.layer,
      label: m.label,
      verdict,
      winRate,
      rawOutcome: m.outcome == null ? null : m.outcome,
      uncertain,
    };
  });

  const summary = {
    total: points.length,
    winCount: points.filter((x) => x.verdict === "win").length,
    balanceCount: points.filter((x) => x.verdict === "balance").length,
    loseCount: points.filter((x) => x.verdict === "lose").length,
    unknownCount: points.filter((x) => x.verdict === "unknown").length,
  };

  const v = {
    move4: { r: w4[0], c: w4[1], coord: coordOf(w4[0], w4[1]) },
    name: p.variant,
    page: p.page,
    sourceId: p.id,
    summary,
    points,
  };

  const vkey = `${opening.openingId}|${norm.b3[0]},${norm.b3[1]}|${w4[0]},${w4[1]}`;
  if (variantKey.has(vkey)) {
    throw new Error(`归一化后出现重复变例：${openName} ${p.variant} 与 ${variantKey.get(vkey).name}（${p.id}）`);
  }
  variantKey.set(vkey, v);
  opening.variants.push(v);
}

// ---------- 组装输出 ----------
const openings = [];
for (const [name] of [...DIRECT, ...INDIRECT]) {
  const o = openingMap.get(name);
  const moves3 = o._moves3.map((m) => ({
    color: m.color,
    coord: coordOf(m.r, m.c),
    r: m.r,
    c: m.c,
  }));
  const entry = {
    openingId: o.openingId,
    name: o.name,
    code: o.code,
    type: o.type,
    moves3,
    variants: o.variants,
  };
  Object.defineProperty(entry, "_norm", { value: o._moves3.map((m) => `${m.r},${m.c}`).join(";"), enumerable: false });
  openings.push(entry);
}

// ---------- 查表函数（用生成的数据）----------
const book = { openings };
const lookupByMoves3 = new Map();
for (const o of book.openings) {
  lookupByMoves3.set(o._norm, o);
}

const keyOf = (moves) => moves.map((m) => `${m.r},${m.c}`).join(";");
const applyT = (moves, t) => moves.map((m) => transformPoint(m.r, m.c, t));

/**
 * 给定前三手（任意朝向）→ 开局。
 * 说明：部分四子/三子局面沿对称轴镜像后形状不变（如寒星前三子全在中线），
 * 会有多个变换都映到标准朝向，因此这里遍历 8 个变换逐个试，而不是只用一个归一化结果。
 */
export function lookupOpeningByMoves(moves3) {
  for (let t = 0; t < 8; t++) {
    const o = lookupByMoves3.get(keyOf(applyT(moves3, t)));
    if (o) return o;
  }
  return null;
}

/**
 * 给定前四手（任意朝向）→ { opening, variant }。
 */
export function lookupVariantByMoves(moves4) {
  const head = moves4.slice(0, 3);
  for (let t = 0; t < 8; t++) {
    const mv = applyT(moves4, t);
    const o = lookupByMoves3.get(keyOf(mv.slice(0, 3)));
    if (!o) continue;
    const v = o.variants.find((x) => `${x.move4.r},${x.move4.c}` === `${mv[3].r},${mv[3].c}`);
    if (v) return { opening: o, variant: v };
  }
  void head;
  return null;
}

/**
 * 给定前四手 + 第 5 手坐标（任意朝向）→ 该打点。
 * 对称局面下多个变换都能命中同一变例，但打点坐标不同，故要逐个变换试到坐标也命中为止。
 */
export function lookupPointByMoves(moves4, point) {
  for (let t = 0; t < 8; t++) {
    const mv = applyT(moves4, t);
    const o = lookupByMoves3.get(keyOf(mv.slice(0, 3)));
    if (!o) continue;
    const v = o.variants.find((x) => `${x.move4.r},${x.move4.c}` === `${mv[3].r},${mv[3].c}`);
    if (!v) continue;
    const tp = transformPoint(point.r, point.c, t);
    const pt = v.points.find((x) => x.r === tp.r && x.c === tp.c);
    if (pt) return { opening: o, variant: v, point: pt };
  }
  return null;
}

// ---------- 自测：249 个局面 × 8 种变换都能查回自己 ----------
let selfTestCases = 0;
let selfTestPointChecks = 0;
const failures = [];
for (const p of positions) {
  const origOpening = openingMap.get(fixName(p.opening));
  const origVariant = origOpening.variants.find((v) => v.sourceId === p.id);
  const moves4 = p.moves.slice(0, 4);
  // 原始朝向先查一次
  for (let t = 0; t < 8; t++) {
    const moved = moves4.map((m) => transformPoint(m.r, m.c, t));
    selfTestCases++;
    const found = lookupVariantByMoves(moved);
    if (!found || found.opening.name !== origOpening.name || found.variant.name !== origVariant.name) {
      failures.push({ id: p.id, variant: origVariant.name, t, why: "变例查不回" });
    }
    const found3 = lookupOpeningByMoves(moved.slice(0, 3));
    if (!found3 || found3.name !== origOpening.name) {
      failures.push({ id: p.id, variant: origVariant.name, t, why: "开局查不回" });
    }
    // 每个打点也验一遍
    for (const m of p.marks) {
      const mp = transformPoint(m.r, m.c, t);
      selfTestPointChecks++;
      const r = lookupPointByMoves(moved, mp);
      if (!r || r.point.rank !== m.n || r.point.rawOutcome !== (m.outcome == null ? null : m.outcome)) {
        failures.push({ id: p.id, variant: origVariant.name, t, mark: m.n, why: "打点查不回" });
      }
    }
  }
}
if (failures.length) {
  console.error("归一化自测失败:", JSON.stringify(failures.slice(0, 20), null, 1));
  process.exit(1);
}

// ---------- 统计校验 ----------
const stat = {
  openings: openings.length,
  variants: openings.reduce((s, o) => s + o.variants.length, 0),
  points: totalPoints,
  verdict: verdictCounts,
  layers: layerCounts,
  uncertain: uncertainCount,
  winRate: winRateCount,
  selfTest: { variantChecks: selfTestCases, pointChecks: selfTestPointChecks, failures: 0 },
};
const expect = { openings: 26, variants: 249, points: 2418 };
for (const [k, v] of Object.entries(expect)) {
  if (stat[k] !== v) {
    console.error(`统计对不上：${k} 期望 ${v} 实际 ${stat[k]}`);
    process.exit(1);
  }
}
if (stat.variants !== positions.length) {
  console.error("变例数与 positions 数量不一致");
  process.exit(1);
}
const sumV = verdictCounts.win + verdictCounts.balance + verdictCounts.lose + verdictCounts.unknown;
if (sumV !== totalPoints) {
  console.error("verdict 数量总和不等于打点总数");
  process.exit(1);
}

// ---------- 写出 ----------
const output = {
  meta: {
    title: "漱星阁开局指南 · 打点知识库",
    source: "漱星阁开局指南（2026.10.25）",
    extractedFrom: "半步五子棋 1.2.3 网页构建（banbu-gomoku gh-pages 912f677）model-BwemJfOA.js，由 gomoku-lab/sxg/sxg-raw-1.2.3.json 转换",
    boardSize: SIZE,
    coordinateScheme: "显示坐标 = 字母(65+c) + (15-r)，(7,7) = H8；r 行 0-14 从上往下，c 列 0-14 从左往右",
    normalizedOrientation:
      "黑1 (7,7)；直指白2 (6,7)，斜指白2 (6,8)；黑3 取 8 种旋转/镜像中字典序最小的落点（对称轴上时以白4 字典序最小兜底）",
    layerMeaning: { base: "主谱打点", prime: "补充打点（label 带 '）" },
    labelMeaning: "a 前缀=黑胜类，纯数字=中间（平衡/优劣），c 前缀=黑败/白胜类，? = 原书存疑",
    verdictRule: {
      win: "黑胜/黑必胜/黑近胜/黑有望胜/黑大优",
      balance: "平衡/黑小优/偏黑/偏白/白小优",
      lose: "黑败/白近胜/白大优/白有望胜",
      unknown: "空值、百分比、无法判断归属的「有望胜/近胜」",
    },
    winRateUnit: "percent（仅 outcome 本身为百分比时有值，其余 null；原文保留在 rawOutcome）",
    counts: stat,
    inferredAmbiguous: inferNotes,
  },
  openings,
};

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify(output));
console.log("写入:", OUT_FILE);

// ---------- 精简版（网页懒加载、服务端机器人用）----------
// 坐标都相对黑 1：x = 列差，y = 行差（和棋盘 Point 的 x/y 一致）。
// 打点 [x, y, 序号, 大类, 标记, 原词]：结论 0 黑胜 1 平衡 2 黑败 3 未定；标记 1 = 原书存疑，2 = 补充打点（带 '）。
const rel = (r, c) => [c - CENTER, r - CENTER];
const VERDICT_CODE = { win: 0, balance: 1, lose: 2, unknown: 3 };
// 打点最后一格是原词在 grades 里的第几个。「有望胜」「近胜」没写哪边，按上面判出来的归属补上；空的不写。
const wordOf = (p) => (AMBIGUOUS.has(p.rawOutcome) && p.verdict !== "unknown" ? (p.verdict === "win" ? "黑" : "白") + p.rawOutcome : (p.rawOutcome ?? "未定"));
const grades = [...new Set(openings.flatMap((o) => o.variants.flatMap((v) => v.points.map(wordOf))))];
const runtime = {
  v: 2,
  source: output.meta.source,
  grades,
  openings: openings.map((o) => ({
    code: o.code,
    name: o.name,
    stones: o.moves3.map((m) => rel(m.r, m.c)),
    vars: o.variants.map((v) => ({
      name: v.name,
      page: v.page,
      w4: rel(v.move4.r, v.move4.c),
      pts: v.points.map((p) => [...rel(p.r, p.c), p.rank, VERDICT_CODE[p.verdict], (p.uncertain ? 1 : 0) | (p.layer === "prime" ? 2 : 0), grades.indexOf(wordOf(p))]),
    })),
  })),
};
fs.mkdirSync(path.dirname(RUNTIME_FILE), { recursive: true });
fs.writeFileSync(RUNTIME_FILE, JSON.stringify(runtime));
console.log("写入:", RUNTIME_FILE, `${(fs.statSync(RUNTIME_FILE).size / 1024).toFixed(0)} KB`);
console.log("统计:", JSON.stringify(stat, null, 1));
console.log("模糊结论归属判断:", JSON.stringify(inferNotes, null, 1));
