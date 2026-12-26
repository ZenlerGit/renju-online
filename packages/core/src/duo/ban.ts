import type { Point, Stone } from '../board.ts';
import type { GameState } from '../game.ts';

/**
 * 搅局的禁点：点错了不落子，点错的位置变成禁点。
 * 禁谁、禁几个回合由后台的方案定，开局时抄进这一局的设置（GameConfig.duoBan）。
 */

/** 禁谁：own 只禁点错的一方，foe 只禁对方，both 双方都禁 */
export type DuoBanWho = 'own' | 'foe' | 'both';
export const DUO_BAN_WHO: Record<DuoBanWho, string> = { both: '双方', own: '只禁自己', foe: '只禁对方' };
/** 最多能设几个回合 */
export const MAX_BAN_ROUNDS = 4;

export interface DuoBanRule {
  who: DuoBanWho;
  /** 禁几个回合（双方各走一手算一回合），0 = 整局 */
  rounds: number;
}

/** 后台存的一套方案，起了名字，随时能切换 */
export interface DuoScheme extends DuoBanRule {
  id: string;
  name: string;
}

export const DEFAULT_DUO_SCHEMES: DuoScheme[] = [
  { id: 'both-0', name: '双方禁整局', who: 'both', rounds: 0 },
  { id: 'both-3', name: '双方禁 3 回合', who: 'both', rounds: 3 },
  { id: 'own-0', name: '自己禁整局', who: 'own', rounds: 0 },
  { id: 'foe-0', name: '对方禁整局', who: 'foe', rounds: 0 },
];
export const DEFAULT_DUO_BAN: DuoBanRule = { who: 'both', rounds: 0 };

export interface DuoBan extends Point {
  /** 点错的一方 */
  team: 0 | 1;
  /** 走到第几个行动时失效；null = 整局 */
  until: number | null;
  /** 用 🛡️ 消除了，等着解除 */
  opening?: true;
}

/** 棋盘上看到的一个禁点 */
export interface DuoBanView extends Point {
  /** 哪种颜色的棋不能下 */
  stone: Stone | 'both';
  /** 还剩几个回合；整局的没有 */
  left?: number;
  /** 用 🛡️ 消除了，用的一方下一手起就能下 */
  opening?: true;
}

type BanState = Pick<GameState, 'bans' | 'moves' | 'skipped' | 'colors' | 'config'>;

/** 已经走了几个行动：落了的子加上点错没落的 */
export const turnsDone = (s: Pick<GameState, 'moves' | 'skipped'>): number => s.moves.length + s.skipped;

const hits = (who: DuoBanWho, missed: 0 | 1, team: 0 | 1): boolean => who === 'both' || (who === 'own') === (missed === team);

/** team 点错了 p：从下一个行动起算 */
export function newBan(s: BanState, team: 0 | 1, p: Point): DuoBan {
  const { rounds } = s.config.duoBan ?? DEFAULT_DUO_BAN;
  return { x: p.x, y: p.y, team, until: rounds ? turnsDone(s) + 1 + rounds * 2 : null };
}

/** 现在 team 不能下的点 */
export function bannedFor(s: BanState, team: 0 | 1): DuoBan[] {
  const { who } = s.config.duoBan ?? DEFAULT_DUO_BAN;
  const now = turnsDone(s);
  return s.bans.filter((b) => (b.until === null || now < b.until) && hits(who, b.team, team));
}

/** 现在用 🛡️ 消除能不能提前：隔一手才生效，本来就快解除的不用消 */
export const canUnban = (b: DuoBanView): boolean => !b.opening && (b.left === undefined || b.left > 1);

/** 消除 p 的禁点。对方走一手、又轮到用的一方时才能下，对方来得及在这里放干扰点 */
export const openBan = (s: BanState, p: Point): DuoBan[] =>
  s.bans.map((b) => (b.x === p.x && b.y === p.y ? { ...b, until: Math.min(b.until ?? Infinity, turnsDone(s) + 2), opening: true } : b));

/** 双方整局都不能下的点，机器人推算时当成墙 */
export const duoWalls = (s: BanState): Point[] =>
  bannedFor(s, 0).filter((b) => b.until === null && bannedFor(s, 1).some((o) => o.until === null && o.x === b.x && o.y === b.y)).map((b) => ({ x: b.x, y: b.y })).filter((p, i, all) => all.findIndex((o) => o.x === p.x && o.y === p.y) === i);

/** 现在棋盘上的禁点，一个位置一项 */
export function duoBans(s: BanState): DuoBanView[] {
  const now = turnsDone(s);
  const out = new Map<string, DuoBanView>();
  for (const team of [0, 1] as const) {
    for (const b of bannedFor(s, team)) {
      const k = `${b.x},${b.y}`;
      const old = out.get(k);
      const left = b.until === null ? Infinity : Math.ceil((b.until - now) / 2);
      const stone = old && old.stone !== s.colors[team] ? 'both' : s.colors[team];
      const most = old ? Math.max(old.left ?? Infinity, left) : left;
      out.set(k, { x: b.x, y: b.y, stone, ...(most === Infinity ? {} : { left: most }), ...(b.opening ? { opening: true } : {}) });
    }
  }
  return [...out.values()];
}
