import { randomInt } from 'node:crypto';
import { applyConfigPatch, type ConfigPatch, type OpenRoomSummary } from '@renju/core';
import { currentSite, isRuleComboEnabled, siteDefaultConfig } from './site.ts';
import type { Store } from './db.ts';
import { Room } from './room.ts';

/** 解散前多久开始预告（闲置时间很短时取一半） */
const WARN_MS = 3 * 60_000;
const closedKey = (id: string) => `roomClosed:${id}`;
const activeKey = (id: string) => `roomActive:${id}`;

/** 房间闲置多久解散（毫秒）；0 表示不解散 */
function idleMs(): number {
  const m = currentSite().options.roomIdleMinutes ?? 60;
  return m > 0 ? m * 60_000 : 0;
}

/**
 * 房间号 6 位数字，永不重复使用。
 * 房间超过后台设置的时间没有真人操作（机器人不算）就解散：解散前 3 分钟给在场的人预告，有人操作就取消；
 * 解散后不出现在开放列表，链接也进不去了。最近操作时间存在数据库里，服务重启后照样算。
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
    if (!isRuleComboEnabled(config, site)) return null;
    // 约战房坐满自动开局：后台关掉时一律不自动开
    if (!site.defaults.autoStartInvite) config.autoStart = false;
    config.teamSizes = [Math.min(config.teamSizes[0], site.options.maxTeamSize), Math.min(config.teamSizes[1], site.options.maxTeamSize)];
    config.undoLimit = Math.min(config.undoLimit, site.options.maxUndo);
    let id: string;
    do id = String(randomInt(100000, 1000000));
    while (this.rooms.has(id) || this.store.roomExists(id));
    const row = { id, hostId, config, gamesPlayed: 0, createdAt: Date.now() };
    this.store.insertRoom(row);
    const room = new Room(row, this.store, null);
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
    const idle = idleMs();
    if (idle && Date.now() - last >= idle) {
      this.store.setMeta(closedKey(id), String(Date.now()));
      return null;
    }
    const room = new Room(row, this.store, this.store.latestGame(id));
    this.rooms.set(id, room);
    return room;
  }

  /** 开放房间列表：当前有人在线的房间，对局中的排前面，人多的排前面。 */
  openList(limit = 50): OpenRoomSummary[] {
    return [...this.rooms.values()]
      .filter((r) => r.onlineCount > 0)
      .map((r) => r.summary())
      .sort((a, b) => (a.status === b.status ? b.spectators + b.seated[0] + b.seated[1] - (a.spectators + a.seated[0] + a.seated[1]) : a.status === 'playing' ? -1 : 1))
      .slice(0, limit);
  }

  private sweep(): void {
    const now = Date.now();
    const idle = idleMs();
    const warn = Math.min(WARN_MS, idle / 2);
    for (const [id, room] of this.rooms) {
      if (room.sweep(now)) room.broadcast();
      if (idle) {
        if (room.lastHuman - room.savedHuman >= 60_000) {
          this.store.setMeta(activeKey(id), String(room.lastHuman));
          room.savedHuman = room.lastHuman;
        }
        const quiet = now - room.lastHuman;
        if (quiet >= idle) {
          room.dissolve();
          this.store.setMeta(closedKey(id), String(now));
          this.rooms.delete(id);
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

  stop(): void {
    clearInterval(this.sweeper);
  }
}
