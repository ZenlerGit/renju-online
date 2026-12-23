import {
  currentTurn,
  duoDirect,
  duoSeats,
  duoStats,
  inBoard,
  positionFromMoves,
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
import { rankMoves } from '@renju/engine';
import { currentSite } from './site.ts';

/** 揭晓停多久再落子 */
const REVEAL_MS = 1_200;
/** 该点的人掉线了，只等这么久 */
const OFFLINE_MS = 5_000;
/** 机器人的假点从分数最高的几个点里挑 */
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
  /** 猜点超时，判这一队负 */
  timeout(team: TeamId): void;
  /** 有变化，发快照 */
  changed(): void;
}

interface Round {
  id: string;
  mode: DuoMode;
  team: TeamId;
  /** 这一手谁选点、谁猜（队内座位号，中途换人也跟着座位走） */
  seats: readonly [star: number, guess: number];
  direct: boolean;
  step: DuoStep;
  startedAt: number;
  until: number;
  star: Point | null;
  guess: Point | null;
  fakes: DuoFake[];
  /** 放假点的人先点了、还没确定的位置，只给队友看 */
  aims: Map<string, Point>;
  /** 亮出来让 ? 猜的点（已打乱）；空的表示没有点可猜，由 ? 自己下 */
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
 * 搅局的一手：选点（对面真人同时放假点，对面是机器人时在亮出来那一刻放）→ 猜 → 揭晓 → 落子。
 * 没揭晓的点只在这里的内存里；服务器重启后从选点重新开始。
 */
export class DuoFlow {
  private round: Round | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly host: DuoHost;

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
    const id = `${this.host.gameId()}#${g.moves.length}`;
    if (this.round?.id === id) return;
    const moves = g.pointers[turn.team];
    this.round = { id, mode: g.config.duo, team: turn.team, seats: duoSeats(moves), direct: duoDirect(g.config.duo, moves), step: 'pick', startedAt: 0, until: 0, star: null, guess: null, fakes: [], aims: new Map(), options: [], used: false };
    this.enter('pick', this.stepMs(g));
  }

  /** 点了一个位置：选点、放假点还是猜点，由现在的步骤和这个人的角色决定 */
  point(userId: string, key: string, x: number, y: number): ErrorCode | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g || key !== this.key(r)) return 'stale';
    const ask = this.askOf(r, g, userId);
    // 确定了就不能再改
    if (!ask || this.pointed(r, g, userId)) return 'not-your-turn';
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inBoard(x, y, g.board.size)) return 'out-of-board';
    if (!g.board.isEmpty(x, y)) return 'occupied';
    const p = { x, y };
    if (ask === 'star') r.star = p;
    else if (ask === 'fake') {
      r.fakes = [...r.fakes, { ...p, by: userId }];
      r.aims.delete(userId);
    } else {
      if (ask === 'guess' && !r.options.some((o) => samePoint(o, p))) return 'bad-request';
      r.guess = p;
    }
    this.check();
    return undefined;
  }

  /** 放假点的人先点了一个位置，还没确定 */
  aim(userId: string, key: string, x: number, y: number): ErrorCode | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g || key !== this.key(r)) return 'stale';
    if (this.askOf(r, g, userId) !== 'fake' || this.pointed(r, g, userId)) return 'not-your-turn';
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inBoard(x, y, g.board.size)) return 'out-of-board';
    if (!g.board.isEmpty(x, y)) return 'occupied';
    r.aims.set(userId, { x, y });
    return undefined;
  }

  power(userId: string, key: string): ErrorCode | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g || key !== this.key(r)) return 'stale';
    if (!this.canPower(r, g, userId)) return 'bad-request';
    r.used = true;
    // 有真点直接落真点；真点没选就随便下
    if (r.star) {
      r.guess = r.star;
      this.reveal();
    } else {
      r.options = [];
      this.enter('guess', this.stepMs(g));
    }
    return undefined;
  }

  /** 这个人看到的这一手。真点只给放的人，假点在亮出来之前只给对面两个人 */
  view(userId: string): DuoView | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g) return undefined;
    const [starId, guessId] = this.players(r, g);
    const isStar = starId === userId;
    let marks: DuoMark[] = [];
    if (r.step === 'pick') {
      if (isStar) marks = r.star ? [{ ...r.star, kind: 'star', own: true }] : [];
      else if (teamOfUser(g, userId) === 1 - r.team) marks = this.fakeMarks(r, userId);
    } else if (r.step === 'guess') {
      marks = r.options.map((o) => (isStar && samePoint(o, r.star) ? { ...o, kind: 'star', own: true } : { ...o, kind: 'q' }));
    } else {
      const hit = samePoint(r.star, r.guess);
      if (r.star) marks.push({ ...r.star, kind: hit && !r.used ? 'heart' : 'star' });
      if (r.guess && !hit) marks.push({ ...r.guess, kind: 'fake' });
    }
    return {
      key: this.key(r),
      step: r.step,
      team: r.team,
      star: starId,
      guesser: guessId,
      direct: r.direct,
      until: r.until,
      marks,
      ask: this.askOf(r, g, userId),
      waiting: this.asked(r, g).filter((id) => !this.pointed(r, g, id) || !this.knows(r, g, userId, id)),
      canPower: this.canPower(r, g, userId),
    };
  }

  // ---------- 内部 ----------

  /** 每一步的时间：房间设的步时 */
  private stepMs(g: GameState): number {
    return g.config.clock.moveSeconds * 1000;
  }

  /** 这一手放真点的人和猜的人 */
  private players(r: Round, g: GameState): [star: string, guess: string] {
    return [g.roster[r.team][r.seats[0]]!, g.roster[r.team][r.seats[1]]!];
  }

  /** 两个人放的和正在考虑的假点；同一个位置只画一个，确定了的优先 */
  private fakeMarks(r: Round, userId: string): DuoMark[] {
    const own = (by?: string) => (by === userId ? { own: true as const } : {});
    const all: DuoMark[] = [
      ...r.fakes.map((f): DuoMark => ({ ...xy(f), kind: 'fake', ...own(f.by) })),
      ...[...r.aims].filter(([by]) => by !== userId).map(([, p]): DuoMark => ({ ...p, kind: 'fake', soft: true })),
    ];
    return all.filter((m, i) => all.findIndex((o) => samePoint(o, m)) === i);
  }

  /** 2 对 2 选点时，除了自己和一起放假点的队友，看不出别人点没点 */
  private knows(r: Round, g: GameState, viewer: string, id: string): boolean {
    if (r.mode !== 'stir' || r.direct || r.step !== 'pick' || viewer === id) return true;
    const foes = g.roster[1 - r.team]!;
    return foes.includes(viewer) && foes.includes(id);
  }

  private key(r: Round): string {
    return `${r.id}:${r.step}`;
  }

  private askOf(r: Round, g: GameState, userId: string): DuoAsk | null {
    const [star, guess] = this.players(r, g);
    if (r.step === 'reveal') return null;
    if (r.step === 'guess') return userId !== guess ? null : r.options.length ? 'guess' : 'free';
    if (userId === star) return 'star';
    return r.mode === 'stir' && !r.direct && g.roster[1 - r.team]!.includes(userId) ? 'fake' : null;
  }

  private asked(r: Round, g: GameState): string[] {
    return [...g.roster[0], ...g.roster[1]].filter((id) => this.askOf(r, g, id));
  }

  private pointed(r: Round, g: GameState, userId: string): boolean {
    const ask = this.askOf(r, g, userId);
    return ask === 'star' ? !!r.star : ask === 'fake' ? r.fakes.some((f) => f.by === userId) : !!r.guess;
  }

  private canPower(r: Round, g: GameState, userId: string): boolean {
    if (r.used || this.askOf(r, g, userId) !== 'guess') return false;
    return duoStats(g.actions, currentSite().duo.hearts).teams[r.team].power;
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
    // 猜点超时判负，掉线的也给足时间
    const lose = r.step === 'guess';
    const waiting = this.asked(r, g).some((id) => !this.pointed(r, g, id) && (lose || this.host.isOnline(id) || now < r.startedAt + OFFLINE_MS));
    if (waiting && now < r.until) return this.arm();
    if (r.step === 'guess') {
      if (r.guess) return this.reveal();
      this.stop();
      return this.host.timeout(r.team);
    }
    if (r.mode === 'pick3') r.fakes = this.botFakes(g, r.star);
    if (!r.star && !r.fakes.length) {
      // 没有点可猜：这一手由 ? 自己下
      return this.enter('guess', this.stepMs(g));
    }
    if (r.direct) return this.finish();
    r.options = [...(r.star ? [r.star] : []), ...r.fakes].map(xy).filter((p, i, all) => all.findIndex((o) => samePoint(o, p)) === i);
    shuffle(r.options);
    this.enter('guess', this.stepMs(g));
  }

  /** 没有真点也没有亮出过的点，就没有可揭晓的，直接落子 */
  private reveal(): void {
    if (this.round!.star || this.round!.options.length) this.enter('reveal', REVEAL_MS);
    else this.finish();
  }

  private finish(): void {
    const r = this.round!;
    this.stop();
    const { team, star, guess, fakes } = r;
    this.host.land((guess ?? star)!, r.direct ? undefined : { team, star, guess, fakes, ...(r.used ? { used: true as const } : {}) });
  }

  private botFakes(g: GameState, star: Point | null): DuoFake[] {
    const pool = rankMoves(positionFromMoves(g.config.rule, g.moves)).filter((p) => !samePoint(p, star));
    return shuffle(pool.slice(0, FAKE_POOL)).slice(0, currentSite().duo.fakes).map(xy);
  }
}
