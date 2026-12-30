import { randomInt } from 'node:crypto';
import { applyConfigPatch, type ConfigPatch, type OnlineRoom, type OpenRoomSummary } from '@renju/core';
import { currentSite, isRuleComboEnabled, siteDefaultConfig } from './site.ts';
import type { Store } from './db.ts';
import { Room } from './room.ts';

/** 解散前多久开始预告（闲置时间很短时取一半） */
const WARN_MS = 3 * 60_000;
const closedKey = (id: string) => `roomClosed:${id}`;
const activeKey = (id: string) => `roomActive:${id}`;
/** 没有真人在线的起始时间；'0' 表示有人在线 */
const emptyKey = (id: string) => `roomEmpty:${id}`;
/** 不在对局中、又没有真人在线（全走了或只剩机器人）多久就解散 */
const EMPTY_MS = 2 * 60_000;

/** 房间闲置多久解散（毫秒）；0 表示不解散 */
function idleMs(): number {
  const m = currentSite().options.roomIdleMinutes ?? 60;
  return m > 0 ? m * 60_000 : 0;
}

/**
 * 房间号 6 位数字，永不重复使用。
 * 解散只在不对局的时候判断（对局中一律不解散）：
 * - 有真人在线：超过后台设置的时间没有真人操作（机器人不算）就解散；解散前 3 分钟给在场的人预告，有人操作就取消。
 * - 没有真人在线（全走了或只剩机器人）：满 2 分钟就解散（留 2 分钟是给切出去发邀请、刷新页面、网络抖动的人回来）。
 * 后台把闲置时间设为 0（不解散）时两条都不生效。
 * 解散后不出现在开放列表，房间进不去了；对局记录还在，链接可以打开只读的历史对局页（客户端做）。
 * 最近操作时间、空房间起始时间存在数据库里，服务重启后照样算。
 */
export class RoomManager {
  private rooms = new Map<string, Room>();
  private sweeper: NodeJS.Timeout;
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
    this.sweeper = setInterval(() => this.sweep(), 5_000);
    this.sweeper.unref();
  }

  /**
   * patch：建房时选的设置（规则、先手、局时等），非法值忽略；没选的项用后台的默认设置。
   * 选了后台停用的规则返回 null。
   */
  create(hostId: string, patch: ConfigPatch = {}, client: 'web' | 'minigame' = 'web'): Room | null {
    const site = currentSite();
    const config = applyConfigPatch(siteDefaultConfig(site), patch);
    if (client === 'minigame') config.client = 'minigame';
    if (config.duo ? !site.duo.modes.includes(config.duo) : !isRuleComboEnabled(config, site)) return null;
    // 约战房坐满自动开局：后台关掉时一律不自动开
    if (!site.defaults.autoStartInvite) config.autoStart = false;
    // 搅局的人数是固定的
    if (!config.duo) config.teamSizes = [Math.min(config.teamSizes[0], site.options.maxTeamSize), Math.min(config.teamSizes[1], site.options.maxTeamSize)];
    config.undoLimit = Math.min(config.undoLimit, site.options.maxUndo);
    let id: string;
    do id = String(randomInt(100000, 1000000));
    while (this.rooms.has(id) || this.store.roomExists(id));
    const row = { id, hostId, config, gamesPlayed: 0, createdAt: Date.now() };
    this.store.insertRoom(row);
    const room = new Room(row, this.store, null);
    room.arrangeDuo();
    this.rooms.set(id, room);
    return room;
  }

  /** 取房间：内存里没有就从数据库加载。房间号不存在返回 null。 */
  get(id: string): Room | null {
    const cached = this.rooms.get(id);
    if (cached) return cached;
    const row = this.store.getRoom(id);
    if (!row || this.store.getMeta(closedKey(id))) return null;
    // 不在内存里的房间：最近一次真人操作太久以前，就当作已经解散
    const last = Number(this.store.getMeta(activeKey(id)) ?? row.createdAt);
    const empty = Number(this.store.getMeta(emptyKey(id)) ?? 0);
    const idle = idleMs();
    const latest = this.store.latestGame(id);
    const playing = !!latest && !latest.result;
    if (idle && !playing && (Date.now() - last >= idle || (empty > 0 && Date.now() - empty >= EMPTY_MS))) {
      this.store.setMeta(closedKey(id), String(Date.now()));
      return null;
    }
    const room = new Room(row, this.store, latest);
    this.rooms.set(id, room);
    return room;
  }

  /** 开放房间列表：当前有人在线的房间，对局中的排前面，人多的排前面；前 boards 个带棋盘 */
  openList(limit = 50, boards = 20): OpenRoomSummary[] {
    const people = (s: OpenRoomSummary) => s.spectators + s.seated[0] + s.seated[1];
    const list = [...this.rooms.values()]
      .filter((r) => r.onlineCount > 0)
      .map((r) => ({ r, s: r.summary() }))
      .sort((a, b) => (a.s.status === b.s.status ? people(b.s) - people(a.s) : a.s.status === 'playing' ? -1 : 1))
      .slice(0, limit);
    return list.map(({ r, s }, i) => (i < boards ? r.summary(true) : s));
  }

  /** 所有房间里连着的人，各在做什么（后台「在线玩家」） */
  people(): { userId: string; nickname: string; room: OnlineRoom }[] {
    return [...this.rooms.values()].flatMap((r) => r.people());
  }

  /** 有真人在线（棋手或观众）的进行中对局数：服务器更新等它为 0 再重启 */
  activeGames(): number {
    let n = 0;
    for (const room of this.rooms.values()) if (room.status === 'playing' && room.onlineCount > 0) n++;
    return n;
  }

  private sweep(): void {
    const now = Date.now();
    const idle = idleMs();
    const warn = Math.min(WARN_MS, idle / 2);
    for (const [id, room] of this.rooms) {
      if (room.sweep(now)) room.broadcast();
      if (idle) {
        // 对局中不解散；对局结束后从结束那一刻重新计时
        if (room.status === 'playing') {
          room.lastHuman = now;
          room.closeAt = null;
          this.setEmpty(id, room, null);
          continue;
        }
        // 没有真人在线：满 2 分钟解散
        if (room.onlineCount === 0) {
          this.setEmpty(id, room, room.emptySince ?? now);
          if (now - room.emptySince! >= EMPTY_MS) {
            this.close(id, room, now);
            continue;
          }
        } else this.setEmpty(id, room, null);
        if (room.lastHuman - room.savedHuman >= 60_000) {
          this.store.setMeta(activeKey(id), String(room.lastHuman));
          room.savedHuman = room.lastHuman;
        }
        const quiet = now - room.lastHuman;
        if (quiet >= idle) {
          this.close(id, room, now);
          continue;
        }
        if (room.onlineCount > 0 && room.closeAt === null && quiet >= idle - warn) {
          room.warnClose(room.lastHuman + idle);
          room.broadcast();
        }
        continue;
      }
      // 不解散时：空房间且没有进行中的对局，从内存卸载（数据仍在库里）
      if (room.onlineCount === 0 && room.status === 'waiting' && now - room.idleSince > 10 * 60_000) this.rooms.delete(id);
    }
  }

  private close(id: string, room: Room, now: number): void {
    room.dissolve();
    this.store.setMeta(closedKey(id), String(now));
    this.rooms.delete(id);
  }

  /** 记下空房间起始时间（变化时才写库） */
  private setEmpty(id: string, room: Room, since: number | null): void {
    if (room.emptySince === since) return;
    room.emptySince = since;
    this.store.setMeta(emptyKey(id), String(since ?? 0));
  }

  stop(): void {
    clearInterval(this.sweeper);
  }
}
