import { BOARD_SIZE, COLUMN_LETTERS, type Point, type RuleId, type Stone } from '@renju/core';

export type PuzzleKind = 'black_five' | 'white_five' | 'white_forbidden';

export interface EndgamePuzzle {
  id: string;
  level: number;
  title: string;
  side: Stone;
  rule: RuleId;
  kind: PuzzleKind;
  maxDepth: number;
  ply?: number;
  stones: (Point & { stone: Stone })[];
  hint: string;
  source: string;
  /** 正解：进攻、防守交替的坐标，最后一手是进攻方取胜 */
  line?: string[];
}

export interface EndgameLevelMeta {
  level: number;
  name: string;
  movesLabel: string;
  desc: string;
  seconds: number;
  baseScore: number;
  totalCount: number;
}

/** 困难模式的题用这个等级号，不属于任何一级 */
export const HARD_LEVEL = 0;

export type VcfPoolKind = 'challenge' | 'practice';

export interface VcfKindCounts {
  black_five: number;
  white_five: number;
  white_forbidden: number;
}

export interface VcfManifestLevel {
  level: number;
  label: string;
  displayName?: string;
  isCatchAll?: boolean;
  answerQuota?: number;
  answerEarnEvery?: number;
  challenge: number;
  practice: number;
  challengeKinds: VcfKindCounts;
  practiceKinds: VcfKindCounts;
}

export interface VcfManifest {
  version: number;
  generatedAt: string;
  challengeMaxLevel?: number;
  maxLevel?: number;
  totalUnique: number;
  challengeCount: number;
  practiceCount: number;
  /** 困难模式题数 */
  hardCount?: number;
  levels: Record<string, VcfManifestLevel>;
}

interface RawShardPuzzle {
  id: string;
  level: number;
  depth: number;
  ply?: number;
  side: 'black' | 'white';
  kind: PuzzleKind;
  black: string[];
  white: string[];
  title: string;
  hint?: string;
  source: string;
  line?: string[];
}

/** 限时挑战冷却时间（分钟）：0 = 默认不限制，后续可从后台 SiteConfig 下发覆盖 */
export const CHALLENGE_COOLDOWN_MINUTES = 0;

/** PK 房间可选题数：后续可从后台 SiteConfig 下发覆盖 */
export const PK_COUNT_OPTIONS: number[] = [3, 5, 10];

/** 限时挑战和 PK 默认最高到几级（1–6 级，后续可从后台 SiteConfig 下发覆盖） */
export const CHALLENGE_MAX_LEVEL = 6;

/** 限时挑战每答对几题升一级 */
export const CHALLENGE_UPGRADE_STEP = 2;

export const PUZZLE_KIND_LABELS: Record<PuzzleKind, string> = {
  black_five: '黑先VCF',
  white_five: '白先VCF',
  white_forbidden: '白先抓禁',
};

/** 1–6 级分类依据不变，往后每 2 手类推，25 手以上作一个合集（第 12 级） */
export const ENDGAME_LEVELS: EndgameLevelMeta[] = [
  { level: 1, name: '初出茅庐', movesLabel: '连五3手，抓禁1手', desc: '', seconds: 60, baseScore: 10, totalCount: 1319 },
  { level: 2, name: '渐入佳境', movesLabel: '连五5手，抓禁3手', desc: '', seconds: 54, baseScore: 20, totalCount: 1875 },
  { level: 3, name: '连珠成线', movesLabel: '连五7手，抓禁5手', desc: '', seconds: 48, baseScore: 30, totalCount: 1156 },
  { level: 4, name: '一气呵成', movesLabel: '连五9手，抓禁7手', desc: '', seconds: 42, baseScore: 40, totalCount: 1878 },
  { level: 5, name: '长驱直入', movesLabel: '连五11手，抓禁9手', desc: '', seconds: 36, baseScore: 50, totalCount: 2199 },
  { level: 6, name: '势如破竹', movesLabel: '连五13手，抓禁11手', desc: '', seconds: 30, baseScore: 60, totalCount: 1309 },
  { level: 7, name: '游刃有余', movesLabel: '连五15手，抓禁13手', desc: '', seconds: 30, baseScore: 70, totalCount: 0 },
  { level: 8, name: '运筹帷幄', movesLabel: '连五17手，抓禁15手', desc: '', seconds: 30, baseScore: 80, totalCount: 0 },
  { level: 9, name: '步步为营', movesLabel: '连五19手，抓禁17手', desc: '', seconds: 30, baseScore: 90, totalCount: 0 },
  { level: 10, name: '炉火纯青', movesLabel: '连五21手，抓禁19手', desc: '', seconds: 30, baseScore: 100, totalCount: 0 },
  { level: 11, name: '登峰造极', movesLabel: '连五23手，抓禁21手', desc: '', seconds: 30, baseScore: 110, totalCount: 0 },
  { level: 12, name: '出神入化', movesLabel: '25手以上合集', desc: '', seconds: 30, baseScore: 120, totalCount: 0 },
];

/** 常驻模拟 PK 房：保证有人进来随时能开玩 */
export interface PersistentPkRoom {
  code: string;
  hostName: string;
  title: string;
  count: number;
  seconds: number;
  seated: number;
  maxSeats: number;
}

export const PERSISTENT_PK_ROOMS: PersistentPkRoom[] = [
  { code: '830412', hostName: '小林', title: '快节奏 5 题竞速', count: 5, seconds: 45, seated: 1, maxSeats: 4 },
  { code: '519208', hostName: '阿泽', title: '经典 3 题热身局', count: 3, seconds: 60, seated: 2, maxSeats: 4 },
];

/** 解析 "J10I11H9..." 这样的交替黑白坐标串（默认第一颗为黑） */
export function parseAltStones(raw: string): (Point & { stone: Stone })[] {
  const re = /([A-Oa-o])(\d{1,2})/g;
  const out: (Point & { stone: Stone })[] = [];
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(raw))) {
    const col = COLUMN_LETTERS.indexOf(m[1]!.toUpperCase());
    const rowNum = Number(m[2]);
    if (col < 0 || rowNum < 1 || rowNum > BOARD_SIZE) continue;
    out.push({
      x: col,
      y: BOARD_SIZE - rowNum,
      stone: i % 2 === 0 ? 'black' : 'white',
    });
    i++;
  }
  return out;
}

export function parseCoordPoint(raw: string): Point | null {
  const m = raw.trim().match(/^([A-Oa-o])(\d{1,2})$/);
  if (!m) return null;
  const col = COLUMN_LETTERS.indexOf(m[1]!.toUpperCase());
  const rowNum = Number(m[2]);
  if (col < 0 || rowNum < 1 || rowNum > BOARD_SIZE) return null;
  return { x: col, y: BOARD_SIZE - rowNum };
}

function parseSingleCoord(raw: string, stone: Stone): (Point & { stone: Stone }) | null {
  const pt = parseCoordPoint(raw);
  return pt ? { ...pt, stone } : null;
}

function readStones(raw: { black: string[]; white: string[] }): EndgamePuzzle['stones'] {
  const stones: (Point & { stone: Stone })[] = [];
  for (const c of raw.black) {
    const pt = parseSingleCoord(c, 'black');
    if (pt) stones.push(pt);
  }
  for (const c of raw.white) {
    const pt = parseSingleCoord(c, 'white');
    if (pt) stones.push(pt);
  }
  return stones;
}

function hydrateShardPuzzle(raw: RawShardPuzzle): EndgamePuzzle {
  return {
    id: raw.id,
    level: raw.level,
    title: raw.title,
    side: raw.side,
    rule: 'renju',
    kind: raw.kind,
    maxDepth: raw.depth,
    ply: raw.ply ?? raw.depth * 2 - 1,
    stones: readStones(raw),
    hint: raw.hint || '',
    source: raw.source,
    line: raw.line,
  };
}

export function coordText(p: Point): string {
  return `${COLUMN_LETTERS[p.x] ?? '?'}${BOARD_SIZE - p.y}`;
}

// ===== 静态分片按需加载与内存缓存 =====

let manifestPromise: Promise<VcfManifest | null> | null = null;
const shardCache = new Map<string, Promise<EndgamePuzzle[]>>();

export function loadVcfManifest(): Promise<VcfManifest | null> {
  if (!manifestPromise) {
    manifestPromise = fetch('/vcf/manifest.json')
      .then((res) => (res.ok ? (res.json() as Promise<VcfManifest>) : null))
      .catch(() => null);
  }
  return manifestPromise;
}

export interface VcfIds {
  levels: Record<string, string[]>;
  hard: string[];
}

let idsPromise: Promise<VcfIds> | null = null;
/** 每一级练习题和困难模式的题号，按做题的顺序；失败了下次重读 */
export function loadVcfIds(): Promise<VcfIds> {
  idsPromise ??= fetch('/vcf/ids.json').then((r) => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json() as Promise<VcfIds>;
  });
  idsPromise.catch(() => (idsPromise = null));
  return idsPromise;
}

export function loadVcfShard(pool: VcfPoolKind, level: EndgameLevelMeta['level']): Promise<EndgamePuzzle[]> {
  const key = `${pool}-${level}`;
  const cached = shardCache.get(key);
  if (cached) return cached;
  const p = fetch(`/vcf/${key}.json`)
    .then((res) => (res.ok ? (res.json() as Promise<RawShardPuzzle[]>) : []))
    .then((list) => (Array.isArray(list) ? list.map(hydrateShardPuzzle) : []))
    .catch(() => []);
  shardCache.set(key, p);
  return p;
}

/** 困难模式的全部题：只知道谁先走，手数和怎么赢做完才告诉玩家 */
export function loadHardPuzzles(): Promise<EndgamePuzzle[]> {
  const cached = shardCache.get('hard');
  if (cached) return cached;
  const p = fetch('/vcf/hard.json')
    .then((res) => (res.ok ? (res.json() as Promise<Pick<RawShardPuzzle, 'id' | 'side' | 'black' | 'white' | 'line'>[]>) : []))
    .then((list) =>
      list.map(
        (x): EndgamePuzzle => ({
          id: x.id,
          level: HARD_LEVEL,
          title: '困难模式',
          side: x.side,
          rule: 'renju',
          kind: x.side === 'black' ? 'black_five' : 'white_five',
          maxDepth: 0,
          stones: readStones(x),
          hint: '',
          source: '困难模式',
          line: x.line,
        }),
      ),
    )
    .catch(() => []);
  shardCache.set('hard', p);
  return p;
}

export function preloadVcfShard(pool: VcfPoolKind, level: EndgameLevelMeta['level']): void {
  if (level >= 1 && level <= ENDGAME_LEVELS.length) void loadVcfShard(pool, level);
}

/** 按题目 ID 查找（求助链接 ?puzzle=<id>）：先查样本与已缓存分片，再逐片检索练习/挑战池 */
export async function findPuzzleById(id: string): Promise<EndgamePuzzle | null> {
  const sample = SAMPLE_PUZZLES.find((x) => x.id === id);
  if (sample) return sample;

  // 先查已加载的分片缓存
  for (const prom of shardCache.values()) {
    const list = await prom;
    const hit = list.find((x) => x.id === id);
    if (hit) return hit;
  }

  const hard = (await loadHardPuzzles()).find((x) => x.id === id);
  if (hard) return hard;

  // 未命中则按顺序拉取分片检索（优先练习池，再挑战池）
  for (const pool of ['practice', 'challenge'] as const) {
    for (let lvl = 1; lvl <= ENDGAME_LEVELS.length; lvl++) {
      const key = `${pool}-${lvl}`;
      if (shardCache.has(key)) continue;
      const list = await loadVcfShard(pool, lvl);
      const hit = list.find((x) => x.id === id);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * 预览用真实题样本（取自本机 D:\zProject\gomoku-lab\public\puzzles\kaibao\白先VCF_puzzle.json）
 * 正式上线后将从后端题库 API 按难度与分类分页拉取。
 */
export const SAMPLE_PUZZLES: EndgamePuzzle[] = [
  {
    id: 'w-001',
    level: 1,
    title: '白先 VCF · #001',
    side: 'white',
    rule: 'renju',
    kind: 'white_five',
    maxDepth: 5,
    stones: parseAltStones('J10I11H9K8J9G7H8C6H7G6I7H6F6F5J6H5D5J5G5D4I5E4H4G4I4'),
    hint: '注意中腹与下方的白子联动，先找能逼黑唯一应手的冲四。',
    source: '白先VCF #001',
  },
  {
    id: 'w-002',
    level: 2,
    title: '白先 VCF · #002',
    side: 'white',
    rule: 'renju',
    kind: 'white_five',
    maxDepth: 6,
    stones: parseAltStones('D12H11E12H9H12I9F11J9G11D8E10G8G10H8I10E6G9I6F6'),
    hint: '从左上方斜线或横线先手冲四，逐步封死黑棋反击空间。',
    source: '白先VCF #002',
  },
  {
    id: 'w-003',
    level: 3,
    title: '白先 VCF · #003',
    side: 'white',
    rule: 'renju',
    kind: 'white_forbidden',
    maxDepth: 7,
    stones: parseAltStones('E10B10D9C9G9I9D8C8G8F8H8J8F7B7C6C7H6D7C5G7E5D6E4'),
    hint: '留心黑棋在防守时可能被迫踩到双三/双四/长连禁手。',
    source: '白先VCF #003',
  },
  {
    id: 'w-004',
    level: 4,
    title: '白先 VCF · #004',
    side: 'white',
    rule: 'renju',
    kind: 'white_five',
    maxDepth: 8,
    stones: parseAltStones('H13L14J13N14L13K12J12L12M11M12J10J11K10K11H9N10I9K9L9J8H8K7I8K6K8L6J7'),
    hint: '右上区域白子较多，连续冲四形成活四或四四。',
    source: '白先VCF #004',
  },
  {
    id: 'w-005',
    level: 5,
    title: '白先 VCF · #005',
    side: 'white',
    rule: 'renju',
    kind: 'white_forbidden',
    maxDepth: 9,
    stones: parseAltStones('G11N11J11G10J10K10M10L9G9H8J9J8K9L8I8M8K8N8L7I7K6J6L6L5M5'),
    hint: '从右翼切入连续冲四，诱导黑棋进入无解防线。',
    source: '白先VCF #005',
  },
  {
    id: 'w-006',
    level: 6,
    title: '白先 VCF · #006',
    side: 'white',
    rule: 'renju',
    kind: 'white_five',
    maxDepth: 10,
    stones: parseAltStones('F10I9G8F8H8D7E6E7F6H7B5G6C5H6E5D5F5G5I5C4E4D4D3H4H3C3D2'),
    hint: '左下至中腹的纵横斜联动较深，优先检查左下角冲四。',
    source: '白先VCF #006',
  },
];

export const MOCK_PK_ROOMS = [
  { id: '830412', host: '小林', players: 2, cap: 4, range: '1–3 级', count: 5, sec: 60 },
  { id: '519088', host: '阿木', players: 3, cap: 6, range: '2–4 级', count: 5, sec: 45 },
];

export const MOCK_PK_PLAYERS = [
  { name: '你', seat: 1, status: '做题中', ok: true, time: 0, results: [true, true, false, true, true] },
  { name: '小林', seat: 2, status: '✓ 18s', ok: true, time: 72, results: [true, true, true, false, true] },
  { name: '阿木', seat: 3, status: '✓ 26s', ok: true, time: 95, results: [true, false, true, true, false] },
  { name: '小周', seat: 4, status: '✗ 超时', ok: false, time: 130, results: [true, false, false, true, false] },
];
