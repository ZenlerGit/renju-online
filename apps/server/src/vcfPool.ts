import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BOARD_SIZE, VcfJudge, getRule, otherStone, parseCoord, toCoord, type Point, type Stone } from '@renju/core';
import type { Store } from './db.ts';

/**
 * 残局题库：基础题库（仓库里求解器跑出的结果文件）+ 后台上传的题，按「来源 × 题型 × 手数」分组，
 * 每组在后台定等级（0 = 不用）和挑战占比，其余进练习。
 *
 * - 上传的题存在服务器数据目录（默认数据库同目录的 vcf/），后台设置存数据库，部署不会覆盖。
 * - 分片（/vcf/manifest.json、/vcf/challenge-N.json、/vcf/practice-N.json）在内存里生成，由服务端直接返回。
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
}

export interface BucketSetting {
  /** 0 = 不用，1–12 级；12 级为 25 手以上合集 */
  level: number;
  /** 进挑战的百分比，0–100 */
  challengePct: number;
}

interface PoolConfig {
  seed: string;
  buckets: Record<string, BucketSetting>;
  /** 挑战和 PK 使用的最高等级，默认 6，后台可配 1–12 */
  challengeMaxLevel?: number;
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

const HINTS: Record<VcfKind, string> = {
  black_five: '黑先，连续冲四取胜',
  white_five: '白先，连续冲四取胜',
  white_forbidden: '白先，连续冲四逼黑落禁手',
};

/** 默认等级：连五 3–23 手 → 1–11 级；抓禁 1–21 手 → 1–11 级；25 手以上 → 12 级 */
export function defaultLevel(kind: VcfKind, ply: number): number {
  const lvl = kind === 'white_forbidden' ? (ply + 1) / 2 : (ply - 1) / 2;
  if (!Number.isInteger(lvl) || lvl < 1) return 0;
  return Math.min(MAX_LEVEL, lvl);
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

/** 同一局面去重用：8 种旋转/镜像里取最小的写法 */
export function positionKey(side: Stone, black: string[], white: string[]): string {
  const pts = (list: string[]) => list.map((c) => parseCoord(c)).filter((p): p is Point => !!p);
  const b = pts(black);
  const w = pts(white);
  const n = BOARD_SIZE - 1;
  const maps: ((p: Point) => [number, number])[] = [
    (p) => [p.x, p.y], (p) => [n - p.x, p.y], (p) => [p.x, n - p.y], (p) => [n - p.x, n - p.y],
    (p) => [p.y, p.x], (p) => [n - p.y, p.x], (p) => [p.y, n - p.x], (p) => [n - p.y, n - p.x],
  ];
  let best = '';
  for (const f of maps) {
    const enc = (list: Point[]) => list.map((p) => { const [x, y] = f(p); return y * BOARD_SIZE + x; }).sort((a, c) => a - c).join(',');
    const s = `${enc(b)}/${enc(w)}`;
    if (!best || s < best) best = s;
  }
  return `${side}:${best}`;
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
  private base: VcfPuzzle[] = [];
  private uploads: VcfPuzzle[] = [];
  private readonly keys = new Set<string>();
  private readonly ids = new Set<string>();
  private config: PoolConfig = { seed: 'v1', buckets: {} };
  private files = new Map<string, string>();
  /** 基础题库里判题走不通或重复、没收进来的题 */
  readonly baseDropped: { id: string; reason: string }[] = [];

  constructor(store: Store, dir: string, baseFile: string) {
    this.store = store;
    this.uploadsFile = join(dir, 'uploads.json');
    try {
      const raw = store.getMeta(META_KEY);
      if (raw) this.config = JSON.parse(raw) as PoolConfig;
    } catch {
      /* 设置坏了就用默认 */
    }
    if (existsSync(baseFile)) {
      const data = JSON.parse(readFileSync(baseFile, 'utf8')) as { problems?: unknown[] };
      for (const item of data.problems ?? []) {
        const r = readEntry({ ...(item as object), source: BASE_SOURCE }, BASE_SOURCE);
        if (r.status !== 'ok') {
          this.baseDropped.push({ id: r.id, reason: r.reason ?? '' });
        } else if (this.keys.has(r.key!) || this.ids.has(r.id)) {
          this.baseDropped.push({ id: r.id, reason: '重复局面' });
        } else {
          this.keys.add(r.key!);
          this.ids.add(r.id);
          this.base.push(r.puzzle!);
        }
      }
    } else {
      console.warn(`找不到基础题库 ${baseFile}`);
    }
    if (existsSync(this.uploadsFile)) {
      const list = JSON.parse(readFileSync(this.uploadsFile, 'utf8')) as VcfPuzzle[];
      for (const p of list) {
        this.uploads.push(p);
        this.keys.add(positionKey(p.side, p.black, p.white));
        this.ids.add(p.id);
      }
    }
    this.rebuild();
  }

  private get challengeMaxLevel(): number {
    const v = Number(this.config.challengeMaxLevel);
    if (!Number.isInteger(v) || v < 1) return DEFAULT_CHALLENGE_MAX_LEVEL;
    return Math.min(MAX_LEVEL, v);
  }

  private setting(key: string, p: VcfPuzzle): BucketSetting {
    const s = this.config.buckets[key];
    if (s) return s;
    const level = defaultLevel(p.kind, p.ply);
    return { level, challengePct: p.source === BASE_SOURCE && level <= this.challengeMaxLevel ? DEFAULT_CHALLENGE_PCT : 0 };
  }

  private groups(): Map<string, VcfPuzzle[]> {
    const g = new Map<string, VcfPuzzle[]>();
    for (const p of [...this.base, ...this.uploads]) {
      const k = bucketKey(p);
      const list = g.get(k);
      if (list) list.push(p);
      else g.set(k, [p]);
    }
    return g;
  }

  /** 按设置重新分池、生成分片 */
  private rebuild(): void {
    const maxCh = this.challengeMaxLevel;
    const pools = { challenge: new Map<number, VcfPuzzle[]>(), practice: new Map<number, VcfPuzzle[]>() };
    for (let l = 1; l <= MAX_LEVEL; l++) {
      pools.challenge.set(l, []);
      pools.practice.set(l, []);
    }
    const levelOf = new Map<string, number>();
    for (const [key, list] of this.groups()) {
      const s = this.setting(key, list[0]!);
      if (s.level < 1) continue;
      const sorted = list.slice().sort((a, b) => (rank(this.config.seed, a.id) < rank(this.config.seed, b.id) ? -1 : 1));
      const nc = s.level > maxCh ? 0 : Math.round((sorted.length * s.challengePct) / 100);
      pools.challenge.get(s.level)!.push(...sorted.slice(0, nc));
      pools.practice.get(s.level)!.push(...sorted.slice(nc));
      for (const p of list) levelOf.set(p.id, s.level);
    }
    const files = new Map<string, string>();
    const levels: Record<string, unknown> = {};
    let challengeCount = 0;
    let practiceCount = 0;
    const kindCount = (list: VcfPuzzle[]) => Object.fromEntries(VCF_KINDS.map((k) => [k, list.filter((p) => p.kind === k).length]));
    for (let l = 1; l <= MAX_LEVEL; l++) {
      const c = pools.challenge.get(l)!;
      const pr = pools.practice.get(l)!;
      challengeCount += c.length;
      practiceCount += pr.length;
      levels[String(l)] = {
        level: l,
        label: VCF_LEVEL_LABELS[l],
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
    files.set(
      'manifest.json',
      JSON.stringify({ version: 2, generatedAt: new Date().toISOString(), challengeMaxLevel: maxCh, totalUnique: challengeCount + practiceCount, challengeCount, practiceCount, levels }),
    );
    this.files = files;
  }

  /** /vcf/<name> 的内容，没有返回 null */
  file(name: string): string | null {
    return this.files.get(name) ?? null;
  }

  stats() {
    const maxCh = this.challengeMaxLevel;
    const buckets = [...this.groups()].map(([key, list]) => {
      const p = list[0]!;
      const s = this.setting(key, p);
      const nc = s.level < 1 || s.level > maxCh ? 0 : Math.round((list.length * s.challengePct) / 100);
      return {
        key,
        source: p.source,
        kind: p.kind,
        ply: p.ply,
        count: list.length,
        level: s.level,
        challengePct: s.challengePct,
        defaultLevel: defaultLevel(p.kind, p.ply),
        challenge: nc,
        practice: s.level < 1 ? 0 : list.length - nc,
      };
    });
    buckets.sort((a, b) =>
      a.source === b.source ? (a.kind === b.kind ? a.ply - b.ply : VCF_KINDS.indexOf(a.kind) - VCF_KINDS.indexOf(b.kind)) : a.source === BASE_SOURCE ? -1 : b.source === BASE_SOURCE ? 1 : a.source < b.source ? -1 : 1,
    );
    return {
      buckets,
      levelLabels: VCF_LEVEL_LABELS,
      challengeMaxLevel: maxCh,
      baseSource: BASE_SOURCE,
      uploadCount: this.uploads.length,
      manifest: JSON.parse(this.files.get('manifest.json')!) as unknown,
      baseDropped: this.baseDropped,
    };
  }

  /** 后台改等级 / 挑战占比 / 挑战最高等级；reshuffle 换一批随机分法 */
  apply(input: Record<string, { level?: unknown; challengePct?: unknown }>, reshuffle: boolean, challengeMaxLevel?: unknown) {
    const groups = this.groups();
    const next: Record<string, BucketSetting> = { ...this.config.buckets };
    for (const [key, v] of Object.entries(input)) {
      if (!groups.has(key)) throw new Error(`没有这组题：${key}`);
      const level = Number(v.level);
      const pct = Number(v.challengePct);
      if (!Number.isInteger(level) || level < 0 || level > MAX_LEVEL) throw new Error(`等级要是 0 到 ${MAX_LEVEL} 的整数`);
      if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw new Error('挑战占比要是 0 到 100 的整数');
      next[key] = { level, challengePct: pct };
    }
    let nextMaxCh = this.challengeMaxLevel;
    if (challengeMaxLevel !== undefined) {
      const parsed = Number(challengeMaxLevel);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LEVEL) {
        throw new Error(`挑战最高等级要是 1 到 ${MAX_LEVEL} 的整数`);
      }
      nextMaxCh = parsed;
    }
    this.config = { seed: reshuffle ? randomSeed() : this.config.seed, buckets: next, challengeMaxLevel: nextMaxCh };
    this.store.setMeta(META_KEY, JSON.stringify(this.config));
    this.rebuild();
  }

  /** 上传预览：逐条校验、和题库去重，不改题库 */
  check(items: unknown[], fileName: string) {
    return items.map((raw) => {
      const r = readEntry(raw, fileName);
      if (r.status === 'ok' && this.keys.has(r.key!)) return { id: r.id, status: 'dup' as const, reason: '题库里已有同一局面', key: r.key };
      if (r.status !== 'ok') return { id: r.id, status: r.status, reason: r.reason };
      const p = r.puzzle!;
      return { id: r.id, status: 'ok' as const, key: r.key, source: p.source, kind: p.kind, ply: p.ply, bucket: bucketKey(p), defaultLevel: defaultLevel(p.kind, p.ply) };
    });
  }

  /** 把选中的组加进题库（默认只进练习）；levels：组 → 等级；flush 为 false 时先攒在内存，最后一块再落盘重建 */
  async add(items: unknown[], fileName: string, levels: Record<string, unknown>, flush = true) {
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
      if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) {
        skipped++;
        continue;
      }
      if (this.ids.has(p.id)) p.id = `${p.id}-${createHash('sha1').update(r.key!).digest('hex').slice(0, 6)}`;
      if (this.ids.has(p.id)) {
        skipped++;
        continue;
      }
      if (!this.config.buckets[k]) this.config.buckets[k] = { level, challengePct: 0 };
      this.keys.add(r.key!);
      this.ids.add(p.id);
      fresh.push(p);
      added++;
    }
    if (fresh.length) {
      this.uploads.push(...fresh);
    }
    if (flush && (fresh.length || this.uploads.length)) {
      await mkdir(join(this.uploadsFile, '..'), { recursive: true });
      const tmp = `${this.uploadsFile}.tmp`;
      await writeFile(tmp, JSON.stringify(this.uploads));
      await rename(tmp, this.uploadsFile);
      this.store.setMeta(META_KEY, JSON.stringify(this.config));
      this.rebuild();
    }
    return { added, skipped };
  }

  /** 定向清理上传的题（不影响内置基础题库）：按分组键、来源，或全部上传题 */
  async removeUploads(filter: { source?: string; bucketKey?: string }): Promise<{ removed: number; remaining: number }> {
    const before = this.uploads.length;
    if (filter.bucketKey) {
      this.uploads = this.uploads.filter((p) => bucketKey(p) !== filter.bucketKey);
    } else if (filter.source) {
      this.uploads = this.uploads.filter((p) => p.source !== filter.source);
    } else {
      this.uploads = [];
    }
    const removed = before - this.uploads.length;
    if (removed > 0) {
      this.keys.clear();
      this.ids.clear();
      for (const p of [...this.base, ...this.uploads]) {
        this.keys.add(positionKey(p.side, p.black, p.white));
        this.ids.add(p.id);
      }
      const validGroups = this.groups();
      for (const k of Object.keys(this.config.buckets)) {
        if (!validGroups.has(k)) delete this.config.buckets[k];
      }
      await mkdir(join(this.uploadsFile, '..'), { recursive: true });
      const tmp = `${this.uploadsFile}.tmp`;
      await writeFile(tmp, JSON.stringify(this.uploads));
      await rename(tmp, this.uploadsFile);
      this.store.setMeta(META_KEY, JSON.stringify(this.config));
      this.rebuild();
    }
    return { removed, remaining: this.uploads.length };
  }
}

function randomSeed(): string {
  return createHash('sha1').update(String(Math.random()) + Date.now()).digest('hex').slice(0, 8);
}
