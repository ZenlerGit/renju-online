/**
 * 开局规则（纯逻辑，不含计时与轮到哪位队员）。
 *
 * 定义以国际连珠联盟（RIF）公布的规则为准：
 * - 一手交换（Swap）：先手方摆三颗（两黑一白），对方选颜色。
 * - Swap2：先手方摆三颗（两黑一白）；对方三选一：执黑 / 执白并下第 4 手白子 / 再摆一黑一白并把选色权交回。
 * - RIF（1996）：假先手摆 26 种开局之一（前三手：天元、中心 3×3、中心 5×5）；对方可交换；白下第 4 手；
 *   黑提出 2 个互不对称的第 5 手，白选一个后下第 6 手。
 * - 山口：假先手摆 26 种开局之一并声明第 5 手打点数；对方可交换；白下第 4 手；黑按声明数打点（互不对称）；白选一个后下第 6 手。
 * - 塔拉山口 10：第 1～4 手依次在天元、中心 3×3、5×5、7×7 内，每一手后对方都可交换；
 *   第 5 手由黑方二选一：在中心 9×9 内下一手（之后对方可交换），或在任意处提出 10 个互不对称的打点由白选一个。
 * - 索索夫 8：假先手摆 26 种开局之一；对方可交换；白下第 4 手并声明第 5 手打点数（1～8）；对方可交换；
 *   黑按声明数打点（互不对称）；白选一个后下第 6 手。
 * - 坂田（Sakata，按瑞典连珠协会公布的说法）：假先手摆 26 种开局之一；对方下第 4 手（中心 7×7 内）和第 5 手（中心 9×9 内）；
 *   假先手再选执黑还是执白，之后白下第 6 手。
 * - 边角：黑第一手只能下在给定的点上（edgePoints），之后照常轮流。
 * - 指定：黑方摆前三手，只能摆成给定的几种标准开局（picks，可旋转翻转），不交换，之后白下第 4 手。
 *
 * 规则只认黑白：所有棋子按“第 k 手（从 0 起）偶数为黑、奇数为白”的顺序记录，开局结束后照常轮流。
 * 哪支队伍执黑由 blackTeam 记录；本模块只说“轮到哪支队伍做什么”，由哪位队员来做（A2）由对局层决定。
 */

import { BOARD_SIZE, inBoard, type Point, type Stone } from './board.ts';
import { otherTeam, PICK_IDS, type OpeningId, type TeamId } from './config.ts';
import { standardOpeningStones } from './openings-label.ts';

/** 山口规则声明的打点数上限（RIF 未规定上限，这里取一个够用的值） */
export const YAMAGUCHI_MAX_OFFERS = 12;
export const SOOSORV_MAX_OFFERS = 8;
export const TARAGUCHI_OFFERS = 10;
export const RIF_OFFERS = 2;

/** 开局阶段的操作。每个操作由一位队员一次完成。 */
export type OpeningAction =
  /** 落下若干颗子（按黑白交替顺序）；山口在摆前三颗时、索索夫在下第 4 手时同时声明打点数 count */
  | { type: 'place'; points: Point[]; count?: number }
  /** 选择本方执黑还是执白（即是否交换） */
  | { type: 'color'; stone: Stone }
  /** Swap2 后手方的三选一：black 执黑；white 执白并给出第 4 手；more 再摆一白一黑（points 依次为第 4、5 手）并交回选色权 */
  | { type: 'swap2'; choice: 'black' | 'white' | 'more'; points?: Point[] }
  /** 黑方提出第 5 手打点 */
  | { type: 'offer'; points: Point[] }
  /** 白方从打点中选一个作为第 5 手 */
  | { type: 'pick'; point: Point };

export type OpeningStep =
  /** 落 count 颗子；area[i] 为第 i 颗允许的中心正方形边长（undefined 为不限）；needCount 为需同时声明的打点数范围；allowed 为只能下的点（边角开局）；picks 为只能摆成的标准开局（指定开局，用 pickShapes 展开） */
  | { kind: 'place'; team: TeamId; count: number; area: (number | undefined)[]; needCount?: [number, number]; allowed?: Point[]; picks?: string[] }
  | { kind: 'color'; team: TeamId }
  | { kind: 'swap2'; team: TeamId }
  /** 提出打点：counts 为允许的个数；single 表示塔拉山口“只下 1 手”时要求在中心 9×9 内 */
  | { kind: 'offer'; team: TeamId; counts: number[]; singleArea?: number }
  | { kind: 'pick'; team: TeamId; offers: Point[] };

type Stage =
  | 'place3'
  | 'color'
  | 'swap2'
  | 'place4'
  | 'offer'
  | 'pick'
  | 'tara'
  | 'edge'
  | 'place45'
  | 'done';

export interface OpeningState {
  id: OpeningId;
  /** 当前执黑的队伍（交换会改变它） */
  blackTeam: TeamId;
  /** 开局阶段已落下的子（第 k 颗偶数为黑） */
  moves: Point[];
  /** 当前的第 5 手打点 */
  offers: Point[];
  /** 声明的打点数 */
  count: number | null;
  stage: Stage;
  /** 交换决定之后回到哪一阶段 */
  afterColor: Stage;
  /** 做“选颜色”决定的队伍 */
  decider: TeamId;
  /** 边角开局：黑第一手能下的点 */
  allowed?: Point[];
  /** 指定开局：能摆的标准开局 */
  picks?: string[];
}

export type OpeningErrorCode = 'opening-wrong-step' | 'opening-bad-move' | 'opening-bad-area' | 'opening-bad-count' | 'opening-symmetric';

export class OpeningError extends Error {
  readonly code: OpeningErrorCode;
  constructor(code: OpeningErrorCode) {
    super(code);
    this.code = code;
  }
}

const CENTER = (BOARD_SIZE - 1) / 2;

/** 是否在中心 side×side 的正方形内 */
export function inCenterSquare(p: Point, side: number): boolean {
  const r = (side - 1) / 2;
  return Math.abs(p.x - CENTER) <= r && Math.abs(p.y - CENTER) <= r;
}

/** 26 种开局的位置要求：第 1 手天元，第 2 手中心 3×3，第 3 手中心 5×5 */
const CANONICAL_AREAS = [1, 3, 5];

/** 有开局流程的开局方式；其余（自由、AI 随机）开局一开始就结束 */
const FLOW_OPENINGS: OpeningId[] = ['edge', 'pick', 'swap1', 'swap2', 'rif', 'sakata', 'yamaguchi', 'taraguchi10', 'soosorv8'];

/** 指定开局能摆的前三手：每种勾选的开局 × 8 种对称，去掉重复的（对称的开局转出来会重合） */
export function pickShapes(picks: readonly string[]): Point[][] {
  const seen = new Set<string>();
  const out: Point[][] = [];
  for (const id of picks) {
    for (let t = 0; t < 8; t++) {
      const shape = standardOpeningStones(id, t);
      const key = shape?.map((p) => `${p.x},${p.y}`).join(' ');
      if (!shape || !key || seen.has(key)) continue;
      seen.add(key);
      out.push(shape);
    }
  }
  return out;
}

/** 指定开局里已摆了 placed 颗后，下一颗能下的点 */
export function pickNextPoints(picks: readonly string[], placed: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const shape of pickShapes(picks)) {
    if (!placed.every((p, i) => samePoint(p, shape[i]!))) continue;
    const p = shape[placed.length];
    if (p && !out.some((q) => samePoint(p, q))) out.push(p);
  }
  return out;
}

export function createOpening(id: OpeningId, firstTeam: TeamId, edgePoints: Point[] = [], picks: string[] = []): OpeningState {
  const stage: Stage = !FLOW_OPENINGS.includes(id) ? 'done' : id === 'edge' ? 'edge' : 'place3';
  const valid = PICK_IDS.filter((p) => picks.includes(p));
  return {
    id,
    blackTeam: firstTeam,
    moves: [],
    offers: [],
    count: null,
    stage,
    afterColor: 'done',
    decider: otherTeam(firstTeam),
    ...(id === 'edge' ? { allowed: edgePoints.map((p) => ({ x: p.x, y: p.y })) } : {}),
    ...(id === 'pick' ? { picks: valid.length ? valid : [...PICK_IDS] } : {}),
  };
}

export function openingDone(s: OpeningState): boolean {
  return s.stage === 'done';
}

const colorTeam = (s: OpeningState, stone: Stone): TeamId => (stone === 'black' ? s.blackTeam : otherTeam(s.blackTeam));
/** 下一颗子的颜色 */
const nextStone = (s: OpeningState): Stone => (s.moves.length % 2 === 0 ? 'black' : 'white');

/** 现在该谁做什么；开局已结束返回 null */
export function openingStep(s: OpeningState): OpeningStep | null {
  switch (s.stage) {
    case 'done':
      return null;
    case 'place3': {
      if (s.id === 'taraguchi10') {
        const k = s.moves.length;
        return { kind: 'place', team: colorTeam(s, nextStone(s)), count: 1, area: [2 * k + 1] };
      }
      const canonical = s.id === 'rif' || s.id === 'yamaguchi' || s.id === 'soosorv8' || s.id === 'sakata' || s.id === 'pick';
      return {
        kind: 'place',
        team: s.blackTeam,
        count: 3,
        area: canonical ? CANONICAL_AREAS : [undefined, undefined, undefined],
        needCount: s.id === 'yamaguchi' ? [1, YAMAGUCHI_MAX_OFFERS] : undefined,
        ...(s.id === 'pick' ? { picks: s.picks ?? PICK_IDS } : {}),
      };
    }
    case 'edge':
      return { kind: 'place', team: s.blackTeam, count: 1, area: [undefined], allowed: s.allowed ?? [] };
    case 'place45':
      return { kind: 'place', team: otherTeam(s.blackTeam), count: 2, area: [7, 9] };
    case 'color':
      return { kind: 'color', team: s.decider };
    case 'swap2':
      return { kind: 'swap2', team: otherTeam(s.blackTeam) };
    case 'place4':
      return { kind: 'place', team: otherTeam(s.blackTeam), count: 1, area: [undefined], needCount: s.id === 'soosorv8' ? [1, SOOSORV_MAX_OFFERS] : undefined };
    case 'tara':
      return { kind: 'offer', team: s.blackTeam, counts: [1, TARAGUCHI_OFFERS], singleArea: 9 };
    case 'offer':
      return { kind: 'offer', team: s.blackTeam, counts: [s.id === 'rif' ? RIF_OFFERS : s.count ?? 1] };
    case 'pick':
      return { kind: 'pick', team: otherTeam(s.blackTeam), offers: s.offers };
  }
}

const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

function checkPoints(s: OpeningState, points: Point[], extra: Point[] = []): void {
  const taken = [...s.moves, ...extra];
  for (const p of points) {
    if (!p || !inBoard(p.x, p.y)) throw new OpeningError('opening-bad-move');
    if (taken.some((q) => samePoint(p, q))) throw new OpeningError('opening-bad-move');
    taken.push(p);
  }
}

/** 进入“对方选颜色”：decider 为刚才没有操作的队伍 */
function askColor(s: OpeningState, actor: TeamId, after: Stage): OpeningState {
  return { ...s, stage: 'color', decider: otherTeam(actor), afterColor: after };
}

/**
 * 执行一个开局操作。team 为操作的队伍（必须是当前步骤的队伍）。
 * 返回新状态；不合法时抛出 OpeningError。
 */
export function applyOpening(s: OpeningState, team: TeamId, a: OpeningAction): OpeningState {
  const step = openingStep(s);
  if (!step || step.team !== team) throw new OpeningError('opening-wrong-step');

  switch (step.kind) {
    case 'place': {
      if (a.type !== 'place' || !Array.isArray(a.points) || a.points.length !== step.count) throw new OpeningError('opening-wrong-step');
      checkPoints(s, a.points);
      a.points.forEach((p, i) => {
        const side = step.area[i];
        if (side !== undefined && !inCenterSquare(p, side)) throw new OpeningError('opening-bad-area');
        if (step.allowed && !step.allowed.some((q) => samePoint(p, q))) throw new OpeningError('opening-bad-area');
      });
      if (step.picks && !pickShapes(step.picks).some((shape) => shape.every((q, i) => samePoint(q, a.points[i]!)))) throw new OpeningError('opening-bad-area');
      let count = s.count;
      if (step.needCount) {
        const n = a.count;
        if (!Number.isInteger(n) || n! < step.needCount[0] || n! > step.needCount[1]) throw new OpeningError('opening-bad-count');
        count = n!;
      }
      const next: OpeningState = { ...s, moves: [...s.moves, ...a.points.map((p) => ({ x: p.x, y: p.y }))], count };
      return afterPlace(next, team);
    }
    case 'color': {
      if (a.type !== 'color' || (a.stone !== 'black' && a.stone !== 'white')) throw new OpeningError('opening-wrong-step');
      return { ...s, blackTeam: a.stone === 'black' ? team : otherTeam(team), stage: s.afterColor };
    }
    case 'swap2': {
      if (a.type !== 'swap2') throw new OpeningError('opening-wrong-step');
      if (a.choice === 'black') return { ...s, blackTeam: team, stage: 'done' };
      if (a.choice === 'white') {
        if (!a.points || a.points.length !== 1) throw new OpeningError('opening-wrong-step');
        checkPoints(s, a.points);
        return { ...s, moves: [...s.moves, { x: a.points[0]!.x, y: a.points[0]!.y }], stage: 'done' };
      }
      if (a.choice === 'more') {
        if (!a.points || a.points.length !== 2) throw new OpeningError('opening-wrong-step');
        checkPoints(s, a.points);
        const moves = [...s.moves, ...a.points.map((p) => ({ x: p.x, y: p.y }))];
        return askColor({ ...s, moves }, team, 'done');
      }
      throw new OpeningError('opening-wrong-step');
    }
    case 'offer': {
      if (a.type !== 'offer' || !Array.isArray(a.points) || !step.counts.includes(a.points.length)) throw new OpeningError('opening-bad-count');
      checkPoints(s, a.points);
      if (a.points.length === 1) {
        const p = a.points[0]!;
        if (step.singleArea !== undefined && !inCenterSquare(p, step.singleArea)) throw new OpeningError('opening-bad-area');
        const next: OpeningState = { ...s, moves: [...s.moves, { x: p.x, y: p.y }], offers: [] };
        // 塔拉山口：在 9×9 内下第 5 手后对方仍可交换；其余规则只打 1 个点就直接定下第 5 手
        return s.stage === 'tara' ? askColor(next, team, 'done') : { ...next, stage: 'done' };
      }
      if (hasSymmetricPair(s.moves, a.points)) throw new OpeningError('opening-symmetric');
      return { ...s, offers: a.points.map((p) => ({ x: p.x, y: p.y })), stage: 'pick' };
    }
    case 'pick': {
      if (a.type !== 'pick' || !a.point) throw new OpeningError('opening-wrong-step');
      const p = s.offers.find((o) => samePoint(o, a.point));
      if (!p) throw new OpeningError('opening-bad-move');
      return { ...s, moves: [...s.moves, p], offers: [], stage: 'done' };
    }
  }
}

function afterPlace(s: OpeningState, actor: TeamId): OpeningState {
  const n = s.moves.length;
  switch (s.id) {
    case 'swap1':
      return askColor(s, actor, 'done');
    case 'swap2':
      return { ...s, stage: 'swap2' };
    case 'rif':
    case 'yamaguchi':
      return n === 3 ? askColor(s, actor, 'place4') : { ...s, stage: 'offer' };
    case 'soosorv8':
      return n === 3 ? askColor(s, actor, 'place4') : askColor(s, actor, 'offer');
    case 'sakata':
      // 摆完前三手由对方下第 4、5 手，然后假先手选颜色
      return n === 3 ? { ...s, stage: 'place45' } : askColor(s, actor, 'done');
    case 'taraguchi10':
      // 第 1～4 手每一手后对方都可交换，之后进入第 5 手的二选一
      return askColor(s, actor, n < 4 ? 'place3' : 'tara');
    default:
      return { ...s, stage: 'done' };
  }
}

// ---------- 对称判定 ----------

type Transform = (p: Point) => Point;

/** 以天元为中心的 8 种对称变换 */
const TRANSFORMS: Transform[] = [
  (p) => p,
  (p) => ({ x: 2 * CENTER - p.y, y: p.x }),
  (p) => ({ x: 2 * CENTER - p.x, y: 2 * CENTER - p.y }),
  (p) => ({ x: p.y, y: 2 * CENTER - p.x }),
  (p) => ({ x: 2 * CENTER - p.x, y: p.y }),
  (p) => ({ x: p.x, y: 2 * CENTER - p.y }),
  (p) => ({ x: p.y, y: p.x }),
  (p) => ({ x: 2 * CENTER - p.y, y: 2 * CENTER - p.x }),
];

const key = (p: Point) => `${p.x},${p.y}`;

/** 保持当前局面（同色棋子位置集合）不变的对称变换 */
export function positionSymmetries(moves: readonly Point[]): Transform[] {
  const blacks = new Set(moves.filter((_, i) => i % 2 === 0).map(key));
  const whites = new Set(moves.filter((_, i) => i % 2 === 1).map(key));
  return TRANSFORMS.slice(1).filter((t) => {
    for (const k of blacks) if (!blacks.has(key(t(parse(k))))) return false;
    for (const k of whites) if (!whites.has(key(t(parse(k))))) return false;
    return true;
  });
}

function parse(k: string): Point {
  const [x, y] = k.split(',').map(Number);
  return { x: x!, y: y! };
}

/** 打点里是否有两个互相对称（落下后得到同一局面）的点 */
export function hasSymmetricPair(moves: readonly Point[], offers: readonly Point[]): boolean {
  const syms = positionSymmetries(moves);
  for (let i = 0; i < offers.length; i++) {
    for (let j = i + 1; j < offers.length; j++) {
      if (syms.some((t) => samePoint(t(offers[i]!), offers[j]!))) return true;
    }
  }
  return false;
}

// ---------- 机器人 / 自动操作 ----------

/**
 * 给机器人用的开局操作：总能返回一个合法操作。
 * 摆子尽量靠近中心；选颜色时保持现状（不交换）；Swap2 选执黑；打点选彼此不对称的点；选点取第一个。
 * rand 返回 [0,1) 的随机数，测试时可传固定值。
 */
export function autoOpeningAction(s: OpeningState, rand: () => number = Math.random): OpeningAction | null {
  const step = openingStep(s);
  if (!step) return null;
  const taken = (p: Point, extra: Point[]) => [...s.moves, ...extra].some((q) => samePoint(p, q));
  /** 按离中心由近到远排列的空点，近处的顺序带一点随机 */
  const candidates = (side: number | undefined, extra: Point[]): Point[] => {
    const out: { p: Point; d: number }[] = [];
    for (let y = 0; y < BOARD_SIZE; y++) {
      for (let x = 0; x < BOARD_SIZE; x++) {
        const p = { x, y };
        if (taken(p, extra) || (side !== undefined && !inCenterSquare(p, side))) continue;
        out.push({ p, d: Math.max(Math.abs(x - CENTER), Math.abs(y - CENTER)) + rand() * 1.5 });
      }
    }
    return out.sort((a, b) => a.d - b.d).map((o) => o.p);
  };
  const pickPoints = (n: number, areas: (number | undefined)[], nonSymmetric = false): Point[] => {
    const chosen: Point[] = [];
    for (let i = 0; i < n; i++) {
      const list = candidates(areas[i] ?? areas[0], chosen);
      const ok = list.find((p) => !nonSymmetric || !hasSymmetricPair(s.moves, [...chosen, p]));
      chosen.push(ok ?? list[0]!);
    }
    return chosen;
  };
  switch (step.kind) {
    case 'place': {
      if (step.allowed) {
        const free = step.allowed.filter((p) => !taken(p, []));
        return { type: 'place', points: [free[Math.floor(rand() * free.length)] ?? candidates(undefined, [])[0]!] };
      }
      if (step.picks) {
        const shapes = pickShapes(step.picks);
        return { type: 'place', points: shapes[Math.floor(rand() * shapes.length)]! };
      }
      const points = pickPoints(step.count, step.area);
      return step.needCount ? { type: 'place', points, count: step.needCount[0] } : { type: 'place', points };
    }
    case 'color':
      return { type: 'color', stone: s.blackTeam === step.team ? 'black' : 'white' };
    case 'swap2':
      return { type: 'swap2', choice: 'black' };
    case 'offer': {
      const n = step.counts[0]!;
      return { type: 'offer', points: pickPoints(n, [n === 1 ? step.singleArea : 7], n > 1) };
    }
    case 'pick':
      return { type: 'pick', point: step.offers[0]! };
  }
}

/** 清理从网络收到的开局操作：只保留认识的字段，坐标转成整数。不合法的由 applyOpening 报错。 */
export function sanitizeOpeningAction(raw: unknown): OpeningAction {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pt = (v: unknown): Point => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    return { x: Math.trunc(Number(o.x)), y: Math.trunc(Number(o.y)) };
  };
  const pts = (v: unknown): Point[] => (Array.isArray(v) ? v.slice(0, 16).map(pt) : []);
  switch (a.type) {
    case 'place':
      return a.count === undefined ? { type: 'place', points: pts(a.points) } : { type: 'place', points: pts(a.points), count: Math.trunc(Number(a.count)) };
    case 'color':
      return { type: 'color', stone: a.stone === 'white' ? 'white' : 'black' };
    case 'swap2': {
      const choice = a.choice === 'white' || a.choice === 'more' ? a.choice : 'black';
      return choice === 'black' ? { type: 'swap2', choice } : { type: 'swap2', choice, points: pts(a.points) };
    }
    case 'offer':
      return { type: 'offer', points: pts(a.points) };
    case 'pick':
      return { type: 'pick', point: pt(a.point) };
    default:
      // 用一个必然失败的操作，交给 applyOpening 报 opening-wrong-step
      return { type: 'place', points: [] };
  }
}
