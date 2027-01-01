import { PERSONA_LIMITS, PERSONA_OPENINGS_MAX, STANDARD_OPENING_LABELS, sanitizeAvatar, sanitizeNickname, type Persona, type Point, type RoomView, type ServerMessage, type Stone } from '@renju/core';
import { humanThinkMs, personaMove, readPersonaModel, type PersonaModel } from '@renju/engine';
import type { Store } from '../db.ts';
import type { Conn, Room } from '../room.ts';
import type { RoomManager } from '../rooms.ts';
import { currentSite } from '../site.ts';

/** 模型文件存在数据库 meta 表里，后台上传 */
const MODEL_KEY = 'persona_model';
/** 想棋最少多久 */
const MIN_THINK_MS = 700;
/** 下满这么多手才答应和棋 */
const DRAW_MOVES = 150;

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
  return { id: typeof r.id === 'string' ? r.id : '', nickname, avatar: sanitizeAvatar(r.avatar), level: int('level'), tricky: int('tricky'), pace: int('pace'), attack: int('attack', 0), four: int('four', 1), openings, on: r.on === true };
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

  /** 现在能上场的 */
  spare(): Persona[] {
    return this.model ? this.store.personas.list().filter((p) => p.on && !this.busy.has(p.id)) : [];
  }

  /** 去这个房间下一局，下完离开 */
  send(p: Persona, roomId: string): void {
    this.busy.add(p.id);
    setTimeout(() => {
      const room = this.manager.get(roomId);
      if (room && this.model) new Player(room, p, this.model, () => this.busy.delete(p.id));
      else this.busy.delete(p.id);
    }, between(800, 4_000)).unref();
  }
}

function parseModel(text: string): PersonaModel | null {
  try {
    return readPersonaModel(JSON.parse(text));
  } catch {
    return null;
  }
}

/** 一个分身在一个房间里：看房间广播，轮到自己就想一会儿再下 */
class Player {
  private readonly room: Room;
  private readonly p: Persona;
  private readonly model: PersonaModel;
  private readonly gone: () => void;
  private view: RoomView | null = null;
  /** 正在想的是哪一步、正在回应的是哪个请求 */
  private thinking = '';
  private answering = false;
  private leaving = false;
  private left = false;

  constructor(room: Room, p: Persona, model: PersonaModel, gone: () => void) {
    this.room = room;
    this.p = p;
    this.model = model;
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
      this.after(between(3_000, 12_000), () => {
        this.room.leave(this.p.id);
        this.room.broadcast();
        this.end();
      });
    }
    const ask = view.request;
    if (ask && !this.answering && ask.answerers.includes(this.p.id) && !ask.approved.includes(this.p.id)) {
      this.answering = true;
      this.after(between(1_500, 5_000), () => {
        this.answering = false;
        const kind = this.view?.request?.kind;
        if (!kind) return;
        this.room.answer(this.p.id, kind === 'resign' || (kind === 'draw' && (this.view?.game?.moves.length ?? 0) >= DRAW_MOVES));
        this.room.broadcast();
      });
    }
    const step = this.step(view);
    if (step && step !== this.thinking) {
      this.thinking = step;
      this.think(view, step);
    }
  }

  /** 轮到我的这一步叫什么；没轮到是空 */
  private step({ status, game: g }: RoomView): string {
    if (status !== 'playing' || g?.turn?.userId !== this.p.id) return '';
    return `${g.id}#${g.moves.length}#${JSON.stringify(g.turn.opening ?? '')}`;
  }

  private think(view: RoomView, step: string): void {
    const g = view.game!;
    const turn = g.turn!;
    const chosen = turn.opening ? null : personaMove({ rule: g.config.rule, stones: g.moves.map((m) => ({ x: m.x, y: m.y, stone: m.stone as Stone })), toMove: turn.stone }, this.model, this.p);
    if (!turn.opening && !chosen) return;
    const limit = Math.min(g.config.clock.moveSeconds * 700, g.clock.remaining[turn.team] / 5);
    const ms = humanThinkMs(chosen?.ease ?? 0.4, { ...currentSite().bots.human, paceSeconds: this.p.pace }, limit);
    this.after(Math.max(MIN_THINK_MS, ms), () => this.play(step, chosen?.move ?? null));
  }

  private play(step: string, move: Point | null): void {
    if (!this.view || this.step(this.view) !== step) return;
    const err = move ? this.room.move(this.p.id, move.x, move.y) : this.room.openingStep(this.p.id);
    // 有人在提和时不能落子，等一会儿再下
    if (err === 'request-pending') return this.after(1_000, () => this.play(step, move));
    if (err) console.warn(`房间 ${this.room.id} 分身落子失败：${err}`);
    this.room.broadcast();
  }
}
