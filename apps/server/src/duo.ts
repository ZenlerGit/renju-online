import {
  currentTurn,
  DUO_DIRECT_MOVES,
  duoStats,
  inBoard,
  positionFromMoves,
  revealSync,
  samePoint,
  teamOfUser,
  type DuoAsk,
  type DuoFake,
  type DuoMark,
  type DuoMode,
  type DuoMove,
  type DuoStep,
  type DuoView,
  type ErrorCode,
  type GameState,
  type Point,
  type TeamId,
} from '@renju/core';
import { rankMoves, SimpleEngine } from '@renju/engine';
import { currentSite } from './site.ts';

/** 揭晓停多久再落子 */
const REVEAL_MS = 1_200;
/** 该点的人掉线了，只等这么久 */
const OFFLINE_MS = 5_000;
/** 三选一的假点从分数最高的几个点里挑 */
const FAKE_POOL = 6;

/** 房间给这里用的东西 */
export interface DuoHost {
  game(): GameState | null;
  gameId(): string;
  isOnline(userId: string): boolean;
  /** 还有没有人在线；没人时停下，等有人回来 */
  active(): boolean;
  /** 落子。成功后房间会再叫 next() */
  land(p: Point, duo: DuoMove | undefined): void;
  /** 用 ↩：撤回到本队最近一手 */
  undo(userId: string, team: TeamId): ErrorCode | undefined;
  /** 有变化，发快照 */
  changed(): void;
}

interface Round {
  id: string;
  mode: DuoMode;
  team: TeamId;
  direct: boolean;
  step: DuoStep;
  startedAt: number;
  until: number;
  star: Point | null;
  guess: Point | null;
  fakes: DuoFake[];
  /** 亮出来让 ? 猜的点（已打乱）；空的表示 ★ 没选，由 ? 自己下 */
  options: Point[];
  used: boolean;
}

const shuffle = <T>(list: T[]): T[] => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
};
const xy = (p: Point): Point => ({ x: p.x, y: p.y });

/**
 * 双人成棋的一手：选点（搅局的对手同时放假点）→ 猜 → 揭晓 → 落子。同心点没有「猜」这一步，两人同时点。
 * 没揭晓的点只在这里的内存里；服务器重启后从选点重新开始。
 */
export class DuoFlow {
  private round: Round | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly host: DuoHost;
  private readonly simple = new SimpleEngine({ randomness: 0.3 });

  constructor(host: DuoHost) {
    this.host = host;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.round = null;
  }

  /** 局面变了就开始新的一手；轮到机器人、对局结束、房间里没人时停下 */
  next(): void {
    const g = this.host.game();
    const turn = g?.config.duo ? currentTurn(g) : null;
    if (!g?.config.duo || !turn || g.roster[turn.team].length < 2 || !this.host.active()) return this.stop();
    const id = `${this.host.gameId()}#${g.moves.length}#${g.actions.filter((a) => a.type === 'duoUndo').length}`;
    if (this.round?.id === id) return;
    this.round = { id, mode: g.config.duo, team: turn.team, direct: g.pointers[turn.team] < DUO_DIRECT_MOVES, step: 'pick', startedAt: 0, until: 0, star: null, guess: null, fakes: [], options: [], used: false };
    this.enter('pick', currentSite().duo.pickSeconds * 1000);
  }

  /** 点了一个位置：选点、放假点还是猜点，由现在的步骤和这个人的角色决定 */
  point(userId: string, key: string, x: number, y: number): ErrorCode | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g || key !== this.key(r)) return 'stale';
    const ask = this.askOf(r, g, userId);
    if (!ask) return 'not-your-turn';
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inBoard(x, y, g.board.size)) return 'out-of-board';
    if (!g.board.isEmpty(x, y)) return 'occupied';
    const p = { x, y };
    if (ask === 'star') r.star = p;
    else if (ask === 'fake') {
      if (r.fakes.some((f) => f.by !== userId && samePoint(f, p))) return 'occupied';
      r.fakes = [...r.fakes.filter((f) => f.by !== userId), { ...p, by: userId }];
    } else {
      if (ask === 'guess' && r.step === 'guess' && !r.options.some((o) => samePoint(o, p))) return 'bad-request';
      r.guess = p;
    }
    this.check();
    return undefined;
  }

  power(userId: string, key: string): ErrorCode | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g || key !== this.key(r)) return 'stale';
    if (!this.canPower(r, g, userId)) return 'bad-request';
    if (r.mode === 'sync') return this.host.undo(userId, r.team);
    r.used = true;
    if (r.mode === 'stir') {
      r.guess = r.star;
      this.reveal();
    } else {
      const wrong = shuffle(r.options.filter((o) => !samePoint(o, r.star)))[0];
      r.options = r.options.filter((o) => o !== wrong);
    }
    return undefined;
  }

  /** 这个人看到的这一手。真点只给 ★ 本人，假点在亮出来之前只给对面两个人 */
  view(userId: string): DuoView | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g) return undefined;
    const isStar = g.roster[r.team][0] === userId;
    const isGuess = g.roster[r.team][1] === userId;
    let marks: DuoMark[] = [];
    if (r.step === 'pick') {
      const own = isStar ? r.star : isGuess ? r.guess : null;
      if (own) marks = [{ ...own, kind: isStar ? 'star' : 'q', own: true }];
      else if (teamOfUser(g, userId) === 1 - r.team) marks = r.fakes.map((f) => ({ ...xy(f), kind: 'q', ...(f.by === userId ? { own: true as const } : {}) }));
    } else if (r.step === 'guess') {
      marks = r.options.map((o) => (isStar && samePoint(o, r.star) ? { ...o, kind: 'star', own: true } : { ...o, kind: 'q' }));
    } else {
      const hit = samePoint(r.star, r.guess);
      if (r.star) marks.push({ ...r.star, kind: hit ? 'heart' : 'star' });
      if (r.guess && !hit) marks.push({ ...r.guess, kind: 'q' });
    }
    return {
      key: this.key(r),
      step: r.step,
      team: r.team,
      direct: r.direct,
      until: r.until,
      marks,
      ask: this.askOf(r, g, userId),
      waiting: this.asked(r, g).filter((id) => !this.pointed(r, g, id)),
      canPower: this.canPower(r, g, userId),
    };
  }

  // ---------- 内部 ----------

  private key(r: Round): string {
    return `${r.id}:${r.step}`;
  }

  private askOf(r: Round, g: GameState, userId: string): DuoAsk | null {
    const [star, guess] = g.roster[r.team];
    if (r.step === 'reveal') return null;
    if (r.step === 'guess') return userId !== guess ? null : r.options.length ? 'guess' : 'free';
    if (userId === star) return 'star';
    if (r.direct) return null;
    if (userId === guess) return r.mode === 'sync' ? 'guess' : null;
    return r.mode === 'stir' && g.roster[1 - r.team]!.includes(userId) ? 'fake' : null;
  }

  private asked(r: Round, g: GameState): string[] {
    return [...g.roster[0], ...g.roster[1]].filter((id) => this.askOf(r, g, id));
  }

  private pointed(r: Round, g: GameState, userId: string): boolean {
    const ask = this.askOf(r, g, userId);
    return ask === 'star' ? !!r.star : ask === 'fake' ? r.fakes.some((f) => f.by === userId) : !!r.guess;
  }

  private canPower(r: Round, g: GameState, userId: string): boolean {
    if (r.direct || r.used || !g.roster[r.team].includes(userId)) return false;
    if (!duoStats(g.actions, currentSite().duo.hearts).teams[r.team].power) return false;
    if (r.mode === 'sync') return r.step === 'pick';
    return this.askOf(r, g, userId) === 'guess' && r.options.length > 1;
  }

  private enter(step: DuoStep, ms: number): void {
    const r = this.round!;
    r.step = step;
    r.startedAt = Date.now();
    r.until = r.startedAt + ms;
    this.arm();
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    const r = this.round!;
    const now = Date.now();
    const offline = r.startedAt + OFFLINE_MS;
    const at = r.step !== 'reveal' && now < offline ? Math.min(offline, r.until) : r.until;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.round !== r) return;
      if (!this.host.active()) return this.stop();
      this.check();
      this.host.changed();
    }, Math.max(0, at - now) + 5);
  }

  /** 该点的人都点了（掉线的只等 5 秒），或者到时间了，就往下走 */
  private check(): void {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g) return;
    const now = Date.now();
    if (r.step === 'reveal') return now >= r.until ? this.finish() : this.arm();
    const waiting = this.asked(r, g).some((id) => !this.pointed(r, g, id) && (this.host.isOnline(id) || now < r.startedAt + OFFLINE_MS));
    if (waiting && now < r.until) return this.arm();
    if (r.step === 'guess') {
      // 没猜：随便点一个，不能直接给真点
      if (r.options.length) r.guess ??= r.options[Math.floor(Math.random() * r.options.length)]!;
      return this.reveal();
    }
    if (r.mode === 'sync' && !r.direct) return this.reveal();
    if (!r.star) {
      // ★ 没选：这一手由 ? 自己下
      r.fakes = [];
      return this.enter('guess', currentSite().duo.guessSeconds * 1000);
    }
    if (r.direct) return this.finish();
    if (r.mode === 'pick3') r.fakes = this.systemFakes(g, r.star);
    r.options = [r.star, ...r.fakes].map(xy).filter((p, i, all) => all.findIndex((o) => samePoint(o, p)) === i);
    shuffle(r.options);
    this.enter('guess', currentSite().duo.guessSeconds * 1000);
  }

  /** ★ 没点就没有可揭晓的，直接落子 */
  private reveal(): void {
    if (this.round!.star) this.enter('reveal', REVEAL_MS);
    else this.finish();
  }

  private finish(): void {
    const r = this.round!;
    const g = this.host.game()!;
    this.stop();
    const { team, star, guess, fakes } = r;
    const system = () => this.simple.pick(positionFromMoves(g.config.rule, g.moves))!;
    const point = r.mode === 'sync' && !r.direct ? revealSync({ star, guess }, system).point : (guess ?? star ?? system());
    this.host.land(point, r.direct ? undefined : { team, star, guess, fakes, ...(r.used ? { used: true as const } : {}) });
  }

  private systemFakes(g: GameState, star: Point): DuoFake[] {
    const pool = rankMoves(positionFromMoves(g.config.rule, g.moves)).filter((p) => !samePoint(p, star));
    return shuffle(pool.slice(0, FAKE_POOL)).slice(0, currentSite().duo.fakes).map(xy);
  }
}
