import { randomUUID } from 'node:crypto';
import { endLine } from './endText.ts';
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
  ROOM_SWITCHES,
  type RoomSwitch,
  otherTeam,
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
  type RoomMatchView,
  type MatchPerson,
  type GameResult,
  type Roster,
  type SeatView,
  type ServerMessage,
  type TeamId,
  type OpenRoomSummary,
  type OnlineRoom,
  type BotJob,
  botLevelOf,
  botNickname,
  DUO_NAMES,
  ruleChoiceOf,
  isBotId,
  lockedEmotes,
  HUMAN_BOT_LEVEL,
  positionFromMoves,
  makeBotId,
  type BotLevel,
  autoOpeningAction,
  bookOpeningAction,
  sanitizeOpeningAction,
  type OpeningAction,
  type OpeningState,
  type Point,
  Board,
  getRule,
  type FreeBoardView,
  type FreeOp,
  type RuleId,
  type Stone,
  type BalancedOpening,
  botLevelsForRule,
  configSummary,
  PROP_KINDS,
  EMOTE_KINDS,
  customEmoteOf,
  customPropOf,
  EMOTES,
  type EmoteKind,
  PROP_INTERVAL_MS,
  formatMinutes,
  type PropKind,
  type VoteView,
  VOTE_COOLDOWN_MS,
  cleanRoomName,
  encodeBoard,
  randomMoves,
  ruleReady,
  activeDuoScheme,
  bannedFor,
  duoBans,
  duoStats,
  duoText,
  duoWalls,
} from '@renju/core';

/** 全员准备后倒计时多久开局（后台“准备后倒计时”，简易模式建的房间看简易模式的；0 = 立即） */
export function startCountdownMs(config: GameConfig): number {
  const site = currentSite();
  return (config.simple ? site.simple.defaults.startCountdown : site.defaults.startCountdown) * 1000;
}

/** 局后自由棋盘：上一局的终局留在棋盘上，座位上的人接着摆。只在内存里，不存数据库。 */
interface FreeBoard {
  gameId: string | null;
  gameNumber: number | null;
  rule: RuleId;
  /** 那一局的实战着法（回到终局时用） */
  game: { x: number; y: number; stone: Stone }[];
  moves: { x: number; y: number; stone: Stone }[];
  rev: number;
  by: string | null;
}
import type { RoomRow, Store } from './db.ts';
import { openingBook } from './openingBook.ts';
import { currentSite, isRuleComboEnabled } from './site.ts';
import { decideHuman, humanThinkMs } from '@renju/engine';
import { sharedEngine } from './engine.ts';
import { DuoFlow } from './duo.ts';
import { DUO_OPENINGS } from './duoOpenings.ts';

/** 一个 WebSocket 连接在房间眼里的样子。 */
export interface Conn {
  send(msg: ServerMessage): void;
  close(): void;
}

interface Member {
  userId: string;
  nickname: string;
  avatar: string;
  /** 用着的头像框，进房时读一次 */
  frame?: string;
  conn: Conn | null;
  joinedAt: number;
  offlineSince: number | null;
  /** 这台设备能跑 Rapfi 网页版（能替机器人算困难、大师） */
  rapfi: boolean;
  /** 这台设备能用多线程 Rapfi */
  multi: boolean;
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

interface PendingVote {
  by: string;
  config: GameConfig;
  voters: string[];
  approved: Set<string>;
  rejected: Set<string>;
  expiresAt: number;
}

/** 非房主提议改规则时能改的项（人数、聊天、房间开关只有房主能改） */
const VOTABLE_KEYS = ['rule', 'opening', 'picks', 'clock', 'undoLimit', 'firstTeam'] as const;

export const MAX_MEMBERS = 200;
/** 内存里保留的聊天条数（每人按可见性过滤后最多看到最近 CHAT_HISTORY 条） */
const CHAT_BUFFER = 300;
/** 每人发言间隔 */
const CHAT_INTERVAL_MS = 1000;

/** 房主开关改动时的系统提示：[打开, 关闭] */
const SWITCH_TEXT: Record<RoomSwitch, [string, string]> = {
  silencePlayers: ['房主开启了“对局中棋手禁言”：对局中下棋的人不能发言、看不到聊天', '房主关闭了“对局中棋手禁言”'],
  noProps: ['房主关闭了本房间的道具', '房主打开了本房间的道具'],
  noEmotes: ['房主关闭了本房间的表情', '房主打开了本房间的表情'],
  noVoice: ['房主关闭了本房间的快捷语语音', '房主打开了本房间的快捷语语音'],
};

/** 悔棋、和棋、认输请求的等待时间；到时无人回应视为拒绝 */
export const REQUEST_TIMEOUT_MS = 10_000;
/** 机器人开始思考前先等一下，让上一手的消息先发出去 */
const BOT_YIELD_MS = 20;
/** 掉线的人轮到走、步时快用完时，提前这么久交给机器人托管（留出思考时间） */
const AUTO_RESERVE_MS = 3000;

/** 60 → “1 分钟”，90 → “90 秒” */
function secondsText(s: number): string {
  return s % 60 === 0 ? `${s / 60} 分钟` : `${s} 秒`;
}
/** 机器人回应悔棋、和棋前的停顿 */
const BOT_ANSWER_DELAY_MS = 800;
/** 机器人的一步同时派给几台设备算（先交回的用） */
const BOT_HELPERS = 3;
/** 派出去的活多给这么久：第一次用要下载、启动引擎 */
const BOT_JOB_GRACE_MS = 15_000;

type Result = ErrorCode | undefined;

/** 替机器人算好的一步；ease 是拟人机器人这手有多显然 */
type BotMove = { move: Point; winrate?: number; ease?: number };

/** 扔道具在聊天里记的那句话 */
const PROP_VERB: Record<PropKind, string> = {
  rose: '给 {to} 送了一支玫瑰 🌹',
  coffee: '给 {to} 倒了一杯卡布奇诺 ☕',
  egg: '朝 {to} 扔了个鸡蛋 🥚',
  tomato: '朝 {to} 扔了个番茄 🍅',
  dog: '朝 {to} 扔了只小汪 🐶',
  peng: '朝 {to} 扔了只凶企鹅 🐧',
  bird: '{to} 头上飞来一只小鸟 🐦',
};

/** 机器人的开局操作：有禁手先按书走（中等及以上严格按书，入门、简单在平衡点里随便挑、偶尔犯错），书里查不到再自动摆 */
function botOpeningAction(s: OpeningState, rule: RuleId, level: BotLevel): OpeningAction {
  const book = openingBook();
  return (book && bookOpeningAction(s, rule, { book, strict: level >= 3 })) || autoOpeningAction(s)!;
}

/** 匹配的一局下完：记结果，算分的返回每人分数变化和打折提示 */
export type MatchDone = (game: { id: string; roster: Roster; result: GameResult; moves: number }) => Pick<RoomMatchView, 'changes' | 'fair'> | undefined;

const matchView = ({ done: _done, ...view }: RoomMatchView & { done: MatchDone }): RoomMatchView => view;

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
  /** 改规则投票 */
  private vote: PendingVote | null = null;
  private voteTimer: NodeJS.Timeout | null = null;
  /** 改规则提议被拒的人：到这个时刻前不能再发 */
  private voteCooldown = new Map<string, number>();
  /** 局后自由棋盘：没有对局时按需从上一局建立；新对局开始时清除 */
  private free: FreeBoard | null = null;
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
  /** 机器人正在为哪一手思考（对局 id + 操作序号），避免重复请求 */
  private botThinking: string | null = null;
  /** 这一局里每个机器人（或托管的人）的引擎已经用了多少毫秒：键是「对局 id|用户 id」，换局时清掉 */
  private botEngineMs = new Map<string, number>();
  /** 派给玩家设备的机器人的一步：sentTo 正在算的人，tried 这一手已经派过的人 */
  private botJob: {
    job: BotJob;
    key: string;
    bot: string;
    sentTo: Set<string>;
    tried: Set<string>;
    timer: NodeJS.Timeout | null;
    done: (r: BotMove) => void;
  } | null = null;
  /** 各设备算机器人棋的速度（每秒步数），挑人时快的优先 */
  private helperSpeed = new Map<string, number>();
  /** 每个机器人（或托管的人）最近一步的胜率，回应提和用 */
  private botWinrate = new Map<string, number>();
  /** 纯 AI 对局（赛博斗蛐蛐）是否已暂停 */
  private aiPaused = false;
  /** 是否已开启赛博斗蛐蛐模式（移除机器人再加满不再弹窗，禁止真人上座） */
  private cyberMode = false;
  /** 纯 AI 对局暂停后退时保存的前进栈 */
  private aiRedo: Point[] = [];
  /** 对局中机器人托管的真人：passive 掉线后自动托管，manual 自己点的 */
  private auto = new Map<string, { level: BotLevel; kind: 'passive' | 'manual' }>();
  /** 什么时候坐上座位的（缩减人数时先请最后坐下的人回观战席） */
  private sitAt = new Map<string, number>();
  /** 服务器重启后恢复对局的时刻：还没回来的人从这时算掉线 */
  private restoredAt = 0;
  /** 搅局正在走的这一手 */
  private readonly duo: DuoFlow;
  /** 匹配配出来的这一局 */
  private match: (RoomMatchView & { done: MatchDone }) | null = null;
  private matchTimer: NodeJS.Timeout | null = null;

  constructor(row: RoomRow, store: Store, latest: GameRecord | null) {
    this.store = store;
    this.duo = new DuoFlow({
      game: () => this.game,
      gameId: () => this.meta?.id ?? '',
      active: () => this.onlineCount > 0,
      land: (p, duo) => this.actDuo((by, at) => ({ type: 'move', by, x: p.x, y: p.y, at, duo })),
      miss: (duo) => this.actDuo((by, at) => ({ type: 'duoMiss', by, duo, at })),
      unban: (by, team, p) => { if (!this.act({ type: 'duoUnban', by, team, x: p.x, y: p.y, at: Date.now(), next: true })) this.duoNotice('opening', team); },
      hint: (by, team, p) => { if (!this.act({ type: 'duoHint', by, team, x: p.x, y: p.y, at: Date.now() })) this.duoNotice('hint', team); },
      timeout: (team) => void this.act({ type: 'duoTimeout', team, at: Date.now() }),
      changed: () => this.broadcast(),
    });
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

  join(userId: string, nickname: string, conn: Conn, avatar = '', rapfi = false, multi = false): Result {
    const existing = this.members.get(userId);
    if (existing) {
      existing.rapfi = rapfi;
      existing.multi = multi;
      if (existing.conn && existing.conn !== conn) {
        existing.conn.send({ t: 'replaced' });
        existing.conn.close();
      }
      existing.conn = conn;
      existing.offlineSince = null;
      existing.nickname = nickname;
      existing.avatar = avatar;
      existing.frame = this.frameOf(userId);
    } else {
      if (this.banned.has(userId)) return 'banned';
      if (this.members.size >= MAX_MEMBERS) return 'room-full';
      this.members.set(userId, { userId, nickname, avatar, frame: this.frameOf(userId), conn, joinedAt: Date.now(), offlineSince: null, rapfi, multi });
      this.system(`${nickname} 进入了房间`);
    }
    // 房主首次进房时把默认房间名固化为「房主名+的房间」，后续除非手动改名，否则不随座位/换房主变化
    if (userId === this.hostId && !this.config.name && nickname) {
      this.config = { ...this.config, name: `${nickname}的房间` };
      this.store.updateRoom(this.id, { hostId: this.hostId, config: this.config, gamesPlayed: this.gamesPlayed });
    }
    if (this.match?.stage === 'gather' && this.seatOf(userId)) this.ready.add(userId);
    conn.send({ t: 'chat', messages: this.chatFor(userId), reset: true });
    this.touch();
    // 没人在线时机器人暂停；有人回来就接着下（派过的活没人接时，派给新来的人；他重连前接的活重新派）
    this.botTurn();
    this.helperGone(userId);
    this.dispatchBotJob();
    return undefined;
  }

  /** 连接断开（关页面、切后台、断网都算）：保留身份，等待回来。 */
  disconnect(userId: string, conn: Conn): void {
    const m = this.members.get(userId);
    if (!m || m.conn !== conn) return;
    m.conn = null;
    m.offlineSince = Date.now();
    this.helperGone(userId);
    // 匹配等人到齐：座位先留着，过了截止时刻才算没来
    if (this.match?.stage === 'gather') {
      if (Date.now() >= this.match.until) this.matchAbsent();
      return this.touch();
    }
    // 不在对局中：没准备就立刻退回观战席，免得占着座位；已准备则先取消准备，等 sweep 到点再回观战席
    if (!this.game || teamOfUser(this.game, userId) === null) {
      const wasReady = this.ready.delete(userId);
      if (!wasReady && this.seatOf(userId)) {
        this.freeSeatOf(userId);
        this.system(`${m.nickname} 掉线了，已回到观战席`);
      }
    } else this.schedule(); // 对局中：安排到点托管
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
    if (this.match?.stage === 'gather') this.matchAbsent();
    this.touch();
  }

  // ---------- 匹配 ----------

  /**
   * 匹配配好的一局：每个人占好座、算准备好，都连上来就自动开局。
   * 到 joinMs 还没到齐就算有人没来。下完一局 done 记结果，之后就是普通房间。
   */
  seatMatch(teams: [MatchPerson[], MatchPerson[]], opt: { joinMs: number; done: MatchDone }): void {
    const now = Date.now();
    const seats = ([0, 1] as const).flatMap((t) => teams[t].map((p, i) => ({ t, i, p })));
    const ranks: Record<string, string> = {};
    for (const { t, i, p } of seats) {
      this.members.set(p.userId, { userId: p.userId, nickname: p.nickname, avatar: p.avatar ?? '', conn: null, joinedAt: now, offlineSince: now, rapfi: false, multi: false });
      this.seats[t][i] = p.userId;
      this.ready.add(p.userId);
      if (p.rank) ranks[p.userId] = p.rank;
    }
    this.match = { stage: 'gather', ranks, until: now + opt.joinMs, done: opt.done };
    this.matchTimer = setTimeout(() => {
      // 都到了、正在倒计时开局的不管
      if (this.match?.stage !== 'gather' || this.canAutoBegin()) return;
      this.matchAbsent();
      this.broadcast();
    }, opt.joinMs);
  }

  /** 匹配的局开始前和对局中，座位、规则、机器人都不能动 */
  get matchLocked(): boolean {
    return this.match?.stage === 'gather' || this.match?.stage === 'play';
  }

  /** 这个人有没下完的匹配局在这里 */
  matchHolds(userId: string): boolean {
    return this.matchLocked && !!this.seatOf(userId);
  }

  /** 分身在开局阶段走一步：和机器人一样按开局库 */
  openingStep(userId: string): Result {
    const g = this.game;
    return g?.opening ? this.openingAction(userId, botOpeningAction(g.opening, g.config.rule, 3)) : 'bad-request';
  }

  /** 有人没来：没来的让出座位，来了的留在普通房间里 */
  private matchAbsent(): void {
    if (this.matchTimer) clearTimeout(this.matchTimer);
    this.match = { ...this.match!, stage: 'absent' };
    this.clearCountdown();
    this.ready.clear();
    for (const m of [...this.members.values()]) {
      if (m.conn) continue;
      this.removeMember(m.userId);
      if (this.hostId === m.userId) this.transferHostAway(m.userId);
    }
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
    // 搅局：没点的步骤到时间由系统处理，不托管
    if (!g || g.result || g.config.duo || isBotId(id) || this.auto.has(id)) return null;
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

  /** 步时不限的对局和搅局：这一队的真人都掉线了，到这个时刻判负；不用判负为 null */
  private loseDueAt(team: TeamId): number | null {
    const g = this.game;
    if (!g || g.result || (g.config.clock.moveSeconds !== 0 && !g.config.duo)) return null;
    const humans = g.roster[team].filter((id) => !isBotId(id));
    if (!humans.length) return null;
    let last = 0;
    for (const id of humans) {
      const m = this.members.get(id);
      if (m?.conn) return null;
      last = Math.max(last, m?.offlineSince ?? (this.restoredAt || this.meta?.startedAt || Date.now()));
    }
    return last + currentSite().away.unlimitedLoseSeconds * 1000;
  }

  /** 到时间的掉线棋手转为机器人托管；步时不限的对局里一队真人都掉线太久就判负。返回是否有变化。 */
  private checkAway(now: number): boolean {
    const g = this.game;
    if (!g || g.result) return false;
    for (const t of [0, 1] as const) {
      const due = this.loseDueAt(t);
      if (due === null || now < due) continue;
      this.request = null;
      this.system(`${this.side(t)}掉线超过 ${secondsText(currentSite().away.unlimitedLoseSeconds)}，判负`);
      this.act({ type: 'away', team: t, at: now });
      return true;
    }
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

  /** 托管难度：有的趣味规则没有困难、大师，取不超过想要难度的最高一档 */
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
    if (g.config.duo || g.roster[team].length < 2 || !(premium ? away.premium : away.manual)) return 'auto-off';
    this.auto.set(userId, { level: this.autoLevel(premium ? away.premiumLevel : away.manualLevel), kind: 'manual' });
    this.system(`${this.nick(userId)} 开启了${premium ? '高级' : ''}托管`);
    this.botTurn();
    return undefined;
  }

  private removeMember(userId: string): void {
    this.members.delete(userId);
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

  rename(userId: string, nickname: string, avatar?: string): Result {
    const m = this.members.get(userId);
    if (!m) return 'bad-request';
    m.nickname = nickname;
    if (avatar !== undefined) m.avatar = avatar;
    return undefined;
  }

  sit(userId: string, team: TeamId, seat: number): Result {
    if (this.game) return 'in-game';
    if (this.cyberMode) return 'cyber-mode';
    if (!this.members.has(userId)) return 'bad-request';
    const row = this.seats[team];
    if (!Number.isInteger(seat) || seat < 0 || seat >= row.length) return 'bad-request';
    if (row[seat] && row[seat] !== userId) return 'seat-taken';
    // 打机器人时对面不能坐人
    if (this.config.duo === 'pick3' && team === 1) return 'bad-request';
    const moved = row[seat] !== userId;
    this.freeSeatOf(userId);
    row[seat] = userId;
    if (moved) this.sitAt.set(userId, Date.now());
    this.ready.delete(userId);
    this.captainFirst(team);
    if (moved) this.system(`${this.nick(userId)} 坐到了${this.side(team)} ${row.indexOf(userId) + 1} 号位`);
    return undefined;
  }

  stand(userId: string): Result {
    if (this.game) return 'in-game';
    if (this.seatOf(userId)) this.system(`${this.nick(userId)} 回到了观战席`);
    this.freeSeatOf(userId);
    this.ready.delete(userId);
    return undefined;
  }

  /** 房主在空座位上添加机器人。机器人始终是“已准备”。拟人的不在可选难度里，玩家加不了，留给匹配调用 */
  addBot(userId: string, team: TeamId, seat: number, level: BotLevel): Result {
    if (!this.canManage(userId, team)) return 'not-host';
    if (this.game) return 'in-game';
    if (level === HUMAN_BOT_LEVEL) {
      if (!getRule(this.config.rule).strongEngine) return 'bot-level-off';
    } else {
      const site = currentSite();
      if (!site.bots.levels.includes(level) && !site.minigame.botLevels.includes(level)) return 'bot-level-off';
      // 有的趣味规则只有前三档
      if (!botLevelsForRule(this.config.rule).includes(level)) return 'bot-level-off';
    }
    if (this.config.duo) return this.setDuoBot(userId, team, level);
    const row = this.seats[team];
    if (!Number.isInteger(seat) || seat < 0 || seat >= row.length) return 'bad-request';
    if (row[seat]) return 'seat-taken';
    const id = makeBotId(level, randomUUID().slice(0, 8));
    row[seat] = id;
    this.system(`${this.members.has(userId) ? `${this.nick(userId)} 在` : ''}${this.side(team)} ${seat + 1} 号位添加了${botNickname(level)}`);
    this.captainFirst(team);
    return undefined;
  }

  removeBot(userId: string, team: TeamId, seat: number): Result {
    if (!this.canManage(userId, team)) return 'not-host';
    if (this.game) return 'in-game';
    const id = this.seats[team]?.[seat];
    if (!isBotId(id)) return 'bad-request';
    // 搅局移走机器人就是换回 2 对 2
    if (this.config.duo) return this.setConfig(userId, { duo: 'stir' });
    this.seats[team][seat] = null;
    this.system(`${this.nick(userId)} 移除了${this.side(team)} ${seat + 1} 号位的${this.nick(id!)}`);
    return undefined;
  }

  /** 搅局：对面换成这个难度的机器人；2 对 2 时加机器人就是换成打机器人 */
  private setDuoBot(userId: string, team: TeamId, level: BotLevel): Result {
    if (userId !== this.hostId) return 'not-host';
    if (team !== 1) return 'bad-request';
    if (this.config.duo !== 'pick3') {
      const patched = this.patchedConfig({ duo: 'pick3' });
      if (typeof patched === 'string') return patched;
      this.applyRules(patched, '房主修改了规则');
    }
    this.seats[1] = [makeBotId(level, randomUUID().slice(0, 8))];
    this.ready.clear();
    this.persist();
    this.system(`对面是${botNickname(level)}`);
    return undefined;
  }

  /** 搅局：把座位摆成这个模式要的样子。换成打机器人时，原来坐对面的人挪到自己人这边的空位。 */
  arrangeDuo(): void {
    const mode = this.config.duo;
    if (!mode) return;
    const human = (id: string | null) => (id && !isBotId(id) ? id : null);
    const mine = [this.seats[0][0] ?? null, this.seats[0][1] ?? null].map(human);
    for (const id of this.seats[0].slice(2)) if (human(id)) this.system(`${this.nick(id!)} 回到了观战席`);
    const foes = this.seats[1].slice(0, 2).map(human);
    if (mode === 'pick3') {
      for (const id of foes) {
        const free = mine.indexOf(null);
        if (id && free >= 0) mine[free] = id;
        else if (id) this.system(`${this.nick(id)} 回到了观战席`);
      }
      const level = botLevelsForRule('freestyle').find((l) => currentSite().bots.levels.includes(l)) ?? 1;
      const bot = this.seats[1].find((id) => isBotId(id)) ?? makeBotId(level, randomUUID().slice(0, 8));
      this.seats = [mine, [bot]];
    } else this.seats = [mine, [foes[0] ?? null, foes[1] ?? null]];
    this.persist();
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
    // 只改房间开关（棋手禁言、关道具 / 表情 / 语音）：随时可改，不用重新准备
    const keys = Object.keys(patch);
    if (keys.length && keys.every((k) => (ROOM_SWITCHES as readonly string[]).includes(k))) {
      let changed = false;
      for (const k of keys as RoomSwitch[]) {
        const on = patch[k] === true;
        if (on === !!this.config[k]) continue;
        // 搅局固定禁言，不然队友能直接说选了哪
        if (this.config.duo && k === 'silencePlayers') return 'bad-request';
        this.config = { ...this.config, [k]: on };
        changed = true;
        this.system(SWITCH_TEXT[k][on ? 0 : 1]);
        // 棋手禁言：改完所有人重新拿一次聊天记录
        if (k === 'silencePlayers') for (const m of this.members.values()) m.conn?.send({ t: 'chat', messages: this.chatFor(m.userId), reset: true });
      }
      if (changed) {
        this.persist();
        this.broadcast();
      }
      return undefined;
    }
    // 只改房间名：随时可改，不用重新准备
    if (keys.length === 1 && keys[0] === 'name') {
      const name = cleanRoomName(patch.name);
      if (name !== (this.config.name ?? '')) {
        this.config = { ...this.config, name };
        this.persist();
        this.system(name ? `房主把房间名改为“${name}”` : '房主清空了房间名');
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
    const patched = this.patchedConfig(patch);
    if (typeof patched === 'string') return patched;
    if (this.vote) this.endVote(null, '房主直接修改了规则，投票取消');
    this.applyRules(patched, '房主修改了规则');
    return undefined;
  }

  /** 合并、校验一次规则修改；不改动房间 */
  private patchedConfig(patch: ConfigPatch): GameConfig | ErrorCode {
    const site = currentSite();
    const patched = applyConfigPatch(this.config, patch);
    if (patched.duo) return patched.duo === this.config.duo || site.duo.modes.includes(patched.duo) ? patched : 'rule-disabled';
    // 换成后台停用的规则不行；原来就是停用规则的房间，不换规则时照常改别的设置
    const ruleChanged = patched.rule !== this.config.rule || patched.opening !== this.config.opening;
    if (ruleChanged && !isRuleComboEnabled(patched, site)) return 'rule-disabled';
    patched.teamSizes = [Math.min(patched.teamSizes[0], Math.max(site.options.maxTeamSize, this.config.teamSizes[0])), Math.min(patched.teamSizes[1], Math.max(site.options.maxTeamSize, this.config.teamSizes[1]))];
    if (patched.undoLimit > site.options.maxUndo && patched.undoLimit !== this.config.undoLimit) patched.undoLimit = Math.max(site.options.maxUndo, this.config.undoLimit);
    return patched;
  }

  /** 规则生效：所有人重新准备 */
  private applyRules(next: GameConfig, lead: string): void {
    // 在房间里改过设置，就按“全员准备后房主开始”
    this.config = { ...next, autoStart: false };
    if (this.config.duo) this.arrangeDuo();
    else for (const t of [0, 1] as const) this.shrinkSeats(t, this.config.teamSizes[t]);
    this.ready.clear(); // 设置变了，所有人重新确认
    this.clearCountdown();
    this.persist();
    this.system(`${lead}：${this.rulesText(this.config)}，大家重新准备`);
  }

  private rulesText(c: GameConfig): string {
    return `${c.teamSizes[0]}v${c.teamSizes[1]} · ${configSummary(c)} · 步时 ${c.clock.moveSeconds ? formatMinutes(c.clock.moveSeconds) : '不限'}`;
  }

  // ---------- 改规则投票 ----------

  /**
   * 座位上的人提议改规则（房主直接改，等同 setConfig）。不能改人数。
   * 座位上的真人投票，机器人默认同意；房主在座时他一票定，不在座时他看横幅也能直接定。
   */
  propose(userId: string, patch: ConfigPatch): Result {
    if (userId === this.hostId) return this.setConfig(userId, patch);
    if (this.game) return 'in-game';
    if (!this.seatOf(userId)) return 'not-seated';
    if (this.vote) return 'request-pending';
    if (this.startAt !== null) return 'counting-down';
    if ((this.voteCooldown.get(userId) ?? 0) > Date.now()) return 'vote-cooldown';
    const ts = patch.teamSizes;
    if (Array.isArray(ts) && (ts[0] !== this.config.teamSizes[0] || ts[1] !== this.config.teamSizes[1])) return 'not-host';
    const picked: ConfigPatch = {};
    for (const k of VOTABLE_KEYS) if (patch[k] !== undefined) (picked as Record<string, unknown>)[k] = patch[k];
    const next = this.patchedConfig(picked);
    if (typeof next === 'string') return next;
    if (VOTABLE_KEYS.every((k) => JSON.stringify(next[k]) === JSON.stringify(this.config[k]))) return 'no-change';
    const voters = [...this.seats[0], ...this.seats[1]].filter((id): id is string => !!id && !isBotId(id));
    this.vote = { by: userId, config: next, voters, approved: new Set([userId]), rejected: new Set(), expiresAt: Date.now() + (this.config.simple ? currentSite().simple.defaults.voteSeconds : currentSite().defaults.voteSeconds) * 1000 };
    this.system(`${this.nick(userId)} 提议改为 ${this.rulesText(next)}，等大家同意`);
    this.checkVote();
    if (this.vote) {
      this.voteTimer = setTimeout(() => {
        this.voteTimer = null;
        this.checkVote();
        this.broadcast();
      }, this.vote.expiresAt - Date.now() + 5);
    }
    return undefined;
  }

  /** 投票。房主（在不在座都一样）同意直接通过、拒绝直接否决；其他人一票反对即作废 */
  castVote(userId: string, accept: boolean): Result {
    const v = this.vote;
    if (!v) return 'no-vote';
    if (userId === this.hostId) {
      if (accept) this.endVote(true, `房主 ${this.nick(userId)} 同意了`);
      else this.rejectVote(userId);
      return undefined;
    }
    if (!v.voters.includes(userId) || !this.seatOf(userId)) return 'no-vote';
    if (!accept) {
      this.rejectVote(userId);
      return undefined;
    }
    v.approved.add(userId);
    this.checkVote();
    return undefined;
  }

  /**
   * 投票有没有结论：发起人离座或掉线就取消；离座、掉线的人不再算票；剩下的都同意就通过；到时间还没齐算拒绝。
   * 每次广播前都查一遍。
   */
  private checkVote(): void {
    const v = this.vote;
    if (!v) return;
    if (this.game) return this.endVote(null, '对局开始了，改规则投票取消');
    if (!this.seatOf(v.by) || !this.isOnline(v.by)) return this.endVote(null, `${this.nick(v.by)} 离开了座位，改规则投票取消`);
    const live = v.voters.filter((id) => this.seatOf(id) && this.isOnline(id));
    if (live.every((id) => v.approved.has(id))) return this.endVote(true, '座位上的人都同意了');
    if (Date.now() >= v.expiresAt) this.rejectVote(null);
  }

  /** 一人拒绝（或超时）：作废，告诉发起人；发起人冷却一段时间 */
  private rejectVote(by: string | null): void {
    const v = this.vote!;
    if (by) v.rejected.add(by);
    this.voteCooldown.set(v.by, Date.now() + VOTE_COOLDOWN_MS);
    const why = by ? `${by === this.hostId ? '房主 ' : ''}${this.nick(by)} 不同意` : '有人没有回应，视为不同意';
    this.members.get(v.by)?.conn?.send({ t: 'notice', text: `改规则没通过：${why}` });
    this.endVote(false, why);
  }

  /** 结束投票：true 通过（规则生效）、false 被拒、null 取消 */
  private endVote(passed: boolean | null, why: string): void {
    const v = this.vote;
    if (!v) return;
    this.vote = null;
    if (this.voteTimer) clearTimeout(this.voteTimer);
    this.voteTimer = null;
    if (passed === null) return this.system(why);
    if (!passed) return this.system(`${this.nick(v.by)} 的改规则提议没通过：${why}`);
    // 只换投票能改的项；人数、房间开关按现在的
    const next = { ...this.config };
    for (const k of VOTABLE_KEYS) (next as Record<string, unknown>)[k] = structuredClone(v.config[k]);
    this.applyRules(next, `改规则投票通过（${why}）`);
  }

  private voteView(): VoteView | null {
    const v = this.vote;
    if (!v) return null;
    return { by: v.by, config: v.config, voters: v.voters, approved: [...v.approved], rejected: [...v.rejected], hostSeated: !!this.seatOf(this.hostId), expiresAt: v.expiresAt };
  }

  start(userId: string): Result {
    if (userId !== this.hostId) return 'not-host';
    if (this.game) return 'in-game';
    const seated = [...this.seats[0], ...this.seats[1]];
    if (seated.some((s) => !s)) return 'not-seated';
    if (seated.some((s) => !isBotId(s) && !this.ready.has(s!))) return 'not-ready';
    return this.begin();
  }

  /** 能自动开局：没在对局、座位坐满、至少一个真人，座位上的真人都在线且已准备（全是机器人需房主手动点「开始」） */
  private canAutoBegin(): boolean {
    if (this.game || this.vote) return false;
    const seated = [...this.seats[0], ...this.seats[1]];
    if (seated.some((s) => !s)) return false;
    const humans = seated.filter((s) => !isBotId(s)) as string[];
    return humans.length > 0 && humans.every((id) => this.ready.has(id) && !!this.members.get(id)?.conn) && ruleReady({ ...currentSite(), balancedCounts: undefined }, this.config) && (!randomMoves(this.config.opening) || this.balancedPool(randomMoves(this.config.opening)).length > 0);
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
    const ms = startCountdownMs(this.config);
    if (ms <= 0) { this.begin(); return; }
    this.startAt = Date.now() + ms;
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      this.startAt = null;
      if (this.canAutoBegin()) this.begin();
      this.broadcast();
    }, ms);
  }

  private begin(): Result {
    const moves = randomMoves(this.config.opening);
    const pool = moves ? this.balancedPool(moves) : [];
    if (moves && pool.length === 0) {
      this.system(`平衡开局库里没有 ${moves} 手的开局，请管理员先到后台生成`);
      return 'balanced-pool-empty';
    }
    const edgePoints = this.config.opening === 'edge' ? currentSite().edgePoints[this.config.rule === 'renju' ? 'renju' : 'freestyle'] : [];
    if (this.config.opening === 'edge' && edgePoints.length === 0) {
      this.system('后台还没标边角开局能下的点');
      return 'balanced-pool-empty';
    }
    this.clearCountdown();
    if (this.matchTimer) clearTimeout(this.matchTimer);
    this.match = this.match?.stage === 'gather' ? { ...this.match, stage: 'play' } : null;
    if (this.vote) this.endVote(null, '对局开始了，改规则投票取消');
    const picked = pool.length ? pool[Math.floor(Math.random() * pool.length)]! : null;
    const roster: Roster = [this.seats[0].slice() as string[], this.seats[1].slice() as string[]];
    const nicknames: Record<string, string> = {};
    for (const id of [...roster[0], ...roster[1]]) nicknames[id] = this.nick(id);
    const now = Date.now();
    const firstTeam = picked ? (Math.random() < 0.5 ? 0 : 1) : this.config.firstTeam;
    const config = { ...structuredClone(this.config), firstTeam, ...(picked ? { balancedOpening: { id: picked.id, name: picked.name, blackWinrate: picked.blackWinrate } } : {}), ...(edgePoints.length ? { edgePoints: edgePoints.map((p) => ({ x: p.x, y: p.y })) } : {}), ...(this.config.duo ? { duoBan: this.duoBan() } : {}) };
    this.auto.clear();
    this.aiPaused = false;
    this.aiRedo = [];
    this.game = createGame(config, roster, now);
    const seed = picked ? picked.stones.map(({ x, y }) => ({ x, y })) : null;
    if (seed) {
      try {
        this.game = applyAction(this.game, { type: 'balancedSeed', stones: seed, at: now }, false);
      } catch {
        this.game = null;
        this.system('平衡开局数据不合法，本局未能开始');
        return 'balanced-pool-empty';
      }
    }
    this.meta = { id: randomUUID(), number: this.gamesPlayed + 1, nicknames, startedAt: now };
    this.ready.clear();
    this.free = null; // 新对局开始，局后摆的棋清掉
    this.saveGame();
    this.schedule();
    this.system(`第 ${this.meta.number} 局开始${picked ? ` · ${picked.name}（黑方胜率 ${(picked.blackWinrate * 100).toFixed(1)}%）` : ''}`);
    // 棋手禁言：下棋的人的聊天记录清掉，只剩系统提示
    if (this.config.silencePlayers) for (const m of this.members.values()) m.conn?.send({ t: 'chat', messages: this.chatFor(m.userId), reset: true });
    this.botTurn(); // 机器人执先时直接开始思考
    return undefined;
  }

  /** 后台现在用的禁点方案，抄进这一局 */
  private duoBan(): GameConfig['duoBan'] {
    const { name, who, rounds } = activeDuoScheme(currentSite().duo);
    return { scheme: name, who, rounds };
  }

  /** 后台生成的平衡开局库里 moves 手的开局；搅局在库是空的时候用内置的一批 */
  private balancedPool(moves: number): BalancedOpening[] {
    const pool = this.readBalancedPool(moves);
    return pool.length || !this.config.duo ? pool : DUO_OPENINGS.filter((x) => x.stones.length === moves);
  }

  /** 平衡开局库里 moves 手的开局（库按房间规则分无禁、有禁） */
  private readBalancedPool(moves: number): BalancedOpening[] {
    const rule = this.config.rule === 'renju' ? 'renju' : 'freestyle';
    try {
      const raw = this.store.getMeta(`balanced:${rule}`);
      const pool: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(pool)) return [];
      return pool.filter((item): item is BalancedOpening => {
        if (!item || typeof item !== 'object') return false;
        const row = item as Partial<BalancedOpening>;
        if (typeof row.id !== 'string' || typeof row.name !== 'string' || !Array.isArray(row.stones) || row.stones.length !== moves || !Number.isFinite(row.blackWinrate)) return false;
        return row.stones.every((p, i) => Number.isInteger(p.x) && p.x >= 0 && p.x < 15 && Number.isInteger(p.y) && p.y >= 0 && p.y < 15 && p.stone === (i % 2 === 0 ? 'black' : 'white'));
      });
    } catch {
      return [];
    }
  }

  // ---------- 局后摆棋 ----------

  /** 自由棋盘：没有就从上一局的终局建立（房间还没下过棋就是空棋盘） */
  private freeBoard(): FreeBoard {
    if (this.free) return this.free;
    const g = this.lastGame;
    const game = g ? g.moves.map((m) => ({ x: m.x, y: m.y, stone: m.stone })) : [];
    this.free = { gameId: g?.id ?? null, gameNumber: g?.number ?? null, rule: g?.config.rule ?? this.config.rule, game, moves: game.slice(), rev: 0, by: null };
    return this.free;
  }

  /**
   * 局后摆棋。只在没有对局时、只有座位上的真人能操作。
   * rev 是操作的人看到的版本号：和当前版本不一样，说明别人先动了，这次丢掉（返回 stale）。
   * 所以几个人同时点，只有最先到的一个算数，不会叠加。
   */
  freeOp(userId: string, op: FreeOp, rev: number): Result {
    if (this.game) return 'in-game';
    if (!this.seatOf(userId)) return 'not-seated';
    const fb = this.freeBoard();
    if (rev !== fb.rev) return 'stale';
    switch (op.op) {
      case 'play': {
        const x = Math.trunc(Number(op.x));
        const y = Math.trunc(Number(op.y));
        if (!(x >= 0 && x < 15 && y >= 0 && y < 15)) return 'out-of-board';
        if (fb.moves.some((m) => m.x === x && m.y === y)) return 'occupied';
        if (fb.moves.length >= 15 * 15) return 'position-over';
        // 已经连成五（或反向五子棋里已经输了）就不能再往下摆
        const last = fb.moves[fb.moves.length - 1];
        if (last) {
          const board = new Board();
          for (const m of fb.moves) board.place(m.x, m.y, m.stone);
          const rule = getRule(fb.rule);
          if (rule.isWin(board, last.x, last.y, last.stone) || rule.loses?.(board, last.x, last.y, last.stone)) return 'position-over';
        }
        const stone: Stone = last ? (last.stone === 'black' ? 'white' : 'black') : 'black';
        fb.moves = [...fb.moves, { x, y, stone }];
        break;
      }
      case 'back':
        if (!fb.moves.length) return 'undo-empty';
        fb.moves = fb.moves.slice(0, -1);
        break;
      case 'reset':
        fb.moves = fb.game.slice();
        break;
      default:
        return 'bad-request';
    }
    fb.rev += 1;
    fb.by = userId;
    return undefined;
  }

  private freeView(): FreeBoardView | null {
    if (this.game) return null;
    const fb = this.freeBoard();
    let kept = 0;
    while (kept < fb.moves.length && kept < fb.game.length && fb.moves[kept]!.x === fb.game[kept]!.x && fb.moves[kept]!.y === fb.game[kept]!.y) kept++;
    return { gameId: fb.gameId, gameNumber: fb.gameNumber, gameMoves: fb.game.length, moves: fb.moves, kept, rev: fb.rev, by: fb.by };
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
    // 搅局的真人一方只能走 duoPoint
    if (this.game.config.duo && !isBotId(userId)) return 'bad-request';
    if (!auto) this.backFromAuto(userId);
    return this.act({ type: 'move', by: userId, x, y, at: Date.now(), ...(auto ? { auto: true as const } : {}) });
  }

  duoPoint(userId: string, key: string, x: number, y: number): Result {
    if (!this.game) return 'not-in-game';
    this.tick(Date.now());
    return this.game ? this.duo.point(userId, key, x, y) : 'game-over';
  }

  duoReady(userId: string, key: string, place: boolean): Result {
    if (!this.game) return 'not-in-game';
    this.tick(Date.now());
    return this.game ? this.duo.ready(userId, key, place) : 'game-over';
  }

  duoAim(userId: string, key: string, x: number, y: number): Result {
    if (!this.game) return 'not-in-game';
    this.tick(Date.now());
    return this.game ? this.duo.aim(userId, key, x, y) : 'game-over';
  }

  duoPower(userId: string, key: string, p: { x: number; y: number } | null): Result {
    if (!this.game) return 'not-in-game';
    this.tick(Date.now());
    return this.game ? this.duo.power(userId, key, p) : 'game-over';
  }

  /** 有人用了 🛡️，告诉房间里所有人 */
  private duoNotice(key: 'opening' | 'hint', team: TeamId): void {
    this.notify(duoText(currentSite().duo.texts, key, this.game!.colors[team]));
  }

  /** 搅局的一手揭晓了：记成落子，或者点错没落子 */
  private actDuo(make: (by: string, at: number) => GameAction): void {
    this.tick(Date.now());
    const turn = this.game && currentTurn(this.game);
    if (!turn) return;
    const err = this.act(make(turn.userId, Date.now()));
    if (err) console.warn(`房间 ${this.id} 搅局走子失败：${err}`);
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

  /** 请求悔棋：任意回合、还有次数；撤回到本队最近一手。请求即消耗一次。 */
  requestUndo(userId: string): Result {
    const team = this.prepareRequest(userId);
    if (typeof team === 'string') return team;
    const err = canRequestUndo(this.game!, team);
    if (err) return err;
    this.openRequest('undo', userId, team, this.game!.roster[otherTeam(team)]);
    return undefined;
  }

  /** 提和：任意回合。 */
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
    if (!this.game || this.game.result) return changed;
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
        ? `${this.nick(req.by)} 请求${what}，${this.side(otherTeam(req.team))}拒绝了`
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

  /** 是否为纯 AI 对局（赛博斗蛐蛐） */
  private isAllBotGame(): boolean {
    if (!this.game) return false;
    return [...this.game.roster[0], ...this.game.roster[1]].every(isBotId);
  }

  /** 房主控制赛博斗蛐蛐模式与纯 AI 对局：开启/退出赛博模式 / 暂停 / 继续 / 停止 / 后退 / 前进 / 暂停时自己摆子 */
  aiControl(userId: string, op: 'pause' | 'resume' | 'stop' | 'back' | 'forward' | 'play' | 'enterCyber' | 'exitCyber', x?: number, y?: number): Result {
    if (userId !== this.hostId) return 'not-host';
    if (op === 'enterCyber') {
      if (this.config.duo) return 'bad-request';
      if (!this.cyberMode) {
        this.cyberMode = true;
        this.system('房主开启了赛博斗蛐蛐模式');
      }
      return undefined;
    }
    if (op === 'exitCyber') {
      if (this.game) return 'in-game';
      for (const t of [0, 1] as const) {
        const row = this.seats[t];
        for (let i = 0; i < row.length; i++) {
          if (row[i] && isBotId(row[i]!)) row[i] = null;
        }
      }
      this.cyberMode = false;
      this.system('房主退出了赛博斗蛐蛐模式，已清空机器人座位');
      return undefined;
    }
    const g = this.game;
    if (!g || !this.isAllBotGame()) return 'not-in-game';
    const now = Date.now();
    if (op === 'pause') {
      if (!this.aiPaused) {
        this.aiPaused = true;
        this.botThinking = null;
        this.aiRedo = [];
        if (this.timer) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        this.system('房主暂停了赛博斗蛐蛐，可前进/后退或点击棋盘摆棋');
      }
      return undefined;
    }
    if (op === 'resume') {
      if (this.aiPaused) {
        this.aiPaused = false;
        this.aiRedo = [];
        this.game = applyAction(g, { type: 'resume', at: now }, false);
        this.saveGame();
        this.schedule();
        this.system('房主继续了赛博斗蛐蛐');
        this.botTurn();
      }
      return undefined;
    }
    if (op === 'stop') {
      this.aiPaused = false;
      this.aiRedo = [];
      this.botThinking = null;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.game = { ...g, result: { kind: 'draw', reason: 'agreed' } };
      this.saveGame();
      this.system('房主停止了赛博斗蛐蛐');
      this.endGame();
      return undefined;
    }
    if (!this.aiPaused) return 'bad-request';
    if (op === 'back') {
      if (g.moves.length === 0) return 'undo-empty';
      const last = g.moves[g.moves.length - 1]!;
      this.aiRedo.push({ x: last.x, y: last.y });
      const board = g.board.clone();
      board.remove(last.x, last.y);
      const pointers: [number, number] = [g.pointers[0], g.pointers[1]];
      pointers[last.team] = Math.max(0, pointers[last.team] - 1);
      const actions = g.actions.slice();
      for (let i = actions.length - 1; i >= 0; i--) {
        if (actions[i]!.type === 'move') {
          actions.splice(i, 1);
          break;
        }
      }
      this.game = {
        ...g,
        board,
        moves: g.moves.slice(0, -1),
        pointers,
        actions,
        clock: { remaining: g.clock.remaining, turnStart: now },
        result: null,
      };
      this.saveGame();
      return undefined;
    }
    if (op === 'forward') {
      const next = this.aiRedo.pop();
      if (!next) return 'bad-request';
      const turn = currentTurn(g);
      if (!turn) return 'game-over';
      try {
        this.game = applyAction(g, { type: 'move', x: next.x, y: next.y, by: turn.userId, at: now }, false);
        this.saveGame();
        return undefined;
      } catch (e) {
        this.aiRedo.push(next);
        return (e as { code?: Result })?.code ?? 'bad-request';
      }
    }
    if (op === 'play') {
      if (typeof x !== 'number' || typeof y !== 'number') return 'bad-request';
      const turn = currentTurn(g);
      if (!turn) return 'game-over';
      try {
        this.game = applyAction(g, { type: 'move', x, y, by: turn.userId, at: now }, false);
        this.aiRedo = [];
        this.saveGame();
        return undefined;
      } catch (e) {
        return (e as { code?: Result })?.code ?? 'bad-request';
      }
    }
    return 'bad-request';
  }

  /** 轮到机器人时向引擎要一步棋（搅局轮到真人一方时开始新的一手）。引擎是异步的：结果回来时局面若已变化（悔棋、超时、结束）就作废重来。 */
  private botTurn(): void {
    this.duo.next();
    const g = this.game;
    if (!g || g.result || !this.meta) return;
    if (this.isAllBotGame() && this.aiPaused) return;
    const turn = currentTurn(g);
    const level = botLevelOf(turn?.userId) ?? (turn ? this.auto.get(turn.userId)?.level : undefined) ?? null;
    if (!turn || level === null) return;
    const auto = !isBotId(turn.userId);
    // 悔棋、和棋等待回应时不能落子；没人在线时没人能替机器人算，等有人回来
    if (this.request && this.request.kind !== 'resign') return;
    if (this.onlineCount === 0) return;
    const key = `${this.meta.id}#${g.actions.length}`;
    if (this.botThinking === key) return;
    this.botThinking = key;
    const started = Date.now();
    const deadline = clockDeadline(g);
    // 计时紧时少想一点：最多用剩余时间的四分之一
    const maxTimeMs = deadline ? Math.max(100, (deadline.at - started) / 4) : undefined;
    // 普通无限制开局（有禁/无禁）：黑 1 天元；白 2 贴着黑 1 随机；黑 3 随机轮换后台启用的 26 个标准开局与自定义开局，不总下最强开局；第 4 手起才用引擎算
    let openingBookMove: Point | null = null;
    if (
      !g.opening &&
      g.config.opening === 'none' &&
      (g.config.rule === 'renju' || g.config.rule === 'freestyle') &&
      ((turn.stone === 'black' && g.moves.length < 3) || (turn.stone === 'white' && g.moves.length === 1))
    ) {
      openingBookMove = this.pickRandomBotOpeningMove(g.moves);
    }
    // 开局阶段：有禁手按漱星阁开局知识库交换、打点、选点，书里没有的按规则自动摆（不调用引擎）
    // 先让出事件循环：刚才那一手（真人或上一个机器人）的广播先发出去，再开始算。
    // 简易 AI 是同步计算的，不让开的话要等机器人算完，大家才看到上一手。
    const think: Promise<BotMove | { opening: OpeningAction }> = new Promise<void>((r) => setTimeout(r, BOT_YIELD_MS)).then((): Promise<BotMove> | BotMove | { opening: OpeningAction } =>
      openingBookMove
        ? { move: openingBookMove }
        : g.opening && turn.opening
          ? { opening: botOpeningAction(g.opening, g.config.rule, level) }
          : this.askEngine(key, turn.userId, { id: randomUUID(), rule: g.config.rule, moves: g.moves.map((m) => ({ x: m.x, y: m.y })), level, ...(g.config.duo ? { pos: { rule: g.config.rule, stones: g.moves.map((m) => ({ x: m.x, y: m.y, stone: m.stone })), toMove: turn.stone, walls: duoWalls(g) }, banned: bannedFor(g, turn.team).map((b) => ({ x: b.x, y: b.y })) } : {}), ...this.botBudget(level, maxTimeMs, turn.userId) }),
    );
    think
      .then(async (res) => {
        // 算得再快也等到后台配的最短时间，留给人看清
        // 拟人机器人按这手难不难另外想一会儿；开局摆子不用算，当作比较显然
        const pace = level === HUMAN_BOT_LEVEL ? humanThinkMs(('ease' in res ? res.ease : undefined) ?? 0.5, currentSite().bots.human, maxTimeMs) : 0;
        const wait = Math.max(currentSite().bots.minMoveMs, pace) - (Date.now() - started);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (this.botThinking !== key) return;
        if (this.isAllBotGame() && this.aiPaused) {
          this.botThinking = null;
          return;
        }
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

  /** 困难、大师给 Rapfi 的计算量、每步最长时间、一盘的剩余时间和棋力，拟人给它的性格；计时紧时每步不超过 maxTimeMs */
  private botBudget(level: BotLevel, maxTimeMs: number | undefined, userId: string): Pick<BotJob, 'nodes' | 'maxMs' | 'match' | 'skill' | 'human'> {
    const { strength, human } = currentSite().bots;
    const limit = (seconds: number) => Math.round(Math.max(100, Math.min(seconds * 1000, maxTimeMs ?? Infinity)));
    if (level === HUMAN_BOT_LEVEL) return { nodes: human.nodes, maxMs: limit(human.maxSeconds), human };
    if (level !== 4 && level !== 5) return { nodes: 0, maxMs: limit(10) };
    const st = strength[level];
    const maxMs = limit(st.maxSeconds);
    const totalMs = st.matchSeconds * 1000;
    const used = this.botEngineMs.get(`${this.meta?.id}|${userId}`) ?? 0;
    return { nodes: st.nodes, maxMs, skill: st.skill, ...(totalMs ? { match: { totalMs, leftMs: Math.max(1, totalMs - used) } } : {}) };
  }

  /** 让引擎算一步，并把这一步用掉的时间记到这个机器人这一局的账上 */
  private async askEngine(key: string, bot: string, job: BotJob): Promise<BotMove> {
    const started = Date.now();
    const res = await this.askServerOrHelpers(key, bot, job);
    const gameId = this.meta?.id;
    if (gameId) {
      for (const k of this.botEngineMs.keys()) if (!k.startsWith(`${gameId}|`)) this.botEngineMs.delete(k);
      const k = `${gameId}|${bot}`;
      this.botEngineMs.set(k, (this.botEngineMs.get(k) ?? 0) + Math.min(Date.now() - started, job.maxMs));
    }
    return res;
  }

  /**
   * 后台开了「房间机器人服务器代算」、不是搅局（服务器的引擎不认禁点）、房间里没有任何多线程设备、且这一步在前 N 手内（N 为 0 不限）时，用服务器的引擎算；
   * 否则派给房间里玩家的设备。服务器算不出来就改派给设备。
   */
  private async askServerOrHelpers(key: string, bot: string, job: BotJob): Promise<BotMove> {
    const sa = currentSite().bots.serverAssist;
    const online = [...this.members.values()].filter((m) => m.conn && !isBotId(m.userId));
    const useServer = sa.room && !job.pos && job.level >= 4 && getRule(job.rule).strongEngine && !online.some((m) => m.multi) && (sa.roomMoves === 0 || job.moves.length < sa.roomMoves);
    if (useServer) {
      try {
        if (job.human) {
          const d = await decideHuman({ rule: job.rule, moves: job.moves, profile: job.human, maxMs: job.maxMs }, async (rule, moves, o) => {
            const a = await sharedEngine().analyze('stones' in moves ? moves : positionFromMoves(rule, moves), { timeMs: o.maxMs, nbest: o.nbest, maxNodes: o.nodes, urgent: true });
            if (a.engine === 'simple') throw new Error('服务器上的 Rapfi 用不了');
            return a.candidates;
          });
          if (d) return d;
        }
        const a = await sharedEngine().analyze(positionFromMoves(job.rule, job.moves), { timeMs: job.maxMs, nbest: 1, maxNodes: job.nodes, match: job.match, skill: job.skill, urgent: true });
        const best = a.candidates[0];
        if (best && a.engine !== 'simple') return { move: best.move, winrate: best.winrate };
      } catch (e) {
        console.warn(`房间 ${this.id} 服务器代算失败，改派给设备：${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return this.askHelpers(key, bot, job);
  }

  /** 把机器人的这一步派给房间里玩家的设备算；先交回、合法的那个用上 */
  private askHelpers(key: string, bot: string, job: BotJob): Promise<BotMove> {
    this.clearBotJob();
    return new Promise((done) => {
      this.botJob = { job, key, bot, sentTo: new Set(), tried: new Set(), timer: null, done };
      this.dispatchBotJob();
    });
  }

  private clearBotJob(): void {
    if (this.botJob?.timer) clearTimeout(this.botJob.timer);
    this.botJob = null;
  }

  /**
   * 挑人派活：在线的真人（含观众），机器人一方的队友最先，其次观众，对手最后（对手可能故意交坏点）；
   * 同一类里能跑 Rapfi、算得快的优先。超时没交回就换下一批；所有人都派过一轮就从头再来。
   */
  private dispatchBotJob(): void {
    const bj = this.botJob;
    const g = this.game;
    if (!bj || !g || bj.sentTo.size > 0) return;
    const team = teamOfUser(g, bj.bot);
    const strong = bj.job.level >= 4 && getRule(bj.job.rule).strongEngine;
    if (!this.meta || `${this.meta.id}#${g.actions.length}` !== bj.key) return this.clearBotJob();
    const online = [...this.members.values()].filter((m) => m.conn && !isBotId(m.userId));
    if (online.length === 0) return; // 没人在线：等有人进来（join 时再派）
    let pool = online.filter((m) => !bj.tried.has(m.userId));
    if (pool.length === 0) {
      bj.tried.clear();
      pool = online;
    }
    const rank = (m: Member) => {
      const t = teamOfUser(g, m.userId);
      return t === null ? 1 : t === team ? 0 : 2;
    };
    // 有队友或观众能算就不派给对手
    if (pool.some((m) => rank(m) < 2)) pool = pool.filter((m) => rank(m) < 2);
    pool.sort((a, b) => rank(a) - rank(b) || (strong ? Number(b.rapfi) - Number(a.rapfi) : 0) || (this.helperSpeed.get(b.userId) ?? 0) - (this.helperSpeed.get(a.userId) ?? 0));
    for (const m of pool.slice(0, BOT_HELPERS)) {
      bj.sentTo.add(m.userId);
      bj.tried.add(m.userId);
      m.conn!.send({ t: 'botJob', job: bj.job });
    }
    bj.timer = setTimeout(() => {
      if (this.botJob !== bj) return;
      bj.timer = null;
      bj.sentTo.clear();
      this.dispatchBotJob();
    }, bj.job.maxMs + BOT_JOB_GRACE_MS);
  }

  /** 正在替机器人算的人掉线了：他那份不等了，别人也都掉了就换人 */
  private helperGone(userId: string): void {
    const bj = this.botJob;
    if (!bj || !bj.sentTo.delete(userId) || bj.sentTo.size > 0) return;
    if (bj.timer) clearTimeout(bj.timer);
    bj.timer = null;
    this.dispatchBotJob();
  }

  /** 玩家设备交回替机器人算的一步：只收派给他的、这一手的、合法的点 */
  botResult(userId: string, id: string, x: number, y: number, winrate?: number, speed?: number, ease?: number): Result {
    const bj = this.botJob;
    const g = this.game;
    if (!bj || bj.job.id !== id || !bj.sentTo.has(userId) || !g || !this.meta) return undefined;
    if (typeof speed === 'number' && Number.isFinite(speed) && speed > 0) this.helperSpeed.set(userId, speed);
    if (`${this.meta.id}#${g.actions.length}` !== bj.key) return undefined;
    const board = new Board();
    for (const m of g.moves) board.place(m.x, m.y, m.stone);
    const stone = currentTurn(g)?.stone;
    const ok = Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < board.size && y < board.size && !!stone && board.isEmpty(x, y) && !getRule(g.config.rule).forbidden(board, x, y, stone) && !bannedFor(g, currentTurn(g)!.team).some((b) => b.x === x && b.y === y);
    if (!ok) {
      // 交了不合法的点：当没交，他那份不等了
      this.helperGone(userId);
      return undefined;
    }
    if (typeof winrate === 'number' && winrate >= 0 && winrate <= 1) this.botWinrate.set(bj.bot, winrate);
    else this.botWinrate.delete(bj.bot);
    this.clearBotJob();
    bj.done({ move: { x, y }, ...(ease !== undefined && ease >= 0 && ease <= 1 ? { ease } : {}) });
    return undefined;
  }

  private lastBotOpeningId = '';

  /**
   * 普通无限制开局下机器人执黑：
   * - 第 1 手（黑 1）：直接落天元 (7,7)，不做计算；
   * - 第 3 手（黑 3，即执黑第二步）：直接按当前棋盘 (黑1, 白2) 在后台启用的 26 个标准开局 + 自定义开局中
   *   做 8 种旋转/镜像匹配，随机挑一个未连用的开局落第 3 手，绝不回退到引擎计算最稳最强开局。
   */
  private pickRandomBotOpeningMove(moves: readonly { x: number; y: number; stone: Stone }[]): Point | null {
    if (moves.length === 0) return { x: 7, y: 7 };
    // 白第二手：贴着黑 1 随机下一个（直指或斜指），不用算
    if (moves.length === 1) {
      const m = moves[0]!;
      const near: Point[] = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && m.x + dx >= 0 && m.x + dx < 15 && m.y + dy >= 0 && m.y + dy < 15) near.push({ x: m.x + dx, y: m.y + dy });
      return near[Math.floor(Math.random() * near.length)]!;
    }
    if (moves.length !== 2) return null;

    const m0 = moves[0]!;
    const m1 = moves[1]!;
    const dx1 = m1.x - m0.x;
    const dy1 = m1.y - m0.y;
    const syms: ((x: number, y: number) => [number, number])[] = [
      (x, y) => [x, y],
      (x, y) => [-y, x],
      (x, y) => [-x, -y],
      (x, y) => [y, -x],
      (x, y) => [-x, y],
      (x, y) => [x, -y],
      (x, y) => [y, x],
      (x, y) => [-y, -x],
    ];

    const matched: { id: string; pt: Point }[] = [];
    for (const label of currentSite().openingLabels) {
      if (!label.enabled || label.pattern.length < 3) continue;
      const p0 = label.pattern[0]!;
      const p1 = label.pattern[1]!;
      const p2 = label.pattern[2]!;
      for (const t of syms) {
        const [rx1, ry1] = t(p1[0] - p0[0], p1[1] - p0[1]);
        if (rx1 === dx1 && ry1 === dy1) {
          const [rx2, ry2] = t(p2[0] - p0[0], p2[1] - p0[1]);
          const tx = m0.x + rx2;
          const ty = m0.y + ry2;
          if (tx >= 0 && tx <= 14 && ty >= 0 && ty <= 14 && !(tx === m0.x && ty === m0.y) && !(tx === m1.x && ty === m1.y)) {
            matched.push({ id: label.id, pt: { x: tx, y: ty } });
          }
        }
      }
    }

    if (matched.length > 0) {
      // 去重同一个开局的对称落点时按开局等概率随机，避免对称开局权重翻倍
      const ids = [...new Set(matched.map((x) => x.id))];
      const idPool = ids.length > 1 ? ids.filter((id) => id !== this.lastBotOpeningId) : ids;
      const pickedId = idPool[Math.floor(Math.random() * idPool.length)]!;
      this.lastBotOpeningId = pickedId;
      const pts = matched.filter((x) => x.id === pickedId).map((x) => x.pt);
      return pts[Math.floor(Math.random() * pts.length)]!;
    }

    // 白 2 走得很偏没匹配上开局前缀时，也不调用引擎：在黑 1 周围 5×5 内随机选合法空位
    const nearby: Point[] = [];
    for (let x = Math.max(0, m0.x - 2); x <= Math.min(14, m0.x + 2); x++) {
      for (let y = Math.max(0, m0.y - 2); y <= Math.min(14, m0.y + 2); y++) {
        if ((x === m0.x && y === m0.y) || (x === m1.x && y === m1.y)) continue;
        nearby.push({ x, y });
      }
    }
    return nearby.length ? nearby[Math.floor(Math.random() * nearby.length)]! : null;
  }

  /** 有请求等机器人回应：悔棋同意；和棋按引擎估值，对方不落下风就同意。 */
  private botAnswer(): void {
    const req = this.request;
    if (!req || req.kind === 'resign') return;
    const bots = req.answerers.filter(isBotId);
    if (bots.length === 0) return;
    // 和棋：看机器人最近一步算出的胜率，对方不落下风（对方胜率至少 40%）就同意；简易算法没有胜率，不同意
    const w = this.botWinrate.get(bots[0]!);
    const decide = Promise.resolve(req.kind === 'undo' || (w !== undefined && 1 - w >= 0.4));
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
    const lose = ([0, 1] as const).map((t) => this.loseDueAt(t) ?? undefined);
    const times = [clockDeadline(this.game)?.at, this.request?.expiresAt, ...away, ...lose].filter((t): t is number => t !== undefined);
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

  /** 队伍的颜色叫法：对局中按执子，等待中按先手（先手执黑） */
  private side(team: TeamId): string {
    const black = this.game ? this.game.colors[team] === 'black' : this.config.firstTeam === team;
    return black ? '黑方' : '白方';
  }

  /** AI 不当队长：1 号位是机器人、队里有真人时，把第一个真人换到 1 号位 */
  private captainFirst(team: TeamId): void {
    const row = this.seats[team];
    if (!isBotId(row[0])) return;
    const i = row.findIndex((id, k) => k > 0 && !!id && !isBotId(id));
    if (i < 0) return;
    [row[0], row[i]] = [row[i]!, row[0]!];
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
    this.duo.stop();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.request = null;
    this.lastGame = this.viewOfGame(this.game!, this.meta!);
    this.free = null; // 局后自由棋盘从这一局的终局重新开始
    const r = this.game!.result!;
    const endText = endLine(this.meta!.number, r, (t) => this.side(t));
    this.gamesPlayed += 1;
    if (this.match) this.match = { ...this.match, stage: 'over', ...this.match.done({ id: this.meta!.id, roster: this.game!.roster, result: r, moves: this.game!.moves.length }) };
    // 再来一局交换先后手；约战房只有第一局坐满自动开局，之后都是全员准备、房主开始
    this.config = { ...this.config, firstTeam: this.config.keepFirstTeam ? this.config.firstTeam : otherTeam(this.config.firstTeam), autoStart: false };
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
  unseat(byId: string, target: string): Result {
    if (target === byId || isBotId(target)) return 'bad-request';
    if (this.game) return 'in-game';
    const at = this.seatOf(target);
    if (!at) return 'not-seated';
    if (!this.canManage(byId, at.team)) return 'not-host';
    const who = byId === this.hostId ? '房主' : '队长';
    this.freeSeatOf(target);
    this.ready.delete(target);
    this.system(`${who} ${this.nick(byId)} 请 ${this.nick(target)} 回到了观战席`);
    this.members.get(target)?.conn?.send({ t: 'notice', text: `${who}请你回到了观战席` });
    return undefined;
  }

  /** 这一队的队长：1 号位上的真人（机器人不算）；没有为 null */
  captainOf(team: TeamId): string | null {
    const id = this.seats[team][0];
    return id && !isBotId(id) ? id : null;
  }

  /** 能管这一队的座位（加 AI、移除 AI、请下座位）：房主，或这一队的队长 */
  private canManage(userId: string, team: TeamId): boolean {
    return userId === this.hostId || this.captainOf(team) === userId;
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
    this.system(`${sub.nickname} 接替了掉线的 ${this.nick(target)}（${this.side(team)}${seat + 1}号位）`);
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

  private lastPropAt = new Map<string, number>();

  /** 互动道具：只广播“谁扔给谁、扔的什么”，不存档。禁言的人不能扔，每人 3 秒一次。 */
  throwProp(userId: string, to: string, kind: string): Result {
    if (!this.members.has(userId)) return 'bad-request';
    if (this.config.noProps || !currentSite().fx.prop) return 'props-off';
    const custom = (PROP_KINDS as readonly string[]).includes(kind) ? null : customPropOf(currentSite().packs, kind);
    if (!(PROP_KINDS as readonly string[]).includes(kind) && !custom) return 'bad-request';
    const seated = [...this.seats[0], ...this.seats[1]].some((id) => id === to);
    if (to === userId || (!seated && !this.members.has(to))) return 'bad-request';
    if (this.muted.has(userId)) return 'muted';
    const now = Date.now();
    if (now - (this.lastPropAt.get(userId) ?? 0) < PROP_INTERVAL_MS) return 'rate-limit';
    this.lastPropAt.set(userId, now);
    for (const m of this.members.values()) m.conn?.send({ t: 'prop', from: userId, to, kind: kind as PropKind });
    const verb = custom ? `扔给 {to}：${custom.name}` : PROP_VERB[kind as PropKind];
    this.system(`${this.nick(userId)} ${verb.replace('{to}', this.nick(to))}`);
    return undefined;
  }

  private frameOf(userId: string): string | undefined {
    return currentSite().economy.enabled ? this.store.economy.wear(userId).frame : undefined;
  }

  /** 发表情：自己的头像变成表情动画。和扔道具共用 3 秒间隔，禁言的不能发 */
  emote(userId: string, kind: string): Result {
    if (!this.members.has(userId)) return 'bad-request';
    if (this.config.noEmotes || !currentSite().fx.emote) return 'emotes-off';
    const custom = (EMOTE_KINDS as readonly string[]).includes(kind) ? null : customEmoteOf(currentSite().packs, kind);
    if (!(EMOTE_KINDS as readonly string[]).includes(kind) && !custom) return 'bad-request';
    if (custom && lockedEmotes(currentSite().economy, this.store.perms.held(userId).map((p) => p.replace(/^item:/, ''))).has(kind)) return 'bad-request';
    if (this.muted.has(userId)) return 'muted';
    const now = Date.now();
    if (now - (this.lastPropAt.get(userId) ?? 0) < PROP_INTERVAL_MS) return 'rate-limit';
    this.lastPropAt.set(userId, now);
    const e = (EMOTES as Record<string, { name: string; icon: string }>)[kind] ?? { name: custom!.name, icon: '' };
    for (const m of this.members.values()) m.conn?.send({ t: 'emote', from: userId, kind: kind as EmoteKind });
    this.system(`${this.nick(userId)} 发了个表情：${e.name}${e.icon}`);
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
    if (!this.members.has(target) || target === hostId) return 'bad-request';
    this.hostId = target;
    this.persist();
    this.system(`${this.nick(hostId)} 把房主转让给了 ${this.nick(target)}`);
    return undefined;
  }

  // ---------- 快照 ----------

  broadcast(): void {
    this.checkVote();
    this.updateCountdown();
    const room = this.view();
    // 认输请求只给本队看：对方和观众收到的快照里没有它
    const r = this.request;
    const hidden = r?.kind === 'resign' ? { ...room, request: null } : room;
    for (const m of this.members.values()) {
      const sees = r?.kind !== 'resign' || (!!this.game && teamOfUser(this.game, m.userId) === r.team);
      const duo = this.duo.view(m.userId);
      m.conn?.send({ t: 'room', room: { ...(sees ? room : hidden), ...(duo ? { duo } : {}) } });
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
    this.duo.stop();
    if (this.matchTimer) clearTimeout(this.matchTimer);
    if (this.voteTimer) clearTimeout(this.voteTimer);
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
        ...(m?.avatar ? { avatar: m.avatar } : {}),
        ...(m?.frame ? { frame: m.frame } : {}),
        ready: this.ready.has(id),
        ...(this.auto.has(id) ? { auto: this.auto.get(id)!.kind } : {}),
      };
    };
    const seatedIds = new Set([...this.seats[0], ...this.seats[1]].filter(Boolean));
    const spectators: MemberView[] = [...this.members.values()]
      .filter((m) => !seatedIds.has(m.userId))
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((m) => ({ userId: m.userId, nickname: m.nickname, ...(m.avatar ? { avatar: m.avatar } : {}), ...(m.frame ? { frame: m.frame } : {}), online: !!m.conn, offlineSince: m.offlineSince }));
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
      vote: this.voteView(),
      free: this.freeView(),
      muted: [...this.muted],
      gamesPlayed: this.gamesPlayed,
      startAt: this.startAt,
      aiPaused: this.isAllBotGame() && this.aiPaused,
      aiCanForward: this.isAllBotGame() && this.aiPaused && this.aiRedo.length > 0,
      cyberMode: this.cyberMode,
      ...(this.match ? { match: matchView(this.match) } : {}),
      now: Date.now(),
    };
  }

  private requestView(): RequestView | null {
    const r = this.request;
    if (!r) return null;
    return { kind: r.kind, by: r.by, team: r.team, answerers: r.answerers, approved: [...r.approved], expiresAt: r.expiresAt };
  }

  /** 连着的人各在做什么（后台「在线玩家」） */
  people(): { userId: string; nickname: string; room: OnlineRoom }[] {
    const c = this.game?.config ?? this.config;
    const rule = c.duo ? DUO_NAMES[c.duo] : ruleChoiceOf(c).name;
    return [...this.members.values()].filter((m) => m.conn).map(({ userId, nickname }) => {
      const at = this.seatOf(userId);
      const against = at ? this.seats[otherTeam(at.team)].flatMap((id) => (id ? [this.nick(id)] : [])) : [];
      return { userId, nickname, room: { id: this.id, playing: !!this.game, seated: !!at, rule, moves: this.game?.moves.length ?? 0, against } };
    });
  }

  /** 首页房间列表的一行；withBoard 时带上当前这一局（等待中是上一局终局）的棋盘 */
  summary(withBoard = false): OpenRoomSummary {
    const seated = (t: TeamId) => this.seats[t].filter(Boolean).length;
    const moves = this.game ? this.game.moves : this.lastGame?.moves ?? [];
    const players = [...this.seats[0], ...this.seats[1]].flatMap((id) => {
      if (!id) return [];
      const level = botLevelOf(id);
      if (level !== null) return [{ nickname: botNickname(level) }];
      const m = this.members.get(id);
      return [{ nickname: m?.nickname ?? this.nick(id), ...(m?.avatar ? { avatar: m.avatar } : {}) }];
    });
    const seatedIds = new Set([...this.seats[0], ...this.seats[1]].filter(Boolean));
    let spectators = 0;
    for (const m of this.members.values()) if (m.conn && !seatedIds.has(m.userId)) spectators++;
    return {
      id: this.id,
      name: this.config.name ?? '',
      hostName: this.nick(this.hostId),
      status: this.status,
      teamSizes: this.config.teamSizes,
      ...(this.config.duo ? { duo: this.config.duo } : {}),
      seated: [seated(0), seated(1)],
      rule: this.config.rule,
      opening: this.config.opening,
      spectators,
      players,
      moveCount: moves.length,
      ...(withBoard ? { board: encodeBoard(moves) } : {}),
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
      ...(g.config.duo ? { duo: duoStats(g.actions, currentSite().duo.hearts), bans: duoBans(g) } : {}),
    };
  }

  private viewOfRecord(r: GameRecord): GameView {
    // 房主中途停止的局，结果不在操作记录里，以存的结果为准
    return this.viewOfGame({ ...replay(r.config, r.roster, r.actions, r.startedAt), result: r.result }, {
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
        if (isBotId(gone)) this.system(`人数减少，移除了${this.side(t)}的${this.nick(gone!)}`);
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
