import { randomUUID } from 'node:crypto';
import {
  applyAction,
  applyConfigPatch,
  canOfferDraw,
  canRequestUndo,
  clockDeadline,
  createGame,
  currentTurn,
  GameError,
  normalizeConfig,
  otherTeam,
  TEAM_NAMES,
  CHAT_MODE_NAMES,
  FORBIDDEN_NAMES,
  canReadChat,
  CHAT_HISTORY,
  writableChannels,
  type ChatChannel,
  type ChatMessage,
  type ChatRole,
  type GameAction,
  type RequestKind,
  type RequestView,
  replay,
  teamOfUser,
  type ConfigPatch,
  type ErrorCode,
  type GameConfig,
  type GameRecord,
  type GameState,
  type GameView,
  type MemberView,
  type RoomView,
  type Roster,
  type SeatView,
  type ServerMessage,
  type TeamId,
  type OpenRoomSummary,
  botLevelOf,
  botNickname,
  isBotId,
  makeBotId,
  positionFromMoves,
  type BotLevel,
  autoOpeningAction,
  sanitizeOpeningAction,
  type OpeningAction,
  type Point,
  createReview,
  reviewBack,
  reviewEnd,
  reviewForward,
  reviewJump,
  reviewToMain,
  reviewPlay,
  reviewStart,
  type ReviewOp,
  type ReviewState,
  type ReviewView,
  type ReviewAnalysis,
  reviewMoves,
  getRule,
  positionToBoard,
  type RuleId,
  type BalancedOpening,
  botLevelsForRule,
} from '@renju/core';

/** 局面分析：每次算多久、给几个候选、同一房间两次之间至少隔多久 */
/** 全员准备后倒计时多久开局（后台“准备后倒计时”，0 = 立即） */
export function startCountdownMs(): number {
  return currentSite().defaults.startCountdown * 1000;
}
const ANALYZE_MS = 10_000;
const ANALYZE_NBEST = 3;
const ANALYZE_COOLDOWN_MS = 3_000;
/** 一棵复盘树最多保留多少个局面的分析结果 */
const ANALYSES_KEPT = 30;

interface ReviewBoard {
  by: string | null;
  gameNumber: number | null;
  tree: ReviewState;
  /** 复盘的这一局用的规则（决定引擎按有禁手还是无禁手算） */
  rule: RuleId;
  analyses: ReviewAnalysis[];
  lastAnalyzeAt: number;
}
import type { EngineService } from '@renju/engine';
import type { RoomRow, Store } from './db.ts';
import { sharedEngine } from './engine.ts';
import { currentSite, isRuleComboEnabled } from './site.ts';

/** 一个 WebSocket 连接在房间眼里的样子。 */
export interface Conn {
  send(msg: ServerMessage): void;
  close(): void;
}

interface Member {
  userId: string;
  nickname: string;
  conn: Conn | null;
  joinedAt: number;
  offlineSince: number | null;
}

interface GameMeta {
  id: string;
  number: number;
  nicknames: Record<string, string>;
  startedAt: number;
}

interface PendingRequest {
  kind: RequestKind;
  by: string;
  team: TeamId;
  answerers: string[];
  approved: Set<string>;
  rejected: Set<string>;
  expiresAt: number;
}

export const MAX_MEMBERS = 200;
/** 内存里保留的聊天条数（每人按可见性过滤后最多看到最近 CHAT_HISTORY 条） */
const CHAT_BUFFER = 300;
/** 每人发言间隔 */
const CHAT_INTERVAL_MS = 1000;

/** 悔棋、和棋、认输请求的等待时间；到时无人回应视为拒绝 */
export const REQUEST_TIMEOUT_MS = 10_000;
/** 机器人每步至少“想”这么久，免得瞬间落子显得突兀 */
const BOT_MIN_THINK_MS = 600;
/** 掉线的人轮到走、步时快用完时，提前这么久交给机器人托管（留出思考时间） */
const AUTO_RESERVE_MS = 3000;

/** 60 → “1 分钟”，90 → “90 秒” */
function secondsText(s: number): string {
  return s % 60 === 0 ? `${s / 60} 分钟` : `${s} 秒`;
}
/** 机器人回应悔棋、和棋前的停顿 */
const BOT_ANSWER_DELAY_MS = 800;

type Result = ErrorCode | undefined;

export class Room {
  readonly id: string;
  hostId: string;
  config: GameConfig;
  gamesPlayed: number;
  private members = new Map<string, Member>();
  private seats: [(string | null)[], (string | null)[]];
  private ready = new Set<string>();
  /** 被房主请出房间的人：这个房间不能再进 */
  private banned = new Set<string>();
  private game: GameState | null = null;
  private meta: GameMeta | null = null;
  private lastGame: GameView | null = null;
  private request: PendingRequest | null = null;
  /** 复盘棋盘：只在没有对局时存在；新对局开始时清除（分支不保存） */
  private review: ReviewBoard | null = null;
  private chat: ChatMessage[] = [];
  private muted = new Set<string>();
  private lastChatAt = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  /** 全员准备后的开局倒计时：到点时刻；没有倒计时为 null */
  private startAt: number | null = null;
  private startTimer: NodeJS.Timeout | null = null;
  private lastActive = Date.now();
  /** 最近一次真人操作（进房、落子、聊天、入座、改设置、点“我还在”…）；机器人落子不算。闲置解散看它 */
  lastHuman = Date.now();
  /** 从什么时候起没有真人在线（有人在线时为 null）；房间管理器用来判断空房间解散 */
  emptySince: number | null = null;
  /** 已经写进数据库的 lastHuman（隔一分钟以上才写一次） */
  savedHuman = 0;
  /** 闲置解散预告：到这个时间还没人操作就解散；null 表示没在预告 */
  closeAt: number | null = null;
  private readonly store: Store;
  private readonly engine: EngineService;
  /** 机器人正在为哪一手思考（对局 id + 操作序号），避免重复请求 */
  private botThinking: string | null = null;
  /** 对局中机器人托管的真人：passive 掉线后自动托管，manual 自己点的 */
  private auto = new Map<string, { level: BotLevel; kind: 'passive' | 'manual' }>();
  /** 什么时候坐上座位的（缩减人数时先请最后坐下的人回观战席） */
  private sitAt = new Map<string, number>();
  /** 服务器重启后恢复对局的时刻：还没回来的人从这时算掉线 */
  private restoredAt = 0;

  constructor(row: RoomRow, store: Store, latest: GameRecord | null, engine: EngineService = sharedEngine()) {
    this.store = store;
    this.engine = engine;
    this.id = row.id;
    this.hostId = row.hostId;
    this.config = normalizeConfig(row.config);
    this.gamesPlayed = row.gamesPlayed;
    this.seats = [new Array(this.config.teamSizes[0]).fill(null), new Array(this.config.teamSizes[1]).fill(null)];
    this.chat = store.recentChat(row.id, CHAT_BUFFER);
    try {
      this.restore(latest);
    } catch (e) {
      // 记录损坏时不影响整个服务：放弃这局的恢复
      console.error(`房间 ${this.id} 的对局记录无法恢复`, e);
      this.game = null;
      this.meta = null;
      this.lastGame = null;
    }
  }

  private restore(latest: GameRecord | null): void {
    if (latest && !latest.result) {
      // 服务器重启前未结束的一局：恢复局面，玩家回来后继续
      this.game = replay(latest.config, latest.roster, latest.actions, latest.startedAt);
      this.meta = { id: latest.id, number: latest.number, nicknames: latest.nicknames, startedAt: latest.startedAt };
      this.seats = [latest.roster[0].slice(), latest.roster[1].slice()];
      // 停机期间不计时：当前这一步从现在重新开始
      this.game = applyAction(this.game, { type: 'resume', at: Date.now() });
      this.restoredAt = Date.now();
      this.saveGame();
      this.schedule();
    } else if (latest) {
      this.lastGame = this.viewOfRecord(latest);
    }
  }

  get status(): 'waiting' | 'playing' {
    return this.game ? 'playing' : 'waiting';
  }

  get onlineCount(): number {
    let n = 0;
    for (const m of this.members.values()) if (m.conn) n++;
    return n;
  }

  get idleSince(): number {
    return this.onlineCount > 0 ? Date.now() : this.lastActive;
  }

  // ---------- 进出 ----------

  join(userId: string, nickname: string, conn: Conn): Result {
    const existing = this.members.get(userId);
    if (existing) {
      if (existing.conn && existing.conn !== conn) {
        existing.conn.send({ t: 'replaced' });
        existing.conn.close();
      }
      existing.conn = conn;
      existing.offlineSince = null;
      existing.nickname = nickname;
    } else {
      if (this.banned.has(userId)) return 'banned';
      if (this.members.size >= MAX_MEMBERS) return 'room-full';
      this.members.set(userId, { userId, nickname, conn, joinedAt: Date.now(), offlineSince: null });
      this.system(`${nickname} 进入了房间`);
    }
    conn.send({ t: 'chat', messages: this.chatFor(userId), reset: true });
    this.touch();
    // 没人在线时机器人暂停；有人回来就接着下
    this.botTurn();
    return undefined;
  }

  /** 连接断开（关页面、切后台、断网都算）：保留身份，等待回来。 */
  disconnect(userId: string, conn: Conn): void {
    const m = this.members.get(userId);
    if (!m || m.conn !== conn) return;
    m.conn = null;
    m.offlineSince = Date.now();
    // 不在对局中：马上取消准备，免得人不在也开了局
    if (!this.game || teamOfUser(this.game, userId) === null) this.ready.delete(userId);
    else this.schedule(); // 对局中：安排到点托管
    this.touch();
  }

  /** 点了“离开房间”。对局中的玩家不能离开座位，按掉线处理。 */
  leave(userId: string): void {
    const m = this.members.get(userId);
    if (!m) return;
    if (this.game && teamOfUser(this.game, userId) !== null) {
      m.conn = null;
      m.offlineSince = Date.now();
      this.schedule();
    } else {
      this.removeMember(userId);
      this.system(`${m.nickname} 离开了房间`);
    }
    if (this.hostId === userId) this.transferHostAway(userId);
    this.touch();
  }

  /**
   * 定期清理掉线的人（时间在后台“掉线与托管”里配）。返回是否有变化。
   * 不在对局中：座位上的人到 seatSeconds 回观战席；到 leaveSeconds 移出房间。对局中的棋手不动，到时间机器人托管（见 checkAway）。
   */
  sweep(now: number): boolean {
    const away = currentSite().away;
    let changed = false;
    for (const m of [...this.members.values()]) {
      if (m.offlineSince === null) continue;
      const gone = now - m.offlineSince;
      if (gone < away.seatSeconds * 1000) continue;
      if (this.hostId === m.userId) changed = this.transferHostAway(m.userId) || changed;
      if (this.game && teamOfUser(this.game, m.userId) !== null) continue;
      if (this.seatOf(m.userId)) {
        this.freeSeatOf(m.userId);
        this.ready.delete(m.userId);
        this.system(`${m.nickname} 掉线超过 ${secondsText(away.seatSeconds)}，回到了观战席`);
        changed = true;
      }
      if (gone >= away.leaveSeconds * 1000) {
        this.removeMember(m.userId);
        this.system(`${m.nickname} 离开了房间（掉线超过 ${secondsText(away.leaveSeconds)}）`);
        changed = true;
      }
    }
    if (this.checkAway(now)) changed = true;
    if (changed) this.touch();
    return changed;
  }

  /** 这个棋手掉线后什么时候开始托管；不用托管（在线、已托管、本队只有他一人）为 null */
  private awayDueAt(id: string): number | null {
    const g = this.game;
    if (!g || g.result || isBotId(id) || this.auto.has(id)) return null;
    const team = teamOfUser(g, id);
    if (team === null || g.roster[team].length < 2) return null;
    const m = this.members.get(id);
    if (m?.conn) return null;
    const since = m?.offlineSince ?? (this.restoredAt || this.meta?.startedAt || Date.now());
    let due = since + currentSite().away.autoSeconds * 1000;
    // 轮到他走而步时更短：快超时就托管，不等满时间
    const deadline = clockDeadline(g);
    if (deadline && currentTurn(g)?.userId === id) due = Math.min(due, deadline.at - AUTO_RESERVE_MS);
    return due;
  }

  /** 到时间的掉线棋手转为机器人托管。返回是否有变化。 */
  private checkAway(now: number): boolean {
    const g = this.game;
    if (!g || g.result) return false;
    let changed = false;
    for (const id of [...g.roster[0], ...g.roster[1]]) {
      const due = this.awayDueAt(id);
      if (due === null || now < due) continue;
      this.auto.set(id, { level: this.autoLevel(currentSite().away.autoLevel), kind: 'passive' });
      this.system(`${this.nick(id)} 掉线了，机器人开始托管`);
      changed = true;
    }
    if (changed) this.botTurn();
    return changed;
  }

  /** 托管难度：趣味规则只有简易算法的几档，取不超过想要难度的最高一档 */
  private autoLevel(want: BotLevel): BotLevel {
    const ok = botLevelsForRule(this.config.rule);
    if (ok.includes(want)) return want;
    return [...ok].reverse().find((l) => l <= want) ?? ok[0]!;
  }

  /** 对局中自己开 / 关托管。只在本队不止一人时可以。 */
  setAuto(userId: string, on: boolean, premium = false): Result {
    const g = this.game;
    if (!g) return 'not-in-game';
    this.tick(Date.now());
    if (!this.game) return 'game-over';
    const team = teamOfUser(g, userId);
    if (team === null || isBotId(userId)) return 'not-in-game';
    if (!on) {
      if (this.auto.delete(userId)) this.system(`${this.nick(userId)} 取消了托管，自己接着下`);
      this.schedule();
      return undefined;
    }
    const away = currentSite().away;
    if (g.roster[team].length < 2 || !(premium ? away.premium : away.manual)) return 'auto-off';
    this.auto.set(userId, { level: this.autoLevel(premium ? away.premiumLevel : away.manualLevel), kind: 'manual' });
    this.system(`${this.nick(userId)} 开启了${premium ? '高级' : ''}托管`);
    this.botTurn();
    return undefined;
  }

  private removeMember(userId: string): void {
    this.members.delete(userId);
    if (this.review?.by === userId) this.review.by = null;
    this.ready.delete(userId);
    if (!this.game) this.freeSeatOf(userId);
  }

  /** 房主转给：先座位上的在线玩家（甲1、乙1、甲2…），再最早进来的在线观众。没人就不变。 */
  private transferHostAway(fromId: string): boolean {
    const online = (id: string | null | undefined): id is string => !!id && id !== fromId && !!this.members.get(id)?.conn;
    const maxSeats = Math.max(this.seats[0].length, this.seats[1].length);
    for (let i = 0; i < maxSeats; i++) {
      for (const t of [0, 1] as const) {
        const id = this.seats[t][i];
        if (online(id)) {
          this.hostId = id;
          this.persist();
          return true;
        }
      }
    }
    const spectators = [...this.members.values()].filter((m) => online(m.userId)).sort((a, b) => a.joinedAt - b.joinedAt);
    if (spectators[0]) {
      this.hostId = spectators[0].userId;
      this.persist();
      return true;
    }
    return false;
  }

  // ---------- 准备阶段 ----------

  rename(userId: string, nickname: string): Result {
    const m = this.members.get(userId);
    if (!m) return 'bad-request';
    m.nickname = nickname;
    return undefined;
  }

  sit(userId: string, team: TeamId, seat: number): Result {
    if (this.game) return 'in-game';
    if (!this.members.has(userId)) return 'bad-request';
    const row = this.seats[team];
    if (!Number.isInteger(seat) || seat < 0 || seat >= row.length) return 'bad-request';
    if (row[seat] && row[seat] !== userId) return 'seat-taken';
    const moved = row[seat] !== userId;
    this.freeSeatOf(userId);
    row[seat] = userId;
    if (moved) this.sitAt.set(userId, Date.now());
    this.ready.delete(userId);
    if (moved) this.system(`${this.nick(userId)} 坐到了${TEAM_NAMES[team]} ${seat + 1} 号位`);
    if (moved) this.maybeAutoStart();
    return undefined;
  }

  stand(userId: string): Result {
    if (this.game) return 'in-game';
    if (this.seatOf(userId)) this.system(`${this.nick(userId)} 回到了观战席`);
    this.freeSeatOf(userId);
    this.ready.delete(userId);
    return undefined;
  }

  /** 房主在空座位上添加机器人。机器人始终是“已准备”。 */
  addBot(userId: string, team: TeamId, seat: number, level: BotLevel): Result {
    if (userId !== this.hostId) return 'not-host';
    if (this.game) return 'in-game';
    const row = this.seats[team];
    if (!Number.isInteger(seat) || seat < 0 || seat >= row.length) return 'bad-request';
    if (row[seat]) return 'seat-taken';
    const site = currentSite();
    if (!site.bots.levels.includes(level) && !site.minigame.botLevels.includes(level)) return 'bot-level-off';
    // 趣味规则只有简易算法的三档
    if (!botLevelsForRule(this.config.rule).includes(level)) return 'bot-level-off';
    const id = makeBotId(level, randomUUID().slice(0, 8));
    row[seat] = id;
    this.system(`房主在${TEAM_NAMES[team]} ${seat + 1} 号位添加了${botNickname(level)}`);
    this.maybeAutoStart();
    return undefined;
  }

  removeBot(userId: string, team: TeamId, seat: number): Result {
    if (userId !== this.hostId) return 'not-host';
    if (this.game) return 'in-game';
    const id = this.seats[team]?.[seat];
    if (!isBotId(id)) return 'bad-request';
    this.seats[team][seat] = null;
    this.system(`房主移除了${TEAM_NAMES[team]} ${seat + 1} 号位的${this.nick(id!)}`);
    return undefined;
  }

  setReady(userId: string, ready: boolean): Result {
    if (this.game) return 'in-game';
    if (!this.seatOf(userId)) return 'not-seated';
    if (ready) this.ready.add(userId);
    else this.ready.delete(userId);
    return undefined;
  }

  setConfig(userId: string, patch: ConfigPatch): Result {
    if (userId !== this.hostId) return 'not-host';
    // 只改「棋手禁言」：随时可改，不用重新准备；改完所有人重新拿一次聊天记录
    const keys = Object.keys(patch);
    if (keys.length === 1 && keys[0] === 'silencePlayers') {
      const on = patch.silencePlayers === true;
      if (on !== !!this.config.silencePlayers) {
        this.config = { ...this.config, silencePlayers: on };
        this.persist();
        this.system(on ? '房主开启了“对局中棋手禁言”：对局中下棋的人不能发言、看不到聊天' : '房主关闭了“对局中棋手禁言”');
        for (const m of this.members.values()) m.conn?.send({ t: 'chat', messages: this.chatFor(m.userId), reset: true });
      }
      return undefined;
    }
    // 只改聊天模式：对局中也允许（只影响之后发的消息），也不需要大家重新准备
    if (keys.length === 1 && keys[0] === 'chatMode') {
      const next = applyConfigPatch(this.config, patch).chatMode;
      if (next !== this.config.chatMode) {
        this.config = { ...this.config, chatMode: next };
        this.persist();
        this.system(`房主把聊天模式改为“${CHAT_MODE_NAMES[next]}”`);
      }
      return undefined;
    }
    if (this.game) return 'in-game';
    const site = currentSite();
    const patched = applyConfigPatch(this.config, patch);
    // 换成后台停用的规则不行；原来就是停用规则的房间，不换规则时照常改别的设置
    const ruleChanged = patched.rule !== this.config.rule || patched.opening !== this.config.opening;
    if (ruleChanged && !isRuleComboEnabled(patched, site)) return 'rule-disabled';
    patched.teamSizes = [Math.min(patched.teamSizes[0], Math.max(site.options.maxTeamSize, this.config.teamSizes[0])), Math.min(patched.teamSizes[1], Math.max(site.options.maxTeamSize, this.config.teamSizes[1]))];
    if (patched.undoLimit > site.options.maxUndo && patched.undoLimit !== this.config.undoLimit) patched.undoLimit = Math.max(site.options.maxUndo, this.config.undoLimit);
    // 房主在房间里改过设置，就按“全员准备后房主开始”
    this.config = { ...patched, autoStart: false };
    for (const t of [0, 1] as const) this.shrinkSeats(t, this.config.teamSizes[t]);
    this.ready.clear(); // 设置变了，所有人重新确认
    this.persist();
    return undefined;
  }

  start(userId: string): Result {
    if (userId !== this.hostId) return 'not-host';
    if (this.game) return 'in-game';
    const seated = [...this.seats[0], ...this.seats[1]];
    if (seated.some((s) => !s)) return 'not-seated';
    if (seated.some((s) => !isBotId(s) && !this.ready.has(s!))) return 'not-ready';
    return this.begin();
  }

  /** 坐满自动开局：设置里开了、刚坐满、座位上的真人都在线，就直接开始（不用准备） */
  private maybeAutoStart(): void {
    if (!this.config.autoStart || this.game) return;
    if (this.isBalancedConfig() && this.readBalancedPool().length === 0) {
      this.members.get(this.hostId)?.conn?.send({ t: 'notice', text: '平衡开局库为空，暂时无法开始；请联系管理员生成对应规则的开局库' });
      return;
    }
    const seated = [...this.seats[0], ...this.seats[1]];
    if (seated.some((s) => !s)) return;
    if (seated.some((s) => !isBotId(s) && !this.members.get(s!)?.conn)) return;
    this.begin();
  }

  /** 能自动开局：没在对局、座位坐满、至少一个真人，座位上的真人都在线且已准备 */
  private canAutoBegin(): boolean {
    if (this.game) return false;
    const seated = [...this.seats[0], ...this.seats[1]];
    if (seated.some((s) => !s)) return false;
    const humans = seated.filter((s) => !isBotId(s)) as string[];
    return humans.length > 0 && humans.every((id) => this.ready.has(id) && !!this.members.get(id)?.conn) && (!this.isBalancedConfig() || this.readBalancedPool().length > 0);
  }

  private clearCountdown(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    this.startAt = null;
  }

  /** 条件满足就开始 3 秒倒计时，条件不再满足（有人取消准备、起身、掉线）就停 */
  private updateCountdown(): void {
    if (!this.canAutoBegin()) return this.clearCountdown();
    if (this.startTimer) return;
    const ms = startCountdownMs();
    if (ms <= 0) { this.begin(); return; }
    this.startAt = Date.now() + ms;
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      this.startAt = null;
      if (this.canAutoBegin()) this.begin();
      this.broadcast();
    }, ms);
  }

  /**
   * 房主跟着座位走：准备阶段房主不在下棋的座位上、而座位上有在线的真人，就把房主交给座位上的人
   * （甲1、乙1、甲2…），这样加 AI、改设置总在正在下的人手里。座位上没人时房主留在原处。
   */
  private hostFollowSeats(): void {
    if (this.game || this.seatOf(this.hostId)) return;
    const max = Math.max(this.seats[0].length, this.seats[1].length);
    for (let i = 0; i < max; i++) {
      for (const t of [0, 1] as const) {
        const id = this.seats[t][i];
        if (!id || isBotId(id) || !this.members.get(id)?.conn) continue;
        const old = this.hostId;
        this.hostId = id;
        this.persist();
        this.system(`房主交给了 ${this.nick(id)}（${this.nick(old)} 不在座位上）`);
        this.members.get(old)?.conn?.send({ t: "notice", text: `你不在座位上，房主交给了 ${this.nick(id)}，由他加 AI、改设置` });
        return;
      }
    }
  }

  private begin(): Result {
    const pool = this.isBalancedConfig() ? this.readBalancedPool() : [];
    if (this.isBalancedConfig() && pool.length === 0) {
      this.system('平衡开局库为空，请房主先到后台生成对应规则的开局');
      return 'balanced-pool-empty';
    }
    this.clearCountdown();
    const picked = pool.length ? pool[Math.floor(Math.random() * pool.length)]! : null;
    const roster: Roster = [this.seats[0].slice() as string[], this.seats[1].slice() as string[]];
    const nicknames: Record<string, string> = {};
    for (const id of [...roster[0], ...roster[1]]) nicknames[id] = this.nick(id);
    const now = Date.now();
    const firstTeam = picked ? (Math.random() < 0.5 ? 0 : 1) : this.config.firstTeam;
    const config = { ...structuredClone(this.config), firstTeam, ...(picked ? { balancedOpening: { id: picked.id, name: picked.name, blackWinrate: picked.blackWinrate } } : {}) };
    this.auto.clear();
    this.game = createGame(config, roster, now);
    if (picked) {
      try {
        this.game = applyAction(this.game, { type: 'balancedSeed', stones: picked.stones.map(({ x, y }) => ({ x, y })), at: now }, false);
      } catch {
        this.game = null;
        this.system('平衡开局数据不合法，本局未能开始');
        return 'balanced-pool-empty';
      }
    }
    this.meta = { id: randomUUID(), number: this.gamesPlayed + 1, nicknames, startedAt: now };
    this.ready.clear();
    this.review = null; // 新对局开始，复盘自动结束
    this.saveGame();
    this.schedule();
    this.system(`第 ${this.meta.number} 局开始${picked ? ` · ${picked.name}（黑方胜率 ${(picked.blackWinrate * 100).toFixed(1)}%）` : ''}`);
    // 棋手禁言：下棋的人的聊天记录清掉，只剩系统提示
    if (this.config.silencePlayers) for (const m of this.members.values()) m.conn?.send({ t: 'chat', messages: this.chatFor(m.userId), reset: true });
    this.botTurn(); // 机器人执先时直接开始思考
    return undefined;
  }

  private isBalancedConfig(): boolean {
    return this.config.opening === 'balancedFree' || this.config.opening === 'balancedRenju';
  }

  private readBalancedPool(): BalancedOpening[] {
    if (!this.isBalancedConfig()) return [];
    const rule = this.config.opening === 'balancedFree' ? 'freestyle' : 'renju';
    try {
      const raw = this.store.getMeta(`balanced:${rule}`);
      const pool: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(pool)) return [];
      return pool.filter((item): item is BalancedOpening => {
        if (!item || typeof item !== 'object') return false;
        const row = item as Partial<BalancedOpening>;
        if (typeof row.id !== 'string' || typeof row.name !== 'string' || !Array.isArray(row.stones) || row.stones.length < 3 || row.stones.length > 5 || !Number.isFinite(row.blackWinrate)) return false;
        return row.stones.every((p, i) => Number.isInteger(p.x) && p.x >= 0 && p.x < 15 && Number.isInteger(p.y) && p.y >= 0 && p.y < 15 && p.stone === (i % 2 === 0 ? 'black' : 'white'));
      });
    } catch {
      return [];
    }
  }

  // ---------- 复盘 ----------

  /**
   * 复盘操作。没有对局时才能用。复盘位空着（或上面的人掉线）时任何人可以坐上去；房主可以直接换成自己。
   * 第一次坐上去时默认复盘刚结束的一局。
   */
  reviewOp(userId: string, op: ReviewOp): Result {
    if (this.game) return 'in-game';
    if (!this.members.has(userId)) return 'bad-request';
    const rv = this.review;
    const isHost = userId === this.hostId;
    switch (op.op) {
      case 'sit': {
        if (rv?.by === userId) return undefined;
        if (rv?.by && this.members.get(rv.by)?.conn && !isHost) return 'seat-taken';
        if (rv) rv.by = userId;
        else this.review = { by: userId, ...this.reviewOfLatest(), analyses: [], lastAnalyzeAt: 0 };
        this.system(`${this.nick(userId)} 坐上了复盘位`);
        return undefined;
      }
      case 'leave':
        if (rv?.by !== userId) return 'not-reviewer';
        rv.by = null;
        return undefined;
      case 'kick':
        if (!isHost) return 'not-host';
        if (!rv?.by) return 'bad-request';
        this.system(`房主让 ${this.nick(rv.by)} 离开了复盘位`);
        rv.by = null;
        return undefined;
      case 'load': {
        if (rv?.by !== userId) return 'not-reviewer';
        if (op.gameId === null) {
          rv.tree = createReview(null, []);
          rv.gameNumber = null;
          rv.rule = this.config.rule;
          rv.analyses = [];
          return undefined;
        }
        const rec = this.store.listGames(this.id, 200).find((g) => g.id === op.gameId);
        if (!rec) return 'no-game';
        const g = replay(rec.config, rec.roster, rec.actions, rec.startedAt);
        rv.tree = createReview(rec.id, g.moves);
        rv.gameNumber = rec.number;
        rv.rule = rec.config.rule;
        rv.analyses = [];
        return undefined;
      }
      case 'analyze':
        if (rv?.by !== userId) return 'not-reviewer';
        if (!currentSite().bots.analysis) return 'analysis-off';
        return this.analyzeReview(rv);
      default: {
        if (rv?.by !== userId) return 'not-reviewer';
        const t = rv.tree;
        let next: ReviewState | null = t;
        if (op.op === 'play') next = reviewPlay(t, { x: Math.trunc(Number(op.x)), y: Math.trunc(Number(op.y)) });
        else if (op.op === 'back') next = reviewBack(t);
        else if (op.op === 'forward') next = reviewForward(t);
        else if (op.op === 'first') next = reviewStart(t);
        else if (op.op === 'last') next = reviewEnd(t);
        else if (op.op === 'jump') next = reviewJump(t, Math.trunc(Number(op.node)));
        else if (op.op === 'main') next = reviewToMain(t);
        else return 'bad-request';
        if (!next) return 'occupied';
        rv.tree = next;
        return undefined;
      }
    }
  }

  /** 默认复盘刚结束的一局；房间还没下过棋就是空棋盘 */
  private reviewOfLatest(): { gameNumber: number | null; tree: ReviewState; rule: RuleId } {
    const g = this.lastGame;
    return g
      ? { gameNumber: g.number, tree: createReview(g.id, g.moves), rule: g.config.rule }
      : { gameNumber: null, tree: createReview(null, []), rule: this.config.rule };
  }

  /**
   * 局面分析：把复盘棋盘当前局面交给 AI 算约 10 秒，给出最佳点和另外两个候选点的胜率。
   * 本房间同时只算一个；全服排队（见 EngineService.deepAnalyze）。结果随房间快照广播，所有人看到。
   */
  private analyzeReview(rv: ReviewBoard): Result {
    const node = rv.tree.cursor;
    const known = rv.analyses.find((a) => a.node === node);
    if (known && known.status !== 'failed') return undefined;
    if (rv.analyses.some((a) => a.status === 'queued' || a.status === 'running')) return 'analysis-busy';
    const now = Date.now();
    if (now - rv.lastAnalyzeAt < ANALYZE_COOLDOWN_MS) return 'analysis-busy';
    const moves = reviewMoves(rv.tree, node);
    const pos = positionFromMoves(rv.rule, moves);
    const last = moves[moves.length - 1];
    if (last) {
      const board = positionToBoard(pos);
      const color = moves.length % 2 === 1 ? 'black' : 'white';
      const rule = getRule(rv.rule);
      if (rule.isWin(board, last.x, last.y, color) || rule.loses?.(board, last.x, last.y, color)) return 'position-over';
    }
    if (pos.stones.length >= 15 * 15) return 'position-over';
    rv.lastAnalyzeAt = now;
    const entry: ReviewAnalysis = { node, status: 'queued', ahead: 0, startedAt: null, seconds: ANALYZE_MS / 1000, points: [], strong: true };
    rv.analyses = [...rv.analyses.filter((a) => a.node !== node), entry].slice(-ANALYSES_KEPT);
    const tree = rv.tree;
    // 复盘换了一局、或复盘结束后，结果就不要了
    const alive = () => this.review === rv && rv.tree.gameId === tree.gameId && rv.analyses.includes(entry);
    this.engine
      .deepAnalyze(pos, { timeMs: ANALYZE_MS, minTimeMs: 3_000, nbest: ANALYZE_NBEST }, {
        queued: (ahead) => {
          entry.ahead = ahead;
        },
        started: (timeMs) => {
          entry.seconds = Math.round(timeMs / 100) / 10;
          entry.status = 'running';
          entry.ahead = 0;
          entry.startedAt = Date.now();
          if (alive()) this.broadcast();
        },
      })
      .then((a) => {
        entry.status = 'done';
        entry.strong = a.engine !== 'simple';
        entry.points = a.candidates.map((c) => ({ x: c.move.x, y: c.move.y, winrate: c.winrate, mate: c.mate, pv: c.pv.slice(0, 12) }));
      })
      .catch((e) => {
        entry.status = 'failed';
        console.warn(`房间 ${this.id} 局面分析失败`, e instanceof Error ? e.message : e);
      })
      .finally(() => {
        rv.lastAnalyzeAt = Date.now();
        if (alive()) this.broadcast();
      });
    return undefined;
  }

  private reviewView(): ReviewView | null {
    const r = this.review;
    return r && !this.game ? { by: r.by, gameNumber: r.gameNumber, tree: r.tree, analyses: r.analyses } : null;
  }

  // ---------- 对局中 ----------

  /** 开局阶段的操作。和落子一样：请求等待回应期间不能操作。 */
  openingAction(userId: string, action: OpeningAction, auto = false): Result {
    if (!this.game) return 'not-in-game';
    this.tick(Date.now());
    if (!this.game) return 'game-over';
    if (this.request && this.request.kind !== 'resign') return 'request-pending';
    if (!auto) this.backFromAuto(userId);
    return this.act({ type: 'opening', by: userId, action: sanitizeOpeningAction(action), at: Date.now(), ...(auto ? { auto: true as const } : {}) });
  }

  move(userId: string, x: number, y: number, auto = false): Result {
    if (!this.game) return 'not-in-game';
    this.tick(Date.now());
    if (!this.game) return 'game-over';
    // 悔棋、和棋等待回应期间谁都不能落子（时间照走）
    if (this.request && this.request.kind !== 'resign') return 'request-pending';
    if (!auto) this.backFromAuto(userId);
    return this.act({ type: 'move', by: userId, x, y, at: Date.now(), ...(auto ? { auto: true as const } : {}) });
  }

  /** 托管中的人自己下了一手：算他回来了，取消托管 */
  private backFromAuto(userId: string): void {
    const g = this.game;
    if (!g || !this.auto.has(userId) || currentTurn(g)?.userId !== userId) return;
    this.auto.delete(userId);
    this.system(`${this.nick(userId)} 取消了托管，自己接着下`);
  }

  /** 认输：单人队立即生效；多人队需要同队在线队员都同意。 */
  resign(userId: string): Result {
    const team = this.prepareRequest(userId);
    if (typeof team === 'string') return team;
    // 机器人队友视为同意
    const mates = this.game!.roster[team].filter((id) => id !== userId && !isBotId(id) && this.isOnline(id));
    if (mates.length === 0) return this.act({ type: 'resign', by: userId, team, at: Date.now() });
    this.openRequest('resign', userId, team, mates);
    this.notify(`${this.nick(userId)} 提议认输，等待队友同意`, team);
    return undefined;
  }

  /** 请求悔棋：本队回合、还有次数。请求即消耗一次。 */
  requestUndo(userId: string): Result {
    const team = this.prepareRequest(userId);
    if (typeof team === 'string') return team;
    const err = canRequestUndo(this.game!, team);
    if (err) return err;
    this.openRequest('undo', userId, team, this.game!.roster[otherTeam(team)]);
    return undefined;
  }

  /** 提和：只能在本队回合。 */
  offerDraw(userId: string): Result {
    const team = this.prepareRequest(userId);
    if (typeof team === 'string') return team;
    const err = canOfferDraw(this.game!, team);
    if (err) return err;
    this.openRequest('draw', userId, team, this.game!.roster[otherTeam(team)]);
    return undefined;
  }

  /** 回应当前请求。悔棋、和棋：对方任一人同意即成立，全部拒绝或超时即不成立。认输：队友须全部同意，任一人反对即取消。 */
  answer(userId: string, accept: boolean): Result {
    if (this.game) this.tick(Date.now());
    const req = this.request;
    if (!req || !req.answerers.includes(userId)) return 'no-request';
    if (req.kind === 'resign') {
      if (!accept) {
        this.request = null;
        this.notify(`${this.nick(userId)} 不同意认输，对局继续`, req.team);
        this.schedule();
        return undefined;
      }
      req.approved.add(userId);
      if (req.answerers.every((id) => req.approved.has(id) || !this.isOnline(id))) {
        this.request = null;
        return this.act({ type: 'resign', by: req.by, team: req.team, at: Date.now() });
      }
      return undefined;
    }
    if (accept) return this.resolve(true, userId);
    req.rejected.add(userId);
    if (req.answerers.every((id) => req.rejected.has(id) || !this.isOnline(id))) return this.resolve(false, userId);
    return undefined;
  }

  /** 定时检查：超时判负、请求过期。返回是否有变化。 */
  tick(now: number): boolean {
    if (!this.game) return false;
    let changed = this.checkAway(now);
    const deadline = clockDeadline(this.game);
    if (deadline && now >= deadline.at) {
      this.request = null;
      this.act({ type: 'timeout', team: deadline.team, at: deadline.at });
      return true;
    }
    if (this.request && now >= this.request.expiresAt) {
      const req = this.request;
      if (req.kind === 'resign') {
        this.request = null;
        this.notify('队友未回应，认输取消', req.team);
        this.schedule();
      } else {
        this.resolve(false, null);
      }
      changed = true;
    }
    return changed;
  }

  private prepareRequest(userId: string): TeamId | ErrorCode {
    if (!this.game) return 'not-in-game';
    this.tick(Date.now());
    if (!this.game) return 'game-over';
    const team = teamOfUser(this.game, userId);
    if (team === null) return 'not-in-game';
    if (this.request) return 'request-pending';
    return team;
  }

  private openRequest(kind: RequestKind, by: string, team: TeamId, answerers: string[]): void {
    this.request = { kind, by, team, answerers, approved: new Set(), rejected: new Set(), expiresAt: Date.now() + REQUEST_TIMEOUT_MS };
    this.schedule();
    this.botAnswer();
  }

  /** 悔棋、和棋有了结论：写入一条操作（被拒绝的悔棋也要记录，因为消耗次数）。 */
  private resolve(accepted: boolean, answeredBy: string | null): Result {
    const req = this.request!;
    this.request = null;
    if (req.kind === 'resign') return undefined;
    const err = this.act({ type: req.kind, by: req.by, team: req.team, accepted, at: Date.now() });
    if (err) {
      this.schedule();
      return err;
    }
    const what = req.kind === 'undo' ? '悔棋' : '和棋';
    const text = accepted
      ? `${this.nick(req.by)} 请求${what}，${answeredBy ? this.nick(answeredBy) : '对方'} 同意了`
      : answeredBy
        ? `${this.nick(req.by)} 请求${what}，${TEAM_NAMES[otherTeam(req.team)]}拒绝了`
        : `${this.nick(req.by)} 请求${what}，无人回应，视为拒绝`;
    this.notify(text);
    this.system(text);
    return undefined;
  }

  private act(action: GameAction): Result {
    try {
      this.game = applyAction(this.game!, action);
    } catch (e) {
      if (e instanceof GameError) return e.code;
      throw e;
    }
    this.saveGame();
    if (this.game.result) this.endGame();
    else {
      this.schedule();
      this.botTurn();
    }
    this.touch();
    return undefined;
  }

  // ---------- 机器人 ----------

  /** 轮到机器人时向引擎要一步棋。引擎是异步的：结果回来时局面若已变化（悔棋、超时、结束）就作废重来。 */
  private botTurn(): void {
    const g = this.game;
    if (!g || g.result || !this.meta) return;
    const turn = currentTurn(g);
    const level = botLevelOf(turn?.userId) ?? (turn ? this.auto.get(turn.userId)?.level : undefined) ?? null;
    if (!turn || level === null) return;
    const auto = !isBotId(turn.userId);
    // 悔棋、和棋等待回应时不能落子；没人在线时不浪费服务器算力
    if (this.request && this.request.kind !== 'resign') return;
    // 全员掉线、还有人在托管（多人局）就让机器人下完
    if (this.onlineCount === 0 && this.auto.size === 0) return;
    const key = `${this.meta.id}#${g.actions.length}`;
    if (this.botThinking === key) return;
    this.botThinking = key;
    const started = Date.now();
    const deadline = clockDeadline(g);
    // 计时紧时少想一点：最多用剩余时间的四分之一
    const maxTimeMs = deadline ? Math.max(100, (deadline.at - started) / 4) : undefined;
    const pos = positionFromMoves(g.config.rule, g.moves);
    // 开局阶段：机器人按规则自动摆子、不交换、打点、选点（不调用引擎）
    const think: Promise<{ move: Point } | { opening: OpeningAction }> =
      g.opening && turn.opening
        ? Promise.resolve({ opening: autoOpeningAction(g.opening)! })
        : this.engine.botMove(pos, level, maxTimeMs);
    think
      .then(async (res) => {
        const wait = BOT_MIN_THINK_MS - (Date.now() - started);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (this.botThinking !== key) return;
        this.botThinking = null;
        const cur = this.game;
        if (!cur || !this.meta || `${this.meta.id}#${cur.actions.length}` !== key) return this.botTurn();
        if (auto && !this.auto.has(turn.userId)) return; // 想的时候他取消了托管
        const err = 'opening' in res ? this.openingAction(turn.userId, res.opening, auto) : this.move(turn.userId, res.move.x, res.move.y, auto);
        if (err && err !== 'request-pending') console.warn(`房间 ${this.id} 机器人落子失败：${err}`);
        this.broadcast();
      })
      .catch((e) => {
        if (this.botThinking === key) this.botThinking = null;
        console.error(`房间 ${this.id} 机器人思考出错`, e);
      });
  }

  /** 有请求等机器人回应：悔棋同意；和棋按引擎估值，对方不落下风就同意。 */
  private botAnswer(): void {
    const req = this.request;
    if (!req || req.kind === 'resign') return;
    const bots = req.answerers.filter(isBotId);
    if (bots.length === 0) return;
    const decide =
      req.kind === 'undo'
        ? Promise.resolve(true)
        : this.engine
            .analyze(positionFromMoves(this.game!.config.rule, this.game!.moves), { timeMs: 500, nbest: 1 })
            // 提和的一方正轮到走棋，胜率是他的视角；简易 AI 估不准，不同意
            .then((a) => a.engine !== 'simple' && (a.candidates[0]?.winrate ?? 0) >= 0.4)
            .catch(() => false);
    const started = Date.now();
    void decide.then(async (accept) => {
      const wait = BOT_ANSWER_DELAY_MS - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (this.request !== req) return;
      for (const id of bots) {
        if (this.request !== req) break;
        this.answer(id, accept);
      }
      this.broadcast();
    });
  }

  /** 安排下一次检查：行动方超时时刻或请求过期时刻，取较早的。 */
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.game) return;
    const away = [...this.game.roster[0], ...this.game.roster[1]].map((id) => this.awayDueAt(id) ?? undefined);
    const times = [clockDeadline(this.game)?.at, this.request?.expiresAt, ...away].filter((t): t is number => t !== undefined);
    if (times.length === 0) return;
    const delay = Math.max(0, Math.min(...times) - Date.now()) + 5;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.tick(Date.now())) this.broadcast();
      else this.schedule();
    }, delay);
  }

  /** 机器人永远在线 */
  private isOnline(id: string): boolean {
    return isBotId(id) || !!this.members.get(id)?.conn;
  }

  private nick(id: string): string {
    const level = botLevelOf(id);
    if (level !== null) return botNickname(level);
    return this.members.get(id)?.nickname ?? this.meta?.nicknames[id] ?? '?';
  }

  /** 一次性提示。给出 team 时只发给该队队员。 */
  private notify(text: string, team?: TeamId): void {
    const to = team === undefined || !this.game ? null : new Set(this.game.roster[team]);
    for (const m of this.members.values()) if (!to || to.has(m.userId)) m.conn?.send({ t: 'notice', text });
  }

  private endGame(): void {
    this.auto.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.request = null;
    this.lastGame = this.viewOfGame(this.game!, this.meta!);
    const r = this.game!.result!;
    const why = r.kind === 'draw' ? (r.reason === 'agreed' ? '双方同意和棋' : '棋盘下满，和棋') : { five: '连成五子', resign: '对方认输', forbidden: `对方禁手：${r.forbidden ? FORBIDDEN_NAMES[r.forbidden] : ''}`, timeout: '对方超时', 'gave-five': '对方连成五子（反向五子棋）' }[r.reason];
    const endText = r.kind === 'draw' ? `第 ${this.meta!.number} 局结束：${why}` : `第 ${this.meta!.number} 局结束：${TEAM_NAMES[r.winner]}获胜（${why}）`;
    this.gamesPlayed += 1;
    // 再来一局交换先后手；约战房只有第一局坐满自动开局，之后都是全员准备、房主开始
    this.config = { ...this.config, firstTeam: otherTeam(this.config.firstTeam), autoStart: false };
    // 一局结束后保留原来的玩家；掉线离开的人在这时让出座位
    for (const t of [0, 1] as const) {
      this.seats[t] = this.seats[t].map((id) => (id && (this.members.has(id) || isBotId(id)) ? id : null));
    }
    this.game = null;
    this.meta = null;
    this.ready.clear();
    this.persist();
    this.system(endText);
    // 对局结束：队内频道、观众频道公开，所有人重新拿一次聊天记录
    for (const m of this.members.values()) m.conn?.send({ t: 'chat', messages: this.chatFor(m.userId), reset: true });
  }

  // ---------- 房主管理 ----------

  /** 房主把座位上的真人请回观战席（人还在房间里）。对局中不行。 */
  unseat(hostId: string, target: string): Result {
    if (hostId !== this.hostId) return 'not-host';
    if (target === hostId || isBotId(target)) return 'bad-request';
    if (this.game) return 'in-game';
    if (!this.seatOf(target)) return 'not-seated';
    this.freeSeatOf(target);
    this.ready.delete(target);
    this.system(`房主请 ${this.nick(target)} 回到了观战席`);
    this.members.get(target)?.conn?.send({ t: 'notice', text: '房主请你回到了观战席' });
    return undefined;
  }

  kick(hostId: string, target: string): Result {
    if (hostId !== this.hostId) return 'not-host';
    if (target === hostId) return 'bad-request';
    if (this.game && teamOfUser(this.game, target) !== null) return 'in-game'; // 第 4 阶段：掉线超时后可换人
    const m = this.members.get(target);
    if (!m) return 'bad-request';
    m.conn?.send({ t: 'kicked' });
    m.conn?.close();
    this.removeMember(target);
    this.banned.add(target); // 被请出的人这个房间不能再进
    this.system(`房主请 ${m.nickname} 离开了房间`);
    return undefined;
  }

  /** 对局中掉线超过 60 秒的队员，由一位在线观众接替。 */
  substitute(hostId: string, target: string, by: string): Result {
    if (hostId !== this.hostId) return 'not-host';
    if (!this.game) return 'not-in-game';
    this.tick(Date.now());
    if (!this.game) return 'game-over';
    const team = teamOfUser(this.game, target);
    if (team === null) return 'not-in-game';
    if (isBotId(target)) return 'bad-request';
    const m = this.members.get(target);
    if (m?.conn || (m && Date.now() - (m.offlineSince ?? 0) < currentSite().away.autoSeconds * 1000)) return 'not-offline';
    const sub = this.members.get(by);
    if (!sub?.conn || teamOfUser(this.game, by) !== null) return 'bad-request';
    const seat = this.game.roster[team].indexOf(target);
    const err = this.act({ type: 'substitute', team, seat, from: target, to: by, at: Date.now() });
    if (err) return err;
    this.seats[team][seat] = by;
    this.auto.delete(target);
    this.meta!.nicknames[by] = sub.nickname;
    if (this.request && (this.request.by === target || this.request.answerers.includes(target))) {
      // 接替者继承回应资格
      this.request.answerers = this.request.answerers.map((id) => (id === target ? by : id));
      if (this.request.by === target) this.request = null;
    }
    this.saveGame();
    this.schedule();
    this.system(`${sub.nickname} 接替了掉线的 ${this.nick(target)}（${TEAM_NAMES[team]}${seat + 1}号位）`);
    // 接替者加入了队伍：重新发一次聊天记录，让他看到本队之前的讨论
    sub.conn.send({ t: 'chat', messages: this.chatFor(by), reset: true });
    return undefined;
  }

  mute(hostId: string, target: string, muted: boolean): Result {
    if (hostId !== this.hostId) return 'not-host';
    if (target === hostId || !this.members.has(target)) return 'bad-request';
    if (muted) this.muted.add(target);
    else this.muted.delete(target);
    this.system(`${this.nick(target)} 已被房主${muted ? '禁言' : '解除禁言'}`);
    return undefined;
  }

  // ---------- 聊天 ----------

  sendChat(userId: string, channel: ChatChannel, text: string): Result {
    if (!this.members.has(userId)) return 'bad-request';
    if (this.muted.has(userId)) return 'muted';
    const now = Date.now();
    if (now - (this.lastChatAt.get(userId) ?? 0) < CHAT_INTERVAL_MS) return 'rate-limit';
    if (this.playerSilenced(userId)) return 'players-silenced';
    const mode = this.config.chatMode;
    if (!writableChannels(mode, this.roleOf(userId), !!this.game).includes(channel)) return 'bad-channel';
    this.lastChatAt.set(userId, now);
    this.postChat({ channel, userId, nickname: this.nick(userId), text, at: now, gameId: this.meta?.id ?? null, mode });
    return undefined;
  }

  /** 系统消息：所有人可见，灰色显示，与对局一起保存。 */
  private system(text: string): void {
    this.postChat({ channel: 'public', userId: null, nickname: '系统', text, at: Date.now(), gameId: null });
  }

  private postChat(m: Omit<ChatMessage, 'id'>): void {
    const msg = this.store.addChat(this.id, m);
    this.chat.push(msg);
    if (this.chat.length > CHAT_BUFFER) this.chat.splice(0, this.chat.length - CHAT_BUFFER);
    for (const member of this.members.values()) {
      if (member.conn && this.canRead(msg, member.userId)) member.conn.send({ t: 'chat', messages: [msg], reset: false });
    }
  }

  private roleOf(userId: string): ChatRole {
    return (this.game && teamOfUser(this.game, userId)) ?? 'spectator';
  }

  /** 对局中、开了棋手禁言、这个人在这局对局里 */
  private playerSilenced(userId: string): boolean {
    return !!this.game && !!this.config.silencePlayers && teamOfUser(this.game, userId) !== null;
  }

  private canRead(msg: ChatMessage, userId: string): boolean {
    // 棋手禁言：对局中只看系统提示
    if (msg.userId !== null && this.playerSilenced(userId)) return false;
    const mode = this.config.chatMode;
    return canReadChat(msg, mode, this.roleOf(userId), this.meta?.id ?? null);
  }

  private chatFor(userId: string): ChatMessage[] {
    return this.chat.filter((m) => this.canRead(m, userId)).slice(-CHAT_HISTORY);
  }

  transferHost(hostId: string, target: string): Result {
    if (hostId !== this.hostId) return 'not-host';
    if (!this.members.has(target)) return 'bad-request';
    this.hostId = target;
    this.persist();
    return undefined;
  }

  // ---------- 快照 ----------

  broadcast(): void {
    this.hostFollowSeats();
    this.updateCountdown();
    const room = this.view();
    // 认输请求只给本队看：对方和观众收到的快照里没有它
    const r = this.request;
    const hidden = r?.kind === 'resign' ? { ...room, request: null } : room;
    for (const m of this.members.values()) {
      const sees = r?.kind !== 'resign' || (!!this.game && teamOfUser(this.game, m.userId) === r.team);
      m.conn?.send({ t: 'room', room: sees ? room : hidden });
    }
  }

  /** 真人做了操作：闲置计时清零，取消解散预告 */
  markActive(): void {
    this.lastHuman = Date.now();
    this.closeAt = null;
  }

  /** 解散预告：房间里的人会看到倒计时和“我还在”按钮 */
  warnClose(at: number): void {
    this.closeAt = at;
    this.system(`房间很久没人操作了，${Math.max(1, Math.round((at - Date.now()) / 60_000))} 分钟后自动解散；随便操作一下就能保留`);
  }

  /** 解散：通知在线的人，断开连接。房间之后不能再进 */
  dissolve(): void {
    this.clearCountdown();
    for (const m of this.members.values()) {
      m.conn?.send({ t: 'closed' });
      m.conn?.close();
    }
    this.members.clear();
  }

  view(): RoomView {
    const seatView = (id: string | null): SeatView | null => {
      if (!id) return null;
      const level = botLevelOf(id);
      if (level !== null) return { userId: id, nickname: botNickname(level), online: true, offlineSince: null, ready: true, bot: level };
      const m = this.members.get(id);
      return {
        userId: id,
        nickname: m?.nickname ?? this.meta?.nicknames[id] ?? '?',
        online: !!m?.conn,
        offlineSince: m ? m.offlineSince : null,
        ready: this.ready.has(id),
        ...(this.auto.has(id) ? { auto: this.auto.get(id)!.kind } : {}),
      };
    };
    const seatedIds = new Set([...this.seats[0], ...this.seats[1]].filter(Boolean));
    const spectators: MemberView[] = [...this.members.values()]
      .filter((m) => !seatedIds.has(m.userId))
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((m) => ({ userId: m.userId, nickname: m.nickname, online: !!m.conn, offlineSince: m.offlineSince }));
    return {
      id: this.id,
      hostId: this.hostId,
      closeAt: this.closeAt,
      config: this.config,
      seats: [this.seats[0].map(seatView), this.seats[1].map(seatView)],
      spectators,
      status: this.status,
      game: this.game ? this.viewOfGame(this.game, this.meta!) : this.lastGame,
      request: this.requestView(),
      review: this.reviewView(),
      muted: [...this.muted],
      gamesPlayed: this.gamesPlayed,
      startAt: this.startAt,
      now: Date.now(),
    };
  }

  private requestView(): RequestView | null {
    const r = this.request;
    if (!r) return null;
    return { kind: r.kind, by: r.by, team: r.team, answerers: r.answerers, approved: [...r.approved], expiresAt: r.expiresAt };
  }

  summary(): OpenRoomSummary {
    const seated = (t: TeamId) => this.seats[t].filter(Boolean).length;
    const seatedIds = new Set([...this.seats[0], ...this.seats[1]].filter(Boolean));
    let spectators = 0;
    for (const m of this.members.values()) if (m.conn && !seatedIds.has(m.userId)) spectators++;
    return {
      id: this.id,
      status: this.status,
      teamSizes: this.config.teamSizes,
      seated: [seated(0), seated(1)],
      rule: this.config.rule,
      opening: this.config.opening,
      spectators,
    };
  }

  private viewOfGame(g: GameState, meta: GameMeta): GameView {
    return {
      id: meta.id,
      number: meta.number,
      config: g.config,
      roster: g.roster,
      nicknames: meta.nicknames,
      colors: g.colors,
      moves: g.moves,
      turn: currentTurn(g),
      result: g.result,
      startedAt: meta.startedAt,
      clock: { remaining: [g.clock.remaining[0], g.clock.remaining[1]], turnStart: g.clock.turnStart },
      undoUsed: g.undoUsed,
      openingMoves: g.openingMoves,
    };
  }

  private viewOfRecord(r: GameRecord): GameView {
    return this.viewOfGame(replay(r.config, r.roster, r.actions, r.startedAt), {
      id: r.id,
      number: r.number,
      nicknames: r.nicknames,
      startedAt: r.startedAt,
    });
  }

  // ---------- 内部 ----------

  private seatOf(userId: string): { team: TeamId; seat: number } | null {
    for (const t of [0, 1] as const) {
      const i = this.seats[t].indexOf(userId);
      if (i >= 0) return { team: t, seat: i };
    }
    return null;
  }

  /**
   * 改人数：先去掉空座位；还坐不下，先移除机器人，再请最后坐下的人回观战席。
   * 留下的人按原来的先后顺序往前挪。
   */
  private shrinkSeats(t: TeamId, size: number): void {
    let row: (string | null)[] = this.seats[t];
    if (row.slice(size).some(Boolean)) {
      const people = row.filter((id): id is string => !!id);
      while (people.length > size) {
        let idx = people.map((id) => isBotId(id)).lastIndexOf(true);
        if (idx < 0) idx = people.reduce((best, id, i) => ((this.sitAt.get(id) ?? 0) >= (this.sitAt.get(people[best]!) ?? 0) ? i : best), 0);
        const [gone] = people.splice(idx, 1);
        if (isBotId(gone)) this.system(`人数减少，移除了${TEAM_NAMES[t]}的${this.nick(gone!)}`);
        else {
          this.system(`人数减少，${this.nick(gone!)} 回到了观战席`);
          this.members.get(gone!)?.conn?.send({ t: 'notice', text: '房主减少了人数，你回到了观战席' });
        }
      }
      row = people;
    }
    this.seats[t] = Array.from({ length: size }, (_, i) => row[i] ?? null);
  }

  private freeSeatOf(userId: string): void {
    const s = this.seatOf(userId);
    if (s) this.seats[s.team][s.seat] = null;
  }

  private saveGame(): void {
    const g = this.game!;
    this.store.saveGame({
      id: this.meta!.id,
      roomId: this.id,
      number: this.meta!.number,
      config: g.config,
      roster: g.roster,
      nicknames: this.meta!.nicknames,
      actions: [...g.actions],
      result: g.result,
      startedAt: this.meta!.startedAt,
      endedAt: g.result ? Date.now() : null,
    });
  }

  private persist(): void {
    this.store.updateRoom(this.id, { hostId: this.hostId, config: this.config, gamesPlayed: this.gamesPlayed });
  }

  private touch(): void {
    this.lastActive = Date.now();
  }
}
