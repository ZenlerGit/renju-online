import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BOARD_SIZE, parseCoord, parseQuiz, positionKey, toCoord, type SanshouQuiz, type Stone } from '@renju/core';
import type { Store } from './db.ts';

/**
 * 三手胜题库：基础题库（仓库 data/sanshou/ 里整理好的标准格式）+ 后台上传的题，按题集分组。
 *
 * - 上传时先「识别」：认得出标准格式、开宝 App 的题集（["J10,1", ...] 数组）、lfz084 网页题集（{ puzzles: [{ side, stones, mode }] }）。
 * - 同一局面（含旋转/镜像）只收一次；上传的题和已有局面相同、又带了答案或讲解，就把这些补到已有的题上。
 * - 后台每个题集可开关、排顺序，存数据库；玩家端读 /sanshou/all.json。
 */

/** 标准格式的一道题。没有的属性留空字符串 / null / 空数组。 */
export interface SanshouPuzzle {
  /** 局面的哈希，同一局面（含旋转/镜像）同一个 id */
  id: string;
  /** 题集名 */
  set: string;
  /** 在题集里第几题（从 1 起） */
  no: number;
  /** 出处：App、网站或书 */
  source: string;
  /** 原书 / 原题集 */
  book: string;
  /** 作者 */
  author: string;
  /** 题目要求：三手胜、五手胜、追诘胜（VCT）、胜…… */
  goal: string;
  /** 几手胜（进攻方落几手），不知道为 null */
  winIn: number | null;
  /** 难度文字：入门、初级、中级、高级、超级、段位…… */
  difficulty: string;
  /** 星级 1–5，没有为 null */
  stars: number | null;
  side: Stone;
  rule: 'renju';
  black: string[];
  white: string[];
  /** 题型标签（反三、反四、造禁……），后补 */
  tags: string[];
  /** 答案主变化，进攻方和防守方交替，后补 */
  answer: string[];
  /** 讲解，后补 */
  explain: string;
  /** 原文件里的其他标注 */
  note: string;
  /** 原题链接 */
  link: string;
  /** 同一局面在别的题集里也出现过：「题集 第 N 题」 */
  alsoIn: string[];
  /** 做棋题才有：先判断该杀、该守还是该做棋，再下一手 */
  quiz?: SanshouQuiz;
}

/** 一个题集共用的属性（上传时后台可改） */
export interface SetMeta {
  set: string;
  source: string;
  book: string;
  author: string;
  goal: string;
  winIn: number | null;
  difficulty: string;
  link: string;
}

export type UploadFormat = 'standard' | 'kaibao' | 'lfz084';

export const FORMAT_LABEL: Record<UploadFormat, string> = {
  standard: '标准格式',
  kaibao: '开宝五子棋题集（["J10,1", …] 数组）',
  lfz084: 'lfz084 网页题集（puzzles + stones）',
};

const META_KEY = 'sanshou_pool';
const GOALS = ['三手胜', '五手胜', '七手胜', '追诘胜', 'VCT', 'VCF'];
const DIFFICULTIES = ['入门', '初级', '中级', '高级', '超级', '段位', '级位'];
/** lfz084 题集 mode 的含义 */
const LFZ_MODE: Record<number, string> = { 64: 'VCT', 67: '三手胜' };

const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');
const strList = (v: unknown, max = 60): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean) : []);

export function winInOf(goal: string): number | null {
  const m = /([三五七九])手胜/.exec(goal);
  return m ? { 三: 3, 五: 5, 七: 7, 九: 9 }[m[1] as '三']! : null;
}

/** 从文件名猜题集的属性，猜不到的留空 */
export function guessMeta(fileName: string): SetMeta {
  const set = fileName.replace(/\.json$/i, '').replace(/_puzzle$/i, '').trim().slice(0, 60) || '上传';
  const goal = GOALS.find((g) => set.includes(g)) ?? (set.includes('追诘') ? '追诘胜' : '');
  return {
    set,
    source: '',
    book: '',
    author: '',
    goal,
    winIn: winInOf(goal),
    difficulty: DIFFICULTIES.find((d) => set.includes(d)) ?? '',
    link: '',
  };
}

function hasFive(cells: Map<number, Stone>): boolean {
  for (const [k, s] of cells) {
    const x = k % BOARD_SIZE;
    const y = Math.floor(k / BOARD_SIZE);
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
      let n = 1;
      while (n < 5) {
        const nx = x + dx * n;
        const ny = y + dy * n;
        if (nx < 0 || ny < 0 || nx >= BOARD_SIZE || ny >= BOARD_SIZE || cells.get(ny * BOARD_SIZE + nx) !== s) break;
        n++;
      }
      if (n >= 5) return true;
    }
  }
  return false;
}

/** 识别出的一道题（还没和题库比） */
export interface Recognized {
  no: number;
  puzzle?: SanshouPuzzle;
  key?: string;
  error?: string;
}

/** 校验棋子、定先手方，组装成标准格式 */
function build(no: number, meta: SetMeta, black: string[], white: string[], side: Stone | null, extra: Omit<Partial<SanshouPuzzle>, 'quiz'> & { quiz?: unknown }): Recognized {
  if (black.length + white.length === 0) return { no, error: '空题' };
  const cells = new Map<number, Stone>();
  const norm = (list: string[], stone: Stone): string[] | null => {
    const out: string[] = [];
    for (const c of list) {
      const p = parseCoord(c);
      if (!p) return null;
      const k = p.y * BOARD_SIZE + p.x;
      if (cells.has(k)) return null;
      cells.set(k, stone);
      out.push(toCoord(p));
    }
    return out;
  };
  const b = norm(black, 'black');
  const w = b && norm(white, 'white');
  if (!b || !w) return { no, error: '坐标不对或有重复的点' };
  if (hasFive(cells)) return { no, error: '盘面上已经有五连' };
  const parity: Stone = b.length === w.length ? 'black' : 'white';
  const notes = [extra.note ?? ''];
  if (b.length !== w.length && b.length !== w.length + 1) notes.push(`黑 ${b.length} 子白 ${w.length} 子，子数不是正常对局`);
  else if (side && side !== parity) notes.push('标的先手方和子数对不上');
  const s = side ?? parity;
  const quiz = extra.quiz === undefined ? undefined : parseQuiz(extra.quiz, extra.answer?.[0], [...b, ...w]);
  if (typeof quiz === 'string') return { no, error: quiz };
  // 做棋题和同一局面的三手胜题是两道题，各有各的答案
  const key = `${quiz ? 'quiz:' : ''}${positionKey(s, b, w)}`;
  const puzzle: SanshouPuzzle = {
    id: `ss-${createHash('sha1').update(key).digest('hex').slice(0, 10)}`,
    set: meta.set,
    no,
    source: meta.source,
    book: meta.book,
    author: meta.author,
    goal: extra.goal || meta.goal,
    winIn: extra.winIn ?? (extra.goal ? winInOf(extra.goal) : meta.winIn),
    difficulty: extra.difficulty || meta.difficulty,
    stars: extra.stars ?? null,
    side: s,
    rule: 'renju',
    black: b,
    white: w,
    tags: extra.tags ?? [],
    answer: extra.answer ?? [],
    explain: extra.explain ?? '',
    note: notes.filter(Boolean).join('；'),
    link: extra.link || meta.link,
    alsoIn: extra.alsoIn ?? [],
    ...(quiz ? { quiz } : {}),
  };
  return { no, puzzle, key };
}

/**
 * 识别一个上传的文件。meta 为空时从文件名和文件内容猜。
 * 返回格式、猜出的题集属性和逐题结果。
 */
export function recognize(data: unknown, fileName: string, metaIn?: Partial<SetMeta>): { format: UploadFormat; meta: SetMeta; items: Recognized[] } | { error: string } {
  const guessed = guessMeta(fileName);
  const obj = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  const list: unknown[] | null = Array.isArray(data) ? data : obj && Array.isArray(obj.puzzles) ? obj.puzzles : null;
  if (!list) return { error: '认不出：文件里要有题目列表（数组，或 puzzles 字段）' };
  const first = list.find((x) => x != null && !(Array.isArray(x) && x.length === 0));
  const isStd = (x: unknown) => !!x && typeof x === 'object' && Array.isArray((x as Record<string, unknown>).black);
  const format: UploadFormat | null = Array.isArray(first)
    ? 'kaibao'
    : isStd(first)
      ? 'standard'
      : first && typeof first === 'object' && typeof (first as Record<string, unknown>).stones === 'string'
        ? 'lfz084'
        : null;
  if (!format) return { error: '认不出题目格式：支持标准格式、开宝题集、lfz084 题集' };
  if (format === 'lfz084' && obj) {
    const title = str((obj.defaultSettings as Record<string, unknown> | undefined)?.title, 60);
    if (title) guessed.set = title;
    if (str(obj.link)) guessed.link = str(obj.link);
    const g = guessMeta(guessed.set);
    guessed.goal ||= g.goal;
    guessed.difficulty ||= g.difficulty;
  }
  if (format === 'standard' && obj) {
    for (const k of ['set', 'source', 'book', 'author', 'goal', 'difficulty', 'link'] as const) if (str(obj[k])) guessed[k] = str(obj[k], 60);
  }
  const meta: SetMeta = { ...guessed, ...Object.fromEntries(Object.entries(metaIn ?? {}).filter(([, v]) => v !== undefined)) };
  if (metaIn?.goal !== undefined) meta.winIn = winInOf(meta.goal);
  const items: Recognized[] = [];
  let no = 0;
  for (const raw of list.slice(0, 5000)) {
    no++;
    if (format === 'kaibao') {
      const arr = Array.isArray(raw) ? raw.map((x) => str(x, 20)) : [];
      const black: string[] = [];
      const white: string[] = [];
      let bad = false;
      let stars: number | null = null;
      for (const t of arr) {
        const m = /^([A-Oa-o]\d{1,2}),([12])$/.exec(t);
        if (m) (m[2] === '1' ? black : white).push(m[1]!);
        else if (/^★+$/.test(t)) stars = t.length;
        else bad = true;
      }
      items.push(bad ? { no, error: '有认不出的内容' } : build(no, meta, black, white, null, { stars }));
    } else if (format === 'lfz084') {
      const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const coords = str(r.stones, 1000).match(/[A-Oa-o]\d{1,2}/g) ?? [];
      const side: Stone | null = r.side === 1 ? 'black' : r.side === 2 ? 'white' : null;
      const modeNote = Object.entries(r).filter(([k]) => k.startsWith('//')).map(([, v]) => str(v, 40)).join(' ');
      const goal = LFZ_MODE[Number(r.mode)] ?? (GOALS.find((g) => modeNote.includes(g)) || '');
      items.push(
        build(no, meta, coords.filter((_, i) => i % 2 === 0), coords.filter((_, i) => i % 2 === 1), side, {
          goal,
          note: modeNote ? `原标注：${modeNote}` : '',
        }),
      );
    } else {
      const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const side: Stone | null = r.side === 'black' || r.side === 'white' ? r.side : null;
      const stars = Number(r.stars);
      const winIn = Number(r.winIn);
      const own: SetMeta = {
        ...meta,
        set: metaIn?.set ?? (str(r.set, 60) || meta.set),
        source: metaIn?.source ?? (str(r.source, 60) || meta.source),
        book: metaIn?.book ?? (str(r.book, 60) || meta.book),
        author: metaIn?.author ?? (str(r.author, 60) || meta.author),
      };
      const rec = build(Number.isInteger(Number(r.no)) && Number(r.no) > 0 ? Number(r.no) : no, own, strList(r.black, 4), strList(r.white, 4), side, {
        goal: metaIn?.goal ?? str(r.goal, 20),
        winIn: Number.isInteger(winIn) && winIn > 0 ? winIn : undefined,
        difficulty: metaIn?.difficulty ?? str(r.difficulty, 20),
        stars: Number.isInteger(stars) && stars >= 1 && stars <= 5 ? stars : null,
        tags: strList(r.tags, 20).slice(0, 20),
        answer: strList(r.answer, 4).filter((c) => parseCoord(c)).slice(0, 100),
        explain: str(r.explain, 5000),
        note: str(r.note, 500),
        link: str(r.link, 300),
        alsoIn: strList(r.alsoIn, 80).slice(0, 10),
        quiz: r.quiz,
      });
      items.push(rec);
    }
  }
  return { format, meta, items };
}

export interface SetSetting {
  /** 玩家端显示 */
  on: boolean;
  /** 玩家端按这个分类分组显示；没填自动分 */
  group?: string;
}

/** 没在后台填分类时：难度是超难的归「超难题」，整套都是三手胜 / 五手胜 / 做棋的按它分，其余「综合」 */
export function defaultGroup(goals: string[], difficulties: string[]): string {
  if (difficulties.includes('超难')) return '超难题';
  return goals.length === 1 && ['三手胜', '五手胜', '做棋'].includes(goals[0]!) ? goals[0]! : '综合';
}

interface PoolConfig {
  sets: Record<string, SetSetting>;
  /** 题集在玩家端的先后 */
  order: string[];
  /** 每人每天能看几道题的答案，0 是不能看 */
  answersPerDay: number;
  /** 防守方（AI）现场算的节点数和最长秒数 */
  defendNodes: number;
  defendSeconds: number;
}

const DEFAULT_CONFIG: PoolConfig = { sets: {}, order: [], answersPerDay: 10, defendNodes: 1_700_000, defendSeconds: 8 };

/** 上传的题带的、可以补到已有题上的内容 */
const hasExtra = (p: SanshouPuzzle) => p.answer.length > 0 || p.explain !== '' || p.tags.length > 0;

/** 题集在网址里的代号 */
export function setKey(set: string): string {
  return createHash('sha1').update(set).digest('hex').slice(0, 8);
}

export class SanshouPool {
  private readonly store: Store;
  private readonly uploadsFile: string;
  private readonly baseFile: string;
  private base: SanshouPuzzle[] = [];
  /** 上传的题；id 和基础题库相同的是给那道题补的答案 / 讲解 */
  private uploads: SanshouPuzzle[] = [];
  private all: SanshouPuzzle[] = [];
  private config: PoolConfig = DEFAULT_CONFIG;
  /** 玩家端的文件：index.json（题集列表）、ids.json（每个题集的题号）和 set-<key>.json（一个题集的题） */
  private files = new Map<string, string>();
  readonly baseDropped: { set: string; no: number; reason: string }[] = [];

  constructor(store: Store, dir: string, baseFile: string) {
    this.store = store;
    this.uploadsFile = join(dir, 'uploads.json');
    this.baseFile = baseFile;
    try {
      const raw = store.getMeta(META_KEY);
      if (raw) this.config = { ...DEFAULT_CONFIG, ...(JSON.parse(raw) as Partial<PoolConfig>) };
    } catch {
      /* 设置坏了就用默认 */
    }
    if (existsSync(this.uploadsFile)) this.uploads = JSON.parse(readFileSync(this.uploadsFile, 'utf8')) as SanshouPuzzle[];
    if (existsSync(baseFile)) {
      const r = recognize(JSON.parse(readFileSync(baseFile, 'utf8')), 'base');
      if ('error' in r) throw new Error(`三手胜基础题库读不了：${r.error}`);
      this.load(r.items);
    } else {
      console.warn(`找不到三手胜基础题库 ${baseFile}，到后台「VCT 残局」传`);
      this.load([]);
    }
  }

  /** 读基础题库（数据目录里的文件，后台传），再接上上传的题 */
  private load(items: Recognized[]): void {
    this.base = [];
    this.baseDropped.length = 0;
    const seen = new Set<string>();
    for (const it of items) {
      if (!it.puzzle) this.baseDropped.push({ set: '', no: it.no, reason: it.error ?? '' });
      else if (seen.has(it.puzzle.id)) this.baseDropped.push({ set: it.puzzle.set, no: it.no, reason: '重复局面' });
      else {
        seen.add(it.puzzle.id);
        this.base.push(it.puzzle);
      }
    }
    this.rebuild();
  }

  /** 整份换掉基础题库（标准格式，和仓库外 sanshou/puzzles.json 一样）；上传的题和后台设置不动 */
  async replaceBase(raw: unknown): Promise<{ error: string } | { count: number; dropped: number }> {
    const r = recognize(raw, 'base');
    if ('error' in r) return { error: r.error };
    if (r.format !== 'standard') return { error: '基础题库要用标准格式' };
    await mkdir(dirname(this.baseFile), { recursive: true });
    await writeFile(`${this.baseFile}.tmp`, JSON.stringify(raw));
    await rename(`${this.baseFile}.tmp`, this.baseFile);
    this.load(r.items);
    return { count: this.base.length, dropped: this.baseDropped.length };
  }

  private rebuild(): void {
    const patch = new Map(this.uploads.map((p) => [p.id, p]));
    const baseIds = new Set(this.base.map((p) => p.id));
    this.all = [
      ...this.base.map((p) => {
        const u = patch.get(p.id);
        return u ? { ...p, tags: u.tags, answer: u.answer, explain: u.explain, ...(u.quiz ? { quiz: u.quiz } : {}) } : p;
      }),
      ...this.uploads.filter((p) => !baseIds.has(p.id)),
    ];
    const files = new Map<string, string>();
    const sets = this.setNames().filter((s) => this.setting(s).on);
    files.set('index.json', JSON.stringify({ answersPerDay: this.config.answersPerDay, defendNodes: this.config.defendNodes, defendSeconds: this.config.defendSeconds, sets: sets.map((s) => ({ name: s, key: setKey(s), ...this.setSummary(s) })) }));
    for (const s of sets) files.set(`set-${setKey(s)}.json`, JSON.stringify({ puzzles: this.all.filter((p) => p.set === s) }));
    files.set('ids.json', JSON.stringify(Object.fromEntries(sets.map((s) => [setKey(s), this.all.filter((p) => p.set === s).map((p) => p.id)]))));
    this.files = files;
  }

  private setting(set: string): SetSetting {
    return this.config.sets[set] ?? { on: true };
  }

  /** 题集按后台排的顺序，没排过的按题库里出现的先后放后面 */
  private setNames(): string[] {
    const present: string[] = [];
    for (const p of this.all) if (!present.includes(p.set)) present.push(p.set);
    return [...this.config.order.filter((s) => present.includes(s)), ...present.filter((s) => !this.config.order.includes(s))];
  }

  private setSummary(set: string) {
    const list = this.all.filter((p) => p.set === set);
    const pick = (f: (p: SanshouPuzzle) => string) => [...new Set(list.map(f).filter(Boolean))];
    return {
      count: list.length,
      black: list.filter((p) => p.side === 'black').length,
      white: list.filter((p) => p.side === 'white').length,
      goals: pick((p) => p.goal),
      group: this.setting(set).group || defaultGroup(pick((p) => p.goal), pick((p) => p.difficulty)),
      difficulties: pick((p) => p.difficulty),
      sources: pick((p) => p.source),
      books: pick((p) => p.book),
      authors: pick((p) => p.author),
      withAnswer: list.filter((p) => p.answer.length > 0).length,
      withExplain: list.filter((p) => p.explain !== '').length,
      uploaded: this.uploads.some((p) => p.set === set && !this.base.some((b) => b.id === p.id)),
    };
  }

  /** /sanshou/<name> 的内容（只含开着的题集），没有返回 null */
  /** 按题号找 */
  find(id: string): SanshouPuzzle | null {
    return this.all.find((p) => p.id === id) ?? null;
  }

  file(name: string): string | null {
    return this.files.get(name) ?? null;
  }

  stats() {
    return {
      sets: this.setNames().map((s) => ({ name: s, on: this.setting(s).on, ...this.setSummary(s) })),
      total: this.all.length,
      answersPerDay: this.config.answersPerDay,
      defendNodes: this.config.defendNodes,
      defendSeconds: this.config.defendSeconds,
      baseDropped: this.baseDropped,
      formats: FORMAT_LABEL,
    };
  }

  /** 题集里的每道题（后台看属性用） */
  setPuzzles(set: string): SanshouPuzzle[] {
    return this.all.filter((p) => p.set === set);
  }

  apply(input: { sets?: Record<string, { on?: unknown; group?: unknown }>; order?: unknown; answersPerDay?: unknown; defendNodes?: unknown; defendSeconds?: unknown }): void {
    const names = this.setNames();
    const sets = { ...this.config.sets };
    for (const [k, v] of Object.entries(input.sets ?? {})) {
      if (!names.includes(k)) throw new Error(`没有这个题集：${k}`);
      const group = typeof v.group === 'string' ? v.group.trim().slice(0, 20) : (sets[k]?.group ?? '');
      sets[k] = { on: v.on !== false, ...(group ? { group } : {}) };
    }
    const order = Array.isArray(input.order) ? input.order.filter((s): s is string => typeof s === 'string' && names.includes(s)) : this.config.order;
    const n = input.answersPerDay ?? this.config.answersPerDay;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 999) throw new Error('看答案次数要填 0 到 999 的整数');
    const nodes = input.defendNodes ?? this.config.defendNodes;
    if (typeof nodes !== 'number' || !Number.isInteger(nodes) || nodes < 1000 || nodes > 100_000_000) throw new Error('防守计算量要填 1000 到 1 亿的整数（节点数）');
    const secs = input.defendSeconds ?? this.config.defendSeconds;
    if (typeof secs !== 'number' || !Number.isInteger(secs) || secs < 1 || secs > 300) throw new Error('防守最长秒数要填 1 到 300 的整数');
    this.config = { sets, order, answersPerDay: n, defendNodes: nodes, defendSeconds: secs };
    this.store.setMeta(META_KEY, JSON.stringify(this.config));
    this.rebuild();
  }

  /** 上传预览：识别、和题库比，不改题库 */
  check(data: unknown, fileName: string, meta?: Partial<SetMeta>) {
    const r = recognize(data, fileName, meta);
    if ('error' in r) return r;
    const byId = new Map(this.all.map((p) => [p.id, p]));
    const inFile = new Set<string>();
    const items = r.items.map((it) => {
      const p = it.puzzle;
      if (!p) return { no: it.no, status: 'bad' as const, reason: it.error };
      const old = byId.get(p.id);
      const dupInFile = inFile.has(p.id);
      inFile.add(p.id);
      if (dupInFile) return { no: it.no, status: 'dup' as const, reason: '文件里重复', puzzle: p };
      if (old) {
        const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
        if (hasExtra(p) && !(same(old.black, p.black) && same(old.white, p.white))) {
          return { no: it.no, status: 'dup' as const, reason: `和「${old.set}」第 ${old.no} 题是旋转 / 镜像的同一局面，答案要按原题的方向写才补得上`, puzzle: p };
        }
        return hasExtra(p)
          ? { no: it.no, status: 'update' as const, reason: `补答案 / 讲解到「${old.set}」第 ${old.no} 题`, puzzle: p }
          : { no: it.no, status: 'dup' as const, reason: `题库已有：「${old.set}」第 ${old.no} 题`, puzzle: p };
      }
      return { no: it.no, status: 'ok' as const, puzzle: p };
    });
    return { format: r.format, formatLabel: FORMAT_LABEL[r.format], meta: r.meta, items };
  }

  /** 加入：新题加进题库，已有局面带答案 / 讲解的补上 */
  async add(data: unknown, fileName: string, meta?: Partial<SetMeta>) {
    const r = this.check(data, fileName, meta);
    if ('error' in r) throw new Error(r.error);
    let added = 0;
    let updated = 0;
    for (const it of r.items) {
      if (!it.puzzle || (it.status !== 'ok' && it.status !== 'update')) continue;
      const p = it.puzzle;
      const i = this.uploads.findIndex((u) => u.id === p.id);
      if (it.status === 'ok') {
        this.uploads.push(p);
        added++;
      } else {
        const target = i >= 0 ? this.uploads[i]! : { ...this.all.find((x) => x.id === p.id)! };
        const merged = { ...target, tags: p.tags.length ? p.tags : target.tags, answer: p.answer.length ? p.answer : target.answer, explain: p.explain || target.explain, ...(p.quiz ? { quiz: p.quiz } : {}) };
        if (i >= 0) this.uploads[i] = merged;
        else this.uploads.push(merged);
        updated++;
      }
    }
    await this.save();
    return { added, updated, skipped: r.items.length - added - updated };
  }

  /** 删掉一个上传的题集（基础题库的题和补到上面的答案 / 讲解不动） */
  async removeSet(set: string) {
    const baseIds = new Set(this.base.map((p) => p.id));
    const before = this.uploads.length;
    this.uploads = this.uploads.filter((p) => p.set !== set || baseIds.has(p.id));
    const removed = before - this.uploads.length;
    if (removed) await this.save();
    return { removed };
  }

  private async save(): Promise<void> {
    await mkdir(join(this.uploadsFile, '..'), { recursive: true });
    const tmp = `${this.uploadsFile}.tmp`;
    await writeFile(tmp, JSON.stringify(this.uploads));
    await rename(tmp, this.uploadsFile);
    this.rebuild();
  }
}
