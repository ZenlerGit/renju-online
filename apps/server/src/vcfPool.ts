import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BOARD_SIZE, VcfJudge, getRule, otherStone, parseCoord, positionKey, toCoord, type Point, type Stone } from '@renju/core';
import type { Store } from './db.ts';
import { hardProblem } from './vcfExam.ts';

/**
 * 残局题库：基础题库（仓库里求解器跑出的结果文件）+ 后台上传的题，按「来源 × 题型 × 手数」分组，
 * 每组在后台定等级（0 = 不用）和挑战占比，其余进练习。
 *
 * - 放进困难模式的题单独成库（/vcf/hard.json），不进分组、等级、挑战和 PK；分片里只写谁先走，不写手数和题型。
 * - 上传的题存在服务器数据目录（默认数据库同目录的 vcf/），后台设置存数据库，部署不会覆盖。
 * - 分片（/vcf/manifest.json、/vcf/ids.json（每级练习和困难模式的题号）、/vcf/challenge-N.json、/vcf/practice-N.json）在内存里生成，由服务端直接返回。
 * - 每道题入库前用游戏自己的判题（VcfJudge）把答案走一遍，走不通的不收；同一局面（含旋转/镜像）只收一次。
 */

export type VcfKind = 'black_five' | 'white_five' | 'white_forbidden';
export const VCF_KINDS: VcfKind[] = ['black_five', 'white_five', 'white_forbidden'];

export interface VcfPuzzle {
  id: string;
  source: string;
  side: Stone;
  kind: VcfKind;
  ply: number;
  line: string[];
  black: string[];
  white: string[];
  /** 直接传进困难模式的，清空困难模式时删掉；没有这项的放回普通题库 */
  hardOnly?: true;
}

export interface BucketSetting {
  /** 0 = 不用，1–12 级；12 级为 25 手以上合集 */
  level: number;
  /** 进挑战的百分比，0–100 */
  challengePct: number;
}

export interface VcfLevelDef {
  level: number;
  label: string;
  /** 前台显示的等级成语/名称（可在后台自定义） */
  displayName?: string;
  /** 黑先VCF 手数数组（兜底最高级忽略） */
  blackFivePlies: number[];
  /** 白先VCF 手数数组（兜底最高级忽略） */
  whiteFivePlies: number[];
  /** 白先抓禁 手数数组（兜底最高级忽略） */
  whiteForbiddenPlies: number[];
  /** 是否为末尾兜底最高级（自动收录前面未包含的题） */
  isCatchAll?: boolean;
  /** 该等级初始免费看答案次数 */
  answerQuota: number;
  /** 该等级每答对 N 题增加 1 次看答案（0 = 不增加） */
  answerEarnEvery: number;
}

interface PoolConfig {
  seed: string;
  buckets: Record<string, BucketSetting>;
  /** 挑战和 PK 使用的最高等级，默认 6，后台可配 1–N */
  challengeMaxLevel?: number;
  /** 自定义等级定义（末尾永远是一个兜底最高级） */
  levelDefs?: VcfLevelDef[];
  /** 困难模式的题号 */
  hard?: string[];
}

export const BASE_SOURCE = '五子棋冒险';
const META_KEY = 'vcf_pool';
export const MAX_LEVEL = 12;
/** 挑战和 PK 默认只用 1–6 级 */
const DEFAULT_CHALLENGE_MAX_LEVEL = 6;
const DEFAULT_CHALLENGE_PCT = 75;

export const VCF_LEVEL_LABELS: Record<number, string> = {
  1: '连五 3 手 · 抓禁 1 手',
  2: '连五 5 手 · 抓禁 3 手',
  3: '连五 7 手 · 抓禁 5 手',
  4: '连五 9 手 · 抓禁 7 手',
  5: '连五 11 手 · 抓禁 9 手',
  6: '连五 13 手 · 抓禁 11 手',
  7: '连五 15 手 · 抓禁 13 手',
  8: '连五 17 手 · 抓禁 15 手',
  9: '连五 19 手 · 抓禁 17 手',
  10: '连五 21 手 · 抓禁 19 手',
  11: '连五 23 手 · 抓禁 21 手',
  12: '25手以上合集',
};

export const VCF_LEVEL_DISPLAY_NAMES: Record<number, string> = {
  1: '初出茅庐',
  2: '渐入佳境',
  3: '连珠成线',
  4: '一气呵成',
  5: '长驱直入',
  6: '势如破竹',
  7: '游刃有余',
  8: '运筹帷幄',
  9: '步步为营',
  10: '炉火纯青',
  11: '登峰造极',
  12: '出神入化',
};

export function defaultAnswerQuota(level: number): number {
  if (level <= 3) return 5;
  if (level <= 6) return 3;
  if (level <= 11) return 2;
  return 0;
}

export function defaultAnswerEarnEvery(level: number): number {
  return level >= 12 ? 0 : 3;
}

export function createDefaultLevelDefs(): VcfLevelDef[] {
  const out: VcfLevelDef[] = [];
  for (let l = 1; l <= 11; l++) {
    out.push({
      level: l,
      label: VCF_LEVEL_LABELS[l]!,
      displayName: VCF_LEVEL_DISPLAY_NAMES[l]!,
      blackFivePlies: [2 * l + 1],
      whiteFivePlies: [2 * l + 1],
      whiteForbiddenPlies: [2 * l - 1],
      answerQuota: defaultAnswerQuota(l),
      answerEarnEvery: defaultAnswerEarnEvery(l),
    });
  }
  out.push({
    level: 12,
    label: VCF_LEVEL_LABELS[12]!,
    displayName: VCF_LEVEL_DISPLAY_NAMES[12]!,
    blackFivePlies: [],
    whiteFivePlies: [],
    whiteForbiddenPlies: [],
    isCatchAll: true,
    answerQuota: 0,
    answerEarnEvery: 0,
  });
  return out;
}

function cleanPlyList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const nums = raw.map((x) => Math.round(Number(x))).filter((n) => Number.isInteger(n) && n >= 1 && n <= 99);
  return [...new Set(nums)].sort((a, b) => a - b);
}

export function normalizeLevelDefs(raw: unknown): VcfLevelDef[] {
  if (!Array.isArray(raw) || raw.length === 0) return createDefaultLevelDefs();
  const parsed: VcfLevelDef[] = [];
  for (let i = 0; i < Math.min(raw.length, 99); i++) {
    const item = (raw[i] && typeof raw[i] === 'object' ? raw[i] : {}) as Record<string, unknown>;
    const lvl = i + 1;
    const isLast = i === Math.min(raw.length, 99) - 1;
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 60) : isLast ? '兜底合集' : `${lvl} 级`;
    const fallbackName = isLast ? '出神入化' : (VCF_LEVEL_DISPLAY_NAMES[lvl] ?? `第${lvl}级`);
    const displayName = typeof item.displayName === 'string' && item.displayName.trim() ? item.displayName.trim().slice(0, 30) : fallbackName;
    const quotaRaw = Number(item.answerQuota);
    const earnRaw = Number(item.answerEarnEvery);
    const answerQuota = Number.isFinite(quotaRaw) ? Math.max(0, Math.min(99, Math.floor(quotaRaw))) : defaultAnswerQuota(lvl);
    const answerEarnEvery = Number.isFinite(earnRaw) ? Math.max(0, Math.min(99, Math.floor(earnRaw))) : defaultAnswerEarnEvery(lvl);
    parsed.push({
      level: lvl,
      label,
      displayName,
      blackFivePlies: isLast ? [] : cleanPlyList(item.blackFivePlies),
      whiteFivePlies: isLast ? [] : cleanPlyList(item.whiteFivePlies),
      whiteForbiddenPlies: isLast ? [] : cleanPlyList(item.whiteForbiddenPlies),
      isCatchAll: isLast ? true : undefined,
      answerQuota,
      answerEarnEvery,
    });
  }
  return parsed;
}

const HINTS: Record<VcfKind, string> = {
  black_five: '黑先，连续冲四取胜',
  white_five: '白先，连续冲四取胜',
  white_forbidden: '白先，连续冲四逼黑落禁手',
};

/** 默认等级：按当前等级定义（手数数组）匹配，未命中归入末尾兜底最高级 */
export function defaultLevel(kind: VcfKind, ply: number, defs?: VcfLevelDef[]): number {
  const list = defs && defs.length > 0 ? defs : createDefaultLevelDefs();
  for (const d of list) {
    if (d.isCatchAll) return d.level;
    const plies =
      kind === 'black_five'
        ? d.blackFivePlies
        : kind === 'white_five'
          ? d.whiteFivePlies
          : d.whiteForbiddenPlies;
    if (plies.includes(ply)) return d.level;
  }
  return list[list.length - 1]!.level;
}

export function bucketKey(p: Pick<VcfPuzzle, 'source' | 'kind' | 'ply'>): string {
  return `${p.source}|${p.kind}|${p.ply}`;
}

type Stones = (Point & { stone: Stone })[];

function toStones(black: string[], white: string[]): Stones | null {
  const out: Stones = [];
  const seen = new Set<number>();
  for (const [list, stone] of [[black, 'black'], [white, 'white']] as const) {
    for (const c of list) {
      const p = parseCoord(c);
      if (!p || seen.has(p.y * BOARD_SIZE + p.x)) return null;
      seen.add(p.y * BOARD_SIZE + p.x);
      out.push({ ...p, stone });
    }
  }
  return out;
}

/** 用游戏的判题把答案走一遍：每手进攻都要是冲四，防守按判题挡，最后一手进攻判胜。返回题型。 */
export function verifyLine(side: Stone, black: string[], white: string[], line: string[]): { kind: VcfKind } | { error: string } {
  const stones = toStones(black, white);
  if (!stones) return { error: '棋子坐标不对' };
  if (line.length === 0 || line.length % 2 === 0) return { error: '答案手数不对' };
  for (let i = 0; i < line.length; i += 2) {
    const pt = parseCoord(line[i]!);
    if (!pt) return { error: `第 ${i + 1} 手坐标不对` };
    const judge = new VcfJudge('renju', stones);
    if (!judge.isFourMove(pt, side)) {
      const banned = side === 'black' && getRule('renju').forbidden(judge.board, pt.x, pt.y, 'black');
      return { error: banned ? `第 ${i + 1} 手 ${line[i]} 游戏判为黑禁手` : `第 ${i + 1} 手 ${line[i]} 不是冲四` };
    }
    const r = judge.reply(pt, side);
    stones.push({ ...pt, stone: side });
    if (r.attackerWon) {
      if (i !== line.length - 1) return { error: `第 ${i + 1} 手已经赢了，后面还有答案` };
      return { kind: side === 'black' ? 'black_five' : r.reason === '抓禁胜' ? 'white_forbidden' : 'white_five' };
    }
    if (!r.block || r.defenderWon) return { error: `第 ${i + 1} 手后对方能反杀` };
    if (i + 1 >= line.length) {
      return { error: side === 'white' ? `第 ${i + 1} 手后黑挡 ${toCoord(r.block)} 游戏判为不是禁手` : `第 ${i + 1} 手后没赢` };
    }
    const q = parseCoord(line[i + 1]!);
    if (!q || q.x !== r.block.x || q.y !== r.block.y) return { error: `第 ${i + 2} 手不是唯一防点` };
    stones.push({ ...q, stone: otherStone(side) });
  }
  return { error: '答案没走完' };
}

export interface EntryResult {
  id: string;
  status: 'ok' | 'dup' | 'bad';
  reason?: string;
  puzzle?: VcfPuzzle;
  key?: string;
}

const strList = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null);

/** 读结果文件里的一条（五子棋冒险 / 其他题包求解器的输出格式），再用判题校验 */
export function readEntry(raw: unknown, fallbackSource: string): EntryResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const id = String(r.id ?? r.rawId ?? '').slice(0, 80);
  if (!id) return { id: '?', status: 'bad', reason: '没有题号' };
  if (r.solved === false) return { id, status: 'bad', reason: '没解出' };
  const side = r.side === 'white' ? 'white' : r.side === 'black' ? 'black' : null;
  const black = strList(r.black);
  const white = strList(r.white);
  const line = strList(r.line);
  if (!side || !black || !white) return { id, status: 'bad', reason: '缺棋子或先手方' };
  if (!line || line.length === 0) return { id, status: 'bad', reason: '没有答案' };
  const v = verifyLine(side, black, white, line);
  if ('error' in v) return { id, status: 'bad', reason: v.error };
  const source = (typeof r.source === 'string' && r.source.trim() ? r.source.trim() : fallbackSource).slice(0, 60);
  return {
    id,
    status: 'ok',
    puzzle: { id, source, side, kind: v.kind, ply: line.length, line, black, white },
    key: positionKey(side, black, white),
  };
}

function rank(seed: string, id: string): string {
  return createHash('sha1').update(`${seed}:${id}`).digest('hex');
}

export class VcfPool {
  private readonly store: Store;
  private readonly uploadsFile: string;
  private readonly baseFile: string;
  private base: VcfPuzzle[] = [];
  private uploads: VcfPuzzle[] = [];
  /** 局面 → 题库里的那道题 */
  private readonly keys = new Map<string, VcfPuzzle>();
  private readonly ids = new Set<string>();
  private hard = new Set<string>();
  /** 困难检测的结果：局面和答案 → 不够难的原因，null 是够难 */
  private readonly exams = new Map<string, string | null>();
  private config: PoolConfig = { seed: 'v1', buckets: {} };
  private files = new Map<string, string>();
  /** 基础题库里判题走不通或重复、没收进来的题 */
  readonly baseDropped: { id: string; reason: string }[] = [];

  constructor(store: Store, dir: string, baseFile: string) {
    this.store = store;
    this.uploadsFile = join(dir, 'uploads.json');
    this.baseFile = baseFile;
    try {
      const raw = store.getMeta(META_KEY);
      if (raw) this.config = JSON.parse(raw) as PoolConfig;
    } catch {
      /* 设置坏了就用默认 */
    }
    this.hard = new Set(this.config.hard);
    if (existsSync(this.uploadsFile)) this.uploads = JSON.parse(readFileSync(this.uploadsFile, 'utf8')) as VcfPuzzle[];
    if (existsSync(baseFile)) this.load(JSON.parse(readFileSync(baseFile, 'utf8')) as { problems?: unknown[] });
    else {
      console.warn(`找不到基础题库 ${baseFile}，到后台「残局题库」传`);
      this.load({ problems: [] });
    }
  }

  /** 读基础题库（数据目录里的文件，后台传），再接上上传的题 */
  private load(data: { problems?: unknown[] }): void {
    this.base = [];
    this.baseDropped.length = 0;
    this.keys.clear();
    this.ids.clear();
    for (const item of data.problems ?? []) {
      const r = readEntry({ ...(item as object), source: BASE_SOURCE }, BASE_SOURCE);
      if (r.status !== 'ok') {
        this.baseDropped.push({ id: r.id, reason: r.reason ?? '' });
      } else if (this.keys.has(r.key!) || this.ids.has(r.id)) {
        this.baseDropped.push({ id: r.id, reason: '重复局面' });
      } else {
        this.keys.set(r.key!, r.puzzle!);
        this.ids.add(r.id);
        this.base.push(r.puzzle!);
      }
    }
    for (const p of this.uploads) {
      this.keys.set(positionKey(p.side, p.black, p.white), p);
      this.ids.add(p.id);
    }
    this.rebuild();
  }

  /** 整份换掉基础题库（求解器出的 { problems: [...] }）；上传的题和后台设置不动 */
  async replaceBase(raw: unknown): Promise<{ error: string } | { count: number; dropped: number }> {
    const problems = (raw as { problems?: unknown } | null)?.problems;
    if (!Array.isArray(problems) || !problems.length) return { error: '文件里没有 problems 列表' };
    await mkdir(dirname(this.baseFile), { recursive: true });
    await writeFile(`${this.baseFile}.tmp`, JSON.stringify({ problems }));
    await rename(`${this.baseFile}.tmp`, this.baseFile);
    this.load({ problems });
    return { count: this.base.length, dropped: this.baseDropped.length };
  }

  private get levelDefs(): VcfLevelDef[] {
    return normalizeLevelDefs(this.config.levelDefs);
  }

  private get maxLevel(): number {
    return this.levelDefs.length;
  }

  private get challengeMaxLevel(): number {
    const v = Number(this.config.challengeMaxLevel);
    if (!Number.isInteger(v) || v < 1) return Math.min(DEFAULT_CHALLENGE_MAX_LEVEL, this.maxLevel);
    return Math.min(this.maxLevel, v);
  }

  private setting(key: string, p: VcfPuzzle, defs = this.levelDefs): BucketSetting {
    const s = this.config.buckets[key];
    if (s) {
      const clamped = s.level < 0 ? 0 : Math.min(defs.length, s.level);
      return { level: clamped, challengePct: s.challengePct };
    }
    const level = defaultLevel(p.kind, p.ply, defs);
    return { level, challengePct: p.source === BASE_SOURCE && level <= this.challengeMaxLevel ? DEFAULT_CHALLENGE_PCT : 0 };
  }

  private groups(): Map<string, VcfPuzzle[]> {
    const g = new Map<string, VcfPuzzle[]>();
    for (const p of [...this.base, ...this.uploads]) {
      if (this.hard.has(p.id)) continue;
      const k = bucketKey(p);
      const list = g.get(k);
      if (list) list.push(p);
      else g.set(k, [p]);
    }
    return g;
  }

  /** 按设置重新分池、生成分片 */
  private rebuild(): void {
    const defs = this.levelDefs;
    const maxCh = this.challengeMaxLevel;
    const pools = { challenge: new Map<number, VcfPuzzle[]>(), practice: new Map<number, VcfPuzzle[]>() };
    for (const d of defs) {
      pools.challenge.set(d.level, []);
      pools.practice.set(d.level, []);
    }
    for (const [key, list] of this.groups()) {
      const s = this.setting(key, list[0]!, defs);
      if (s.level < 1) continue;
      const targetCh = pools.challenge.get(s.level);
      const targetPr = pools.practice.get(s.level);
      if (!targetCh || !targetPr) continue;
      const sorted = list.slice().sort((a, b) => (rank(this.config.seed, a.id) < rank(this.config.seed, b.id) ? -1 : 1));
      const nc = s.level > maxCh ? 0 : Math.round((sorted.length * s.challengePct) / 100);
      targetCh.push(...sorted.slice(0, nc));
      targetPr.push(...sorted.slice(nc));
    }
    const files = new Map<string, string>();
    const levels: Record<string, unknown> = {};
    let challengeCount = 0;
    let practiceCount = 0;
    const kindCount = (list: VcfPuzzle[]) => Object.fromEntries(VCF_KINDS.map((k) => [k, list.filter((p) => p.kind === k).length]));
    for (const d of defs) {
      const l = d.level;
      const c = pools.challenge.get(l)!;
      const pr = pools.practice.get(l)!;
      challengeCount += c.length;
      practiceCount += pr.length;
      levels[String(l)] = {
        level: l,
        label: d.label,
        displayName: d.displayName ?? (d.isCatchAll ? '出神入化' : (VCF_LEVEL_DISPLAY_NAMES[l] ?? `第${l}级`)),
        isCatchAll: !!d.isCatchAll,
        answerQuota: d.answerQuota,
        answerEarnEvery: d.answerEarnEvery,
        challenge: c.length,
        practice: pr.length,
        challengeKinds: kindCount(c),
        practiceKinds: kindCount(pr),
      };
      const shard = (list: VcfPuzzle[]) =>
        JSON.stringify(
          list.map((p) => ({
            id: p.id,
            level: l,
            depth: (p.ply + 1) / 2,
            ply: p.ply,
            side: p.side,
            kind: p.kind,
            black: p.black,
            white: p.white,
            title: `${p.source} · ${p.id}`,
            hint: HINTS[p.kind],
            source: p.source,
            line: p.line,
          })),
        );
      files.set(`challenge-${l}.json`, shard(c));
      files.set(`practice-${l}.json`, shard(pr));
    }
    const hard = [...this.base, ...this.uploads].filter((p) => this.hard.has(p.id));
    files.set('hard.json', JSON.stringify(hard.map((p) => ({ id: p.id, side: p.side, black: p.black, white: p.white, line: p.line }))));
    files.set(
      'manifest.json',
      JSON.stringify({ version: 2, generatedAt: new Date().toISOString(), challengeMaxLevel: maxCh, maxLevel: defs.length, totalUnique: challengeCount + practiceCount, challengeCount, practiceCount, hardCount: hard.length, levels }),
    );
    files.set('ids.json', JSON.stringify({ levels: Object.fromEntries(defs.map((d) => [d.level, pools.practice.get(d.level)!.map((p) => p.id)])), hard: hard.map((p) => p.id) }));
    this.files = files;
  }

  /** /vcf/<name> 的内容，没有返回 null */
  /** 按题号找 */
  find(id: string): VcfPuzzle | null {
    return this.base.find((p) => p.id === id) ?? this.uploads.find((p) => p.id === id) ?? null;
  }

  file(name: string): string | null {
    return this.files.get(name) ?? null;
  }

  stats() {
    const defs = this.levelDefs;
    const maxCh = this.challengeMaxLevel;
    const levelLabels: Record<string, string> = {};
    for (const d of defs) levelLabels[String(d.level)] = d.label;
    const buckets = [...this.groups()].map(([key, list]) => {
      const p = list[0]!;
      const s = this.setting(key, p, defs);
      const nc = s.level < 1 || s.level > maxCh ? 0 : Math.round((list.length * s.challengePct) / 100);
      return {
        key,
        source: p.source,
        kind: p.kind,
        ply: p.ply,
        count: list.length,
        level: s.level,
        challengePct: s.challengePct,
        defaultLevel: defaultLevel(p.kind, p.ply, defs),
        challenge: nc,
        practice: s.level < 1 ? 0 : list.length - nc,
      };
    });
    buckets.sort((a, b) =>
      a.source === b.source ? (a.kind === b.kind ? a.ply - b.ply : VCF_KINDS.indexOf(a.kind) - VCF_KINDS.indexOf(b.kind)) : a.source === BASE_SOURCE ? -1 : b.source === BASE_SOURCE ? 1 : a.source < b.source ? -1 : 1,
    );
    return {
      buckets,
      levelDefs: defs,
      levelLabels,
      maxLevel: defs.length,
      challengeMaxLevel: maxCh,
      baseSource: BASE_SOURCE,
      uploadCount: this.uploads.filter((p) => !this.hard.has(p.id)).length,
      manifest: JSON.parse(this.files.get('manifest.json')!) as unknown,
      baseDropped: this.baseDropped,
    };
  }

  /** 后台改等级 / 挑战占比 / 挑战最高等级 / 自定义开放等级；reshuffle 换一批随机分法 */
  apply(
    input: Record<string, { level?: unknown; challengePct?: unknown }>,
    reshuffle: boolean,
    challengeMaxLevel?: unknown,
    levelDefsInput?: unknown,
    rematchLevels?: boolean,
  ) {
    const groups = this.groups();
    const nextDefs = levelDefsInput !== undefined ? normalizeLevelDefs(levelDefsInput) : this.levelDefs;
    const maxLvl = nextDefs.length;
    const next: Record<string, BucketSetting> = { ...this.config.buckets };
    for (const [key, v] of Object.entries(input)) {
      if (!groups.has(key)) throw new Error(`没有这组题：${key}`);
      const level = Number(v.level);
      const pct = Number(v.challengePct);
      if (!Number.isInteger(level) || level < 0 || level > maxLvl) throw new Error(`等级要是 0 到 ${maxLvl} 的整数`);
      if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new Error('挑战占比要是 0 到 100 的整数');
      next[key] = { level, challengePct: pct };
    }
    if (levelDefsInput !== undefined || rematchLevels) {
      for (const [key, list] of groups) {
        const p = list[0]!;
        const prev = next[key] ?? this.setting(key, p, nextDefs);
        // 若某组被显式设为 0（不用）且不是刚保存新等级体系触发重匹配时保留；要求保存新等级后重新匹配所有来源分组
        const nextLevel = rematchLevels || levelDefsInput !== undefined ? defaultLevel(p.kind, p.ply, nextDefs) : prev.level;
        next[key] = { level: nextLevel, challengePct: prev.challengePct };
      }
    }
    let nextMaxCh = Math.min(this.challengeMaxLevel, maxLvl);
    if (challengeMaxLevel !== undefined) {
      const parsed = Number(challengeMaxLevel);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > maxLvl) {
        throw new Error(`挑战最高等级要是 1 到 ${maxLvl} 的整数`);
      }
      nextMaxCh = parsed;
    }
    this.config = {
      ...this.config,
      seed: reshuffle ? randomSeed() : this.config.seed,
      buckets: next,
      challengeMaxLevel: nextMaxCh,
      levelDefs: nextDefs,
    };
    this.store.setMeta(META_KEY, JSON.stringify(this.config));
    this.rebuild();
  }

  /** 上传预览：逐条校验、和题库去重，不改题库 */
  check(items: unknown[], fileName: string) {
    const defs = this.levelDefs;
    return items.map((raw) => {
      const r = readEntry(raw, fileName);
      if (r.status === 'ok' && this.keys.has(r.key!)) return { id: r.id, status: 'dup' as const, reason: '题库里已有同一局面', key: r.key };
      if (r.status !== 'ok') return { id: r.id, status: r.status, reason: r.reason };
      const p = r.puzzle!;
      return { id: r.id, status: 'ok' as const, key: r.key, source: p.source, kind: p.kind, ply: p.ply, bucket: bucketKey(p), defaultLevel: defaultLevel(p.kind, p.ply, defs) };
    });
  }

  /** 够不够格放进困难模式；普通题库里已有的，按题库里那道的答案查 */
  private async readHard(raw: unknown, fileName: string): Promise<EntryResult & { old?: VcfPuzzle }> {
    const r = readEntry(raw, fileName);
    if (r.status !== 'ok') return r;
    const old = this.keys.get(r.key!);
    if (old && this.hard.has(old.id)) return { ...r, status: 'dup', reason: '困难模式里已有同一局面' };
    const p = old ?? r.puzzle!;
    const k = `${r.key}|${p.line.join('')}`;
    let reason = this.exams.get(k);
    if (reason === undefined) this.exams.set(k, (reason = await hardProblem(p)));
    return reason ? { ...r, status: 'bad', reason } : { ...r, old };
  }

  /** 困难模式上传预览：逐条检测难度，不改题库；move 是普通题库里已有、会移过来的 */
  async checkHard(items: unknown[], fileName: string) {
    const out = [];
    for (const raw of items) {
      const r = await this.readHard(raw, fileName);
      out.push(r.status === 'ok' ? { id: r.id, status: r.status, key: r.key, side: r.puzzle!.side, move: !!r.old } : { id: r.id, status: r.status, reason: r.reason });
    }
    return out;
  }

  /** 够难的加进困难模式，普通题库里已有的移过来 */
  async addHard(items: unknown[], fileName: string) {
    let added = 0;
    let moved = 0;
    for (const raw of items) {
      const r = await this.readHard(raw, fileName);
      if (r.status !== 'ok') continue;
      const old = this.keys.get(r.key!);
      const p = old ?? r.puzzle!;
      if (!old) {
        if (!this.claim(p, r.key!)) continue;
        this.uploads.push({ ...p, hardOnly: true });
        added++;
      } else moved++;
      this.hard.add(p.id);
    }
    if (added || moved) await this.save();
    return { added, moved, skipped: items.length - added - moved };
  }

  /** 清空困难模式：直接传进来的删掉，从普通题库移来的放回去 */
  async clearHard() {
    const before = this.uploads.length;
    this.uploads = this.uploads.filter((p) => !p.hardOnly);
    this.hard.clear();
    this.reindex();
    await this.save();
    return { removed: before - this.uploads.length, remaining: this.uploads.length };
  }

  /** 占一个题号，重号的带上局面摘要；占不到返回 false */
  private claim(p: VcfPuzzle, key: string): boolean {
    if (this.ids.has(p.id)) p.id = `${p.id}-${createHash('sha1').update(key).digest('hex').slice(0, 6)}`;
    if (this.ids.has(p.id)) return false;
    this.keys.set(key, p);
    this.ids.add(p.id);
    return true;
  }

  private reindex(): void {
    this.keys.clear();
    this.ids.clear();
    for (const p of [...this.base, ...this.uploads]) {
      this.keys.set(positionKey(p.side, p.black, p.white), p);
      this.ids.add(p.id);
    }
  }

  /** 上传的题和设置落盘，重新生成分片 */
  private async save(): Promise<void> {
    await mkdir(join(this.uploadsFile, '..'), { recursive: true });
    const tmp = `${this.uploadsFile}.tmp`;
    await writeFile(tmp, JSON.stringify(this.uploads));
    await rename(tmp, this.uploadsFile);
    this.config.hard = [...this.hard];
    this.store.setMeta(META_KEY, JSON.stringify(this.config));
    this.rebuild();
  }

  /** 把选中的组加进题库（默认只进练习）；levels：组 → 等级；flush 为 false 时先攒在内存，最后一块再落盘重建 */
  async add(items: unknown[], fileName: string, levels: Record<string, unknown>, flush = true) {
    const maxLvl = this.maxLevel;
    let added = 0;
    let skipped = 0;
    const fresh: VcfPuzzle[] = [];
    for (const raw of items) {
      const r = readEntry(raw, fileName);
      const p = r.puzzle;
      if (r.status !== 'ok' || !p || this.keys.has(r.key!)) {
        skipped++;
        continue;
      }
      const k = bucketKey(p);
      const level = Number(levels[k]);
      if (!Number.isInteger(level) || level < 1 || level > maxLvl) {
        skipped++;
        continue;
      }
      if (!this.claim(p, r.key!)) {
        skipped++;
        continue;
      }
      if (!this.config.buckets[k]) this.config.buckets[k] = { level, challengePct: 0 };
      fresh.push(p);
      added++;
    }
    if (fresh.length) {
      this.uploads.push(...fresh);
    }
    if (flush && (fresh.length || this.uploads.length)) {
      await this.save();
    }
    return { added, skipped };
  }

  /** 定向清理上传的题（不影响内置基础题库和困难模式）：按分组键、来源，或全部上传题 */
  async removeUploads(filter: { source?: string; bucketKey?: string }): Promise<{ removed: number; remaining: number }> {
    const before = this.uploads.length;
    this.uploads = this.uploads.filter(
      (p) => this.hard.has(p.id) || (filter.bucketKey ? bucketKey(p) !== filter.bucketKey : filter.source ? p.source !== filter.source : false),
    );
    const removed = before - this.uploads.length;
    if (removed > 0) {
      this.reindex();
      const validGroups = this.groups();
      for (const k of Object.keys(this.config.buckets)) {
        if (!validGroups.has(k)) delete this.config.buckets[k];
      }
      await this.save();
    }
    return { removed, remaining: this.uploads.length };
  }
}

function randomSeed(): string {
  return createHash('sha1').update(String(Math.random()) + Date.now()).digest('hex').slice(0, 8);
}
