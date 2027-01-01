import { PERSONA_LIMITS, PERSONA_OPENINGS_MAX, STANDARD_OPENING_LABELS, beijingMidnight, personaAround, personaLevel, sanitizeAvatar, sanitizeNickname, type GameView, type Persona, type Point, type Position, type RoomView, type ServerMessage, type Stone } from '@renju/core';
import { bookKey, personaLost, personaMove, personaThinkMs, personaWinrate, readPersonaModel, type PersonaModel } from '@renju/engine';
import type { Store } from '../db.ts';
import type { Conn, Room } from '../room.ts';
import type { RoomManager } from '../rooms.ts';
import type { Lesson } from './personaStore.ts';

/** 模型文件存在数据库 meta 表里，后台上传 */
const MODEL_KEY = 'persona_model';
/** 想棋最少多久 */
const MIN_THINK_MS = 700;
/** 前几手记心得 */
const LESSON_PLIES = 14;
/** 下满这么多手才会想到提和 */
const DRAW_MOVES = 80;
/** 按 quit 0–3：看出输定了，这一手就认输的机会 */
const QUIT_CHANCE = [0, 0.2, 0.45, 0.75];
/** 按 soft 0–3：第一次就同意对方悔棋的机会，每多求一次打六折 */
const ALLOW_UNDO = [0.05, 0.35, 0.6, 0.85];
/** 按 soft 0–3：发现自己下错了请求悔棋的机会 */
const ASK_UNDO = [0, 0.15, 0.35, 0.6];
/** 对方一手下来自己胜率掉这么多，算刚才下错了 */
const BLUNDER = 0.3;

const OPENING_NAMES = new Set(STANDARD_OPENING_LABELS.map((o) => o.name));

const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

/** 从后台收到的一个分身；名字不合格返回 null */
export function readPersona(raw: unknown): Persona | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const nickname = sanitizeNickname(r.nickname);
  if (!nickname) return null;
  /** 夹在上下限里；没给或不是数字用 fallback */
  const int = (k: keyof typeof PERSONA_LIMITS, fallback: number = PERSONA_LIMITS[k][0]) => {
    const [lo, hi] = PERSONA_LIMITS[k];
    const v = Math.round(Number(r[k] ?? fallback));
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
  };
  const openings = [...new Set<unknown>(Array.isArray(r.openings) ? r.openings : [])]
    .filter((x): x is string => typeof x === 'string' && OPENING_NAMES.has(x))
    .slice(0, PERSONA_OPENINGS_MAX);
  return { id: typeof r.id === 'string' ? r.id : '', nickname, avatar: sanitizeAvatar(r.avatar), level: int('level'), tricky: int('tricky'), pace: int('pace'), attack: int('attack', 0), four: int('four', 1), openings, soft: int('soft', 1), quit: int('quit', 2), from: int('from', 0), to: int('to', 24), daily: int('daily', 0), cap: int('cap', 0), peak: Math.max(int('level'), int('peak', int('level'))), on: r.on === true };
}

/** 分身：没人时上场，和普通玩家走一样的路进房、下棋、离开 */
export class PersonaService {
  private readonly store: Store;
  private readonly manager: RoomManager;
  private model: PersonaModel | null;
  /** 在下棋的分身 */
  private readonly busy = new Set<string>();

  constructor(store: Store, manager: RoomManager) {
    this.store = store;
    this.manager = manager;
    const saved = store.getMeta(MODEL_KEY);
    this.model = saved ? parseModel(saved) : null;
  }

  get ready(): boolean {
    return this.model !== null;
  }

  /** 换模型文件，里面带的名单（personas）没有同名的就加上；格式不对返回 false，还用原来的 */
  install(raw: unknown): boolean {
    const { personas = [], ...rest } = (raw && typeof raw === 'object' ? raw : {}) as { personas?: unknown };
    const text = JSON.stringify(rest);
    const model = parseModel(text);
    if (!model) return false;
    const known = new Set(this.store.personas.list().map((p) => p.nickname));
    for (const p of (Array.isArray(personas) ? personas : []).map(readPersona)) if (p && !known.has(p.nickname)) this.store.personas.save({ ...p, id: '' });
    this.store.setMeta(MODEL_KEY, text);
    this.model = model;
    return true;
  }

  /** 现在能上场的：没在下、在出没时间里、今天的盘数没下满 */
  spare(): Persona[] {
    const now = Date.now();
    return this.model ? this.store.personas.list().filter((p) => p.on && !this.busy.has(p.id) && personaAround(p, now) && (!p.daily || this.store.personas.gamesSince(p.id, beijingMidnight(now)) < p.daily)) : [];
  }

  /** 去这个房间下一局，下完离开 */
  send(p: Persona, roomId: string): void {
    this.busy.add(p.id);
    setTimeout(() => {
      const room = this.manager.get(roomId);
      if (room && this.model) new Player(room, { ...p, level: this.levelNow(p) }, this.model, this.store.personas, () => this.busy.delete(p.id));
      else this.busy.delete(p.id);
    }, between(800, 4_000)).unref();
  }

  /** 这一盘按几级下：长到两级之间时，按小数的机会挑高的那级 */
  private levelNow(p: Persona): number {
    return Math.floor(personaLevel(p, this.store.getPlayerStats(p.id).total) + Math.random());
  }
}

function parseModel(text: string): PersonaModel | null {
  try {
    return readPersonaModel(JSON.parse(text));
  } catch {
    return null;
  }
}

/** 开局局面的键；规则不同分开记 */
const spotOf = (rule: string, cells: number[]) => {
  const { key, turn } = bookKey(cells, cells.length);
  return { spot: `${rule} ${key}`, turn };
};
const cellsOf = (g: GameView) => g.moves.map((m) => m.y * 15 + m.x);

/** 下完一盘的开局心得：双方前几手都记，赢的那一方的走法以后多下，输的少下 */
export function lessonsOf(g: GameView): Lesson[] {
  const { result } = g;
  if (result?.kind !== 'win') return [];
  const cells = cellsOf(g);
  return g.moves.slice(0, LESSON_PLIES).flatMap((m, i) => {
    if (i < 1) return [];
    const { spot, turn } = spotOf(g.config.rule, cells.slice(0, i));
    return [{ spot, cell: turn(cells[i]!), won: m.team === result.winner }];
  });
}

/** 一个分身在一个房间里：看房间广播，轮到自己就想一会儿再下，也会认输、悔棋、提和 */
class Player {
  private readonly room: Room;
  private readonly p: Persona;
  private readonly model: PersonaModel;
  private readonly store: Store['personas'];
  private readonly gone: () => void;
  private view: RoomView | null = null;
  /** 正在想的是哪一步、正在回应的是哪个请求 */
  private thinking = '';
  private answering = false;
  private leaving = false;
  private left = false;
  /** 对方求过几次悔棋、提过几次和 */
  private begged = 0;
  private offered = 0;
  /** 自己这一盘求过悔棋、提过和没有 */
  private askedUndo = false;
  private askedDraw = false;
  /** 提过认输，队友没答应就不再提 */
  private quitted = false;
  /** 悔掉的那一手，不再下 */
  private avoid: number[] = [];
  /** 这一步想好下哪、什么时候下：想的时候被请求打断，回来接着想，不从头来 */
  private plan: { step: string; move: Point; at: number } | null = null;
  /** 自己上一手前的胜率 */
  private lastWinrate: number | null = null;

  constructor(room: Room, p: Persona, model: PersonaModel, store: Store['personas'], gone: () => void) {
    this.room = room;
    this.p = p;
    this.model = model;
    this.store = store;
    this.gone = gone;
    const conn: Conn = {
      send: (m: ServerMessage) => {
        if (m.t === 'room') this.look(m.room);
        else if (m.t === 'closed') this.end();
      },
      close: () => this.end(),
    };
    if (room.join(p.id, p.nickname, conn, p.avatar)) this.end();
    else room.broadcast();
  }

  private end(): void {
    if (this.left) return;
    this.left = true;
    this.gone();
  }

  private after(ms: number, run: () => void): void {
    setTimeout(() => !this.left && run(), ms).unref();
  }

  private look(view: RoomView): void {
    this.view = view;
    if (!this.leaving && view.match?.stage !== 'gather' && view.match?.stage !== 'play') {
      this.leaving = true;
      if (view.match?.stage === 'over' && view.game) this.store.learn(this.p.id, lessonsOf(view.game));
      this.after(between(3_000, 12_000), () => {
        this.room.leave(this.p.id);
        this.room.broadcast();
        this.end();
      });
    }
    const ask = view.request;
    if (ask && !this.answering && ask.answerers.includes(this.p.id) && !ask.approved.includes(this.p.id)) {
      this.answering = true;
      const yes = ask.kind === 'resign' || (ask.kind === 'undo' ? this.allowUndo() : this.takeDraw(view.game!));
      this.after(Math.min(between(1_500, 5_000), Math.max(300, this.turnLeft(view.game!) * 0.2)), () => {
        this.answering = false;
        this.room.answer(this.p.id, yes);
        this.room.broadcast();
      });
    }
    const step = this.step(view);
    if (step === this.thinking) return;
    this.thinking = step;
    if (step) this.think(view.game!, step);
  }

  /** 轮到我的这一步叫什么；没轮到、有人在请求悔棋或和棋时是空 */
  private step({ status, game: g, request }: RoomView): string {
    if (status !== 'playing' || g?.turn?.userId !== this.p.id || (request && request.kind !== 'resign')) return '';
    return `${g.id}#${cellsOf(g).join()}#${JSON.stringify(g.turn.opening ?? '')}`;
  }

  /** 第一次好说话，越求越不耐烦 */
  private allowUndo(): boolean {
    return Math.random() < ALLOW_UNDO[this.p.soft]! * 0.6 ** this.begged++;
  }

  /** 自己落后，或者下了很久还差不多，就肯和；越提越不肯 */
  private takeDraw(g: GameView): boolean {
    const toMove = g.turn?.stone as Stone | undefined;
    const wr = toMove && g.turn ? personaWinrate(positionOf(g, toMove), this.model) : null;
    const mine = wr === null ? 0.5 : g.turn!.team === this.team(g) ? wr : 1 - wr;
    return g.moves.length >= 20 && mine < 0.25 + g.moves.length / 400 + between(-0.08, 0.08) - 0.12 * this.offered++;
  }

  /** 总时间剩 ms 时这一步最多用多少：不到一分半就下快 */
  private share(ms: number): number {
    return ms / (ms < 90_000 ? 20 : 5);
  }

  /** 现在这一步还剩多少毫秒 */
  private turnLeft(g: GameView): number {
    return g.turn ? Math.min(g.config.clock.moveSeconds * 1000, g.clock.remaining[g.turn.team]) - (Date.now() - g.clock.turnStart) : 0;
  }

  private team(g: GameView): number {
    return g.roster[0].includes(this.p.id) ? 0 : 1;
  }

  private think(g: GameView, step: string): void {
    const turn = g.turn!;
    const limit = Math.max(0, Math.min(this.turnLeft(g) * 0.7, this.share(g.clock.remaining[turn.team])));
    if (turn.opening) return this.after(Math.max(MIN_THINK_MS, personaThinkMs({ kind: 'book', hard: 0.5 }, g.moves.length, this.p.pace, limit)), () => this.act(step, () => this.room.openingStep(this.p.id)));
    if (this.plan?.step === step) return this.carry(step);
    const pos = positionOf(g, turn.stone as Stone);
    const wr = personaWinrate(pos, this.model);
    const lost = this.sees(personaLost(pos));
    const blundered = lost !== null || (wr !== null && this.lastWinrate !== null && this.lastWinrate - wr > BLUNDER);
    this.lastWinrate = wr;
    const hesitate = Math.min(limit, between(2_000, 7_000));
    const mine = g.moves.filter((m) => m.by === this.p.id).at(-1);
    if (blundered && !this.askedUndo && mine && g.undoUsed[turn.team] < g.config.undoLimit && Math.random() < ASK_UNDO[this.p.soft]!) {
      this.askedUndo = true;
      return this.after(hesitate, () =>
        this.act(step, () => {
          this.avoid = [mine.y * 15 + mine.x];
          return this.room.requestUndo(this.p.id);
        }),
      );
    }
    if (lost && !this.quitted && g.moves.length >= 10 && Math.random() < QUIT_CHANCE[this.p.quit]! * (lost === 'now' ? 1 : 0.6)) {
      this.quitted = true;
      return this.after(hesitate, () => this.act(step, () => this.room.resign(this.p.id)));
    }
    if (!this.askedDraw && wr !== null && g.moves.length >= DRAW_MOVES && Math.abs(wr - 0.5) < 0.12 && Math.random() < 0.08) {
      this.askedDraw = true;
      return this.after(hesitate, () => this.act(step, () => this.room.offerDraw(this.p.id)));
    }
    this.pick(pos, step, limit);
  }

  /** 输定了看没看出来：下一手就连五的都看得出，四三这种弱的人常看漏 */
  private sees(lost: 'now' | 'soon' | null): 'now' | 'soon' | null {
    return lost === 'soon' && Math.random() >= this.model.levels[this.p.level - 1]!.guard ? null : lost;
  }

  /** 挑一手，想一会儿再下 */
  private pick(pos: Position, step: string, limit: number): void {
    const { spot, turn } = spotOf(pos.rule, pos.stones.map((s) => s.y * 15 + s.x));
    const known = pos.stones.length < LESSON_PLIES ? new Map(this.store.lessons(this.p.id, spot).map((l) => [l.cell, (l.won + 1) / (l.games + 2) - 0.5])) : null;
    const chosen = personaMove(pos, this.model, { ...this.p, avoid: this.avoid, ...(known?.size ? { lesson: (c: number) => known.get(turn(c)) ?? 0 } : {}) });
    if (!chosen) return;
    this.plan = { step, move: chosen.move, at: Date.now() + Math.max(Math.min(MIN_THINK_MS, limit), personaThinkMs(chosen, pos.stones.length, this.p.pace, limit)) };
    this.carry(step);
  }

  /** 按想好的下 */
  private carry(step: string): void {
    const { move, at } = this.plan!;
    this.after(Math.max(0, at - Date.now()), () =>
      this.act(step, () => {
        this.avoid = [];
        return this.room.move(this.p.id, move.x, move.y);
      }),
    );
  }

  /** 想好了做一件事；局面已经变了就算了，做完还轮到我（没做成，或者认输要等队友点头）就再想 */
  private act(step: string, run: () => ReturnType<Room['move']>): void {
    if (!this.view || this.step(this.view) !== step) return;
    const err = run();
    if (err) console.warn(`房间 ${this.room.id} 分身没下成：${err}`);
    this.room.broadcast();
    this.after(1_000, () => {
      if (!this.view || this.step(this.view) !== step) return;
      this.thinking = '';
      this.look(this.view);
    });
  }
}

const positionOf = (g: GameView, toMove: Stone): Position => ({ rule: g.config.rule, stones: g.moves.map((m) => ({ x: m.x, y: m.y, stone: m.stone as Stone })), toMove });
