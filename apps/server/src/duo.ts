import {
  bannedFor,
  canUnban,
  currentTurn,
  duoBans,
  duoSeats,
  duoStats,
  duoWalls,
  inBoard,
  mustBlock,
  samePoint,
  teamOfUser,
  turnsDone,
  type DuoAsk,
  type DuoFake,
  type DuoMark,
  type DuoMode,
  type DuoMove,
  type DuoNoHeart,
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
/** 机器人的干扰点从分数最高的几个点里挑 */
const FAKE_POOL = 6;

/** 房间给这里用的东西 */
export interface DuoHost {
  game(): GameState | null;
  gameId(): string;
  /** 还有没有人在线；没人时停下，等有人回来 */
  active(): boolean;
  /** 落子。成功后房间会再叫 next() */
  land(p: Point, duo: DuoMove): void;
  /** 点错了或没选点：不落子，有点错的位置就变禁点。成功后房间会再叫 next() */
  miss(duo: DuoMove): void;
  /** 用 🛡️ 消除一个禁点 */
  unban(userId: string, team: TeamId, p: Point): void;
  /** 用 🛡️ 去掉一个错的 ? */
  hint(userId: string, team: TeamId, p: Point): void;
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
  step: DuoStep;
  startedAt: number;
  /** 这一步最晚到什么时候 */
  until: number;
  /** 棋盘先遮多久，0 = 不遮 */
  coverMs: number;
  /** 点了「放置」的人，各自想到什么时候 */
  ready: Map<string, number>;
  /** 放弃了，或者到时间没点的人 */
  passed: Set<string>;
  star: Point | null;
  guess: Point | null;
  fakes: DuoFake[];
  /** 放干扰点的人先点了、还没确定的位置，只给队友看 */
  aims: Map<string, Point>;
  /** 亮出来让 ? 猜的点（已打乱） */
  options: Point[];
  /** 太明显，猜中也不加 ♥ */
  plain?: DuoNoHeart;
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
 * 搅局的一手：选好点（对面真人同时放干扰点，对面是机器人时在亮出来那一刻放）→ 猜 → 揭晓 → 猜中落子，点错变禁点。
 * 选点、放干扰点前先遮住棋盘，几秒内没点「放置」就当放弃；没人选好点就跳过猜，直接换对方走。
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
    const id = `${this.host.gameId()}#${turnsDone(g)}`;
    if (this.round?.id === id) return;
    const moves = g.pointers[turn.team];
    this.round = { id, mode: g.config.duo, team: turn.team, seats: duoSeats(moves), step: 'pick', startedAt: 0, until: 0, coverMs: currentSite().duo.readySeconds * 1000, ready: new Map(), passed: new Set(), star: null, guess: null, fakes: [], aims: new Map(), options: [] };
    this.enter('pick', this.round.coverMs + this.stepMs(g));
  }

  /** 棋盘遮着时点了「放置」，从现在起给一个步时；点了「不放置」就是放弃这一步 */
  ready(userId: string, key: string, place: boolean): ErrorCode | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g || key !== this.key(r)) return 'stale';
    if (!this.covered(r, g, userId)) return 'not-your-turn';
    if (place) r.ready.set(userId, Date.now() + this.stepMs(g));
    else r.passed.add(userId);
    this.check();
    return undefined;
  }

  /** 点了一个位置：选好点、放干扰点还是猜点，由现在的步骤和这个人的角色决定 */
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
    if (this.isBanned(r, g, p)) return 'duo-ban';
    if (ask === 'star') r.star = p;
    else if (ask === 'fake') {
      r.fakes = [...r.fakes, { ...p, by: userId }];
      r.aims.delete(userId);
    } else {
      if (!r.options.some((o) => samePoint(o, p))) return 'bad-request';
      r.guess = p;
    }
    this.check();
    return undefined;
  }

  /** 放干扰点的人先点了一个位置，还没确定 */
  aim(userId: string, key: string, x: number, y: number): ErrorCode | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g || key !== this.key(r)) return 'stale';
    if (this.askOf(r, g, userId) !== 'fake' || this.pointed(r, g, userId)) return 'not-your-turn';
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inBoard(x, y, g.board.size)) return 'out-of-board';
    if (!g.board.isEmpty(x, y)) return 'occupied';
    if (this.isBanned(r, g, { x, y })) return 'duo-ban';
    r.aims.set(userId, { x, y });
    return undefined;
  }

  /** 用 🛡️，不占这一手。选点时消除 p 的禁点；猜的时候随机去掉一个错的 ?，不用给 p */
  power(userId: string, key: string, p: Point | null): ErrorCode | undefined {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g || key !== this.key(r)) return 'stale';
    const use = this.powerOf(r, g, userId);
    if (use === 'fake') {
      const wrong = shuffle(r.options.filter((o) => !samePoint(o, r.star)))[0]!;
      r.options = r.options.filter((o) => o !== wrong);
      this.host.hint(userId, r.team, wrong);
      return undefined;
    }
    if (use !== 'ban' || !p || !duoBans(g).some((b) => canUnban(b) && samePoint(b, p))) return 'bad-request';
    this.host.unban(userId, r.team, p);
    return undefined;
  }

  /** 这个人看到的这一手。好点只给选的人，干扰点在亮出来之前只给对面两个人 */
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
      if (r.star) marks.push({ ...r.star, kind: hit ? 'heart' : 'star' });
      if (r.guess && !hit) marks.push({ ...r.guess, kind: 'fake' });
    }
    return {
      key: this.key(r),
      step: r.step,
      team: r.team,
      star: starId,
      guesser: guessId,
      until: this.askOf(r, g, userId) && !this.pointed(r, g, userId) ? this.deadline(r, g, userId) : r.until,
      marks,
      ask: this.askOf(r, g, userId),
      waiting: this.asked(r, g).filter((id) => !this.pointed(r, g, id) || !this.knows(r, g, userId, id)),
      power: this.powerOf(r, g, userId),
      ...(this.covered(r, g, userId) ? { cover: true } : {}),
      ...(r.step === 'pick' && r.passed.has(userId) ? { passed: true } : {}),
      ...(r.step === 'reveal' && r.plain && samePoint(r.star, r.guess) ? { plain: true } : {}),
    };
  }

  // ---------- 内部 ----------

  /** 每一步的时间：房间设的步时 */
  private stepMs(g: GameState): number {
    return g.config.clock.moveSeconds * 1000;
  }

  /** 该这个人选点、放干扰点，还没点「放置」 */
  private covered(r: Round, g: GameState, userId: string): boolean {
    return r.step === 'pick' && r.coverMs > 0 && !!this.askOf(r, g, userId) && !this.pointed(r, g, userId) && !r.ready.has(userId);
  }

  /** 这个人这一步的截止时间 */
  private deadline(r: Round, g: GameState, userId: string): number {
    return r.step !== 'pick' ? r.until : r.ready.get(userId) ?? r.startedAt + (r.coverMs || this.stepMs(g));
  }

  /** 这个点现在不让这一手的一方下 */
  private isBanned(r: Round, g: GameState, p: Point): boolean {
    return bannedFor(g, r.team).some((b) => samePoint(b, p));
  }

  /** 这一手选好点的人和猜的人 */
  private players(r: Round, g: GameState): [star: string, guess: string] {
    return [g.roster[r.team][r.seats[0]]!, g.roster[r.team][r.seats[1]]!];
  }

  /** 两个人放的和正在考虑的干扰点；同一个位置只画一个，确定了的优先 */
  private fakeMarks(r: Round, userId: string): DuoMark[] {
    const own = (by?: string) => (by === userId ? { own: true as const } : {});
    const all: DuoMark[] = [
      ...r.fakes.map((f): DuoMark => ({ ...xy(f), kind: 'fake', ...own(f.by) })),
      ...[...r.aims].filter(([by]) => by !== userId).map(([, p]): DuoMark => ({ ...p, kind: 'fake', soft: true })),
    ];
    return all.filter((m, i) => all.findIndex((o) => samePoint(o, m)) === i);
  }

  /** 2 对 2 选点时，除了自己和一起放干扰点的队友，看不出别人点没点 */
  private knows(r: Round, g: GameState, viewer: string, id: string): boolean {
    if (r.mode !== 'stir' || r.step !== 'pick' || viewer === id) return true;
    const foes = g.roster[1 - r.team]!;
    return foes.includes(viewer) && foes.includes(id);
  }

  private key(r: Round): string {
    return `${r.id}:${r.step}`;
  }

  private askOf(r: Round, g: GameState, userId: string): DuoAsk | null {
    const [star, guess] = this.players(r, g);
    if (r.step === 'reveal') return null;
    if (r.step === 'guess') return userId === guess ? 'guess' : null;
    if (userId === star) return 'star';
    return r.mode === 'stir' && g.roster[1 - r.team]!.includes(userId) ? 'fake' : null;
  }

  private asked(r: Round, g: GameState): string[] {
    return [...g.roster[0], ...g.roster[1]].filter((id) => this.askOf(r, g, id));
  }

  /** 这一步点过了，或者放弃了 */
  private pointed(r: Round, g: GameState, userId: string): boolean {
    const ask = this.askOf(r, g, userId);
    if (r.step === 'pick' && r.passed.has(userId)) return true;
    return ask === 'star' ? !!r.star : ask === 'fake' ? r.fakes.some((f) => f.by === userId) : !!r.guess;
  }

  /** 🛡️ 现在能干什么：自己队选点时两个人都能消除禁点；猜的人猜之前能去掉一个错的 ?，至少留一个 */
  private powerOf(r: Round, g: GameState, userId: string): 'ban' | 'fake' | null {
    const { power, hearts } = currentSite().duo;
    if (teamOfUser(g, userId) !== r.team || !duoStats(g.actions, hearts).teams[r.team].power) return null;
    if (r.step === 'pick') return power !== 'fake' && duoBans(g).some(canUnban) ? 'ban' : null;
    return r.step === 'guess' && power !== 'ban' && userId === this.players(r, g)[1] && r.options.length > 1 ? 'fake' : null;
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
    const g = this.host.game()!;
    const at = Math.min(r.until, ...this.pending(r, g).map((id) => this.deadline(r, g, id)));
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.round !== r) return;
      if (!this.host.active()) return this.stop();
      this.check();
      this.host.changed();
    }, Math.max(0, at - Date.now()) + 5);
  }

  /** 还没点的人 */
  private pending(r: Round, g: GameState): string[] {
    return this.asked(r, g).filter((id) => !this.pointed(r, g, id));
  }

  /** 该点的人都点了，或者各自到时间了，就往下走；没人选好点时不用再等别人，除非要从干扰点里挑一个变禁点 */
  private check(): void {
    const r = this.round;
    const g = this.host.game();
    if (!r || !g) return;
    const now = Date.now();
    if (r.step === 'reveal') return now >= r.until ? this.finish() : this.arm();
    if (r.step === 'guess') {
      if (r.guess) return this.enter('reveal', REVEAL_MS);
      if (now < r.until) return this.arm();
      // 猜点超时判负
      this.stop();
      return this.host.timeout(r.team);
    }
    for (const id of this.pending(r, g)) if (now >= this.deadline(r, g, id)) r.passed.add(id);
    const skip = r.passed.has(this.players(r, g)[0]) && currentSite().duo.noStar === 'skip';
    if (!skip && this.pending(r, g).length) return this.arm();
    if (r.mode === 'pick3') r.fakes = this.botFakes(g, r.star);
    if (!r.star) {
      r.guess = skip || !r.fakes.length ? null : xy(shuffle([...r.fakes])[0]!);
      return this.enter('reveal', REVEAL_MS);
    }
    r.plain = this.plainOf(r, g, r.star);
    r.options = [r.star, ...r.fakes].map(xy).filter((p, i, all) => all.findIndex((o) => samePoint(o, p)) === i);
    shuffle(r.options);
    this.enter('guess', this.stepMs(g));
  }

  /** 好点是不是明摆着的；看哪几种由后台定 */
  private plainOf(r: Round, g: GameState, star: Point): DuoNoHeart | undefined {
    const block = mustBlock(g.board, currentTurn(g)!.stone, bannedFor(g, r.team ? 0 : 1));
    const hit: Record<DuoNoHeart, boolean> = {
      same: r.fakes.some((f) => samePoint(f, star)),
      alone: !r.fakes.length,
      four: block.four.some((p) => samePoint(p, star)),
      three: block.three.some((p) => samePoint(p, star)),
    };
    return currentSite().duo.noHeart.find((k) => hit[k]);
  }

  private finish(): void {
    const r = this.round!;
    this.stop();
    const { team, star, guess, fakes, plain } = r;
    const duo: DuoMove = { team, star, guess, fakes, ...(plain ? { plain } : {}) };
    if (guess && samePoint(star, guess)) this.host.land(guess, duo);
    else this.host.miss(duo);
  }

  private botFakes(g: GameState, star: Point | null): DuoFake[] {
    const shut = [...bannedFor(g, this.round!.team), ...(star ? [star] : [])];
    const pool = rankMoves({ rule: g.config.rule, stones: [...g.moves], toMove: currentTurn(g)!.stone, walls: duoWalls(g) }).filter((p) => !shut.some((s) => samePoint(s, p)));
    return shuffle(pool.slice(0, FAKE_POOL)).slice(0, currentSite().duo.fakes).map(xy);
  }
}
