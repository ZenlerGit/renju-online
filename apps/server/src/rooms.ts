import { randomInt } from 'node:crypto';
import { applyConfigPatch, type ConfigPatch, type OpenRoomSummary } from '@renju/core';
import { currentSite, isRuleComboEnabled, siteDefaultConfig } from './site.ts';
import type { Store } from './db.ts';
import { Room } from './room.ts';

/** 房间号 6 位数字，永不重复使用；房间永不删除，没人时只从内存中卸载。 */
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
  create(hostId: string, patch: ConfigPatch = {}): Room | null {
    const site = currentSite();
    const config = applyConfigPatch(siteDefaultConfig(site), patch);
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
    if (!row) return null;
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
    for (const [id, room] of this.rooms) {
      if (room.sweep(now)) room.broadcast();
      // 空房间且没有进行中的对局，从内存卸载（数据仍在库里）
      if (room.onlineCount === 0 && room.status === 'waiting' && now - room.idleSince > 10 * 60_000) this.rooms.delete(id);
    }
  }

  stop(): void {
    clearInterval(this.sweeper);
  }
}
