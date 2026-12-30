import type { IncomingMessage } from 'node:http';
import type { OnlinePlayer } from '@renju/core';
import { IP2Region } from 'ip2region/node';
import { LRUCache } from 'lru-cache';
import { z } from 'zod';
import { deviceName, type AccountService } from './account/routes.ts';
import type { Store } from './db.ts';
import { clientIp, readJson, router, send, userAgent } from './http.ts';
import { RateLimiter } from './ratelimit.ts';
import type { RoomManager } from './rooms.ts';

/**
 * 在线玩家：网页开着时每 30 秒报一次在哪一页（apps/web/src/presence.ts），这里只在内存里记着，
 * 超过 TTL_MS 没再报就当走了；在房间里做什么由房间自己说。不写数据库，重启后等下一次上报就回来。
 */
export const TTL_MS = 75_000;
const MAX_PLAYERS = 5000;

const Beat = z.object({
  userId: z.string().regex(/^[\w-]{8,64}$/),
  /** 页面切到后台了 */
  away: z.boolean().optional(),
  path: z.string().startsWith('/').max(300),
  doing: z.string().max(60),
  idleSec: z.number().int().min(0).max(86_400),
});
export type Beat = z.infer<typeof Beat>;

interface Here extends Beat {
  at: number;
  /** 什么时候到这一页、这次什么时候来的 */
  hereAt: number;
  cameAt: number;
  ip: string;
  device: string;
}

const COUNTRY = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
let ipBook: IP2Region | null = null;
/** IP 在哪：国内写省和市，国外写国家。用自带的离线库，不问外面的服务 */
export function regionOf(ip: string): string {
  try {
    ipBook ??= new IP2Region({ families: [4], mappedIPv6: 'ipv4' });
    const r = ipBook.lookup(ip);
    if (!r?.country?.name) return '';
    if (r.country.code !== 'CN') return (r.country.code && COUNTRY.of(r.country.code)) || r.country.name;
    const names = [r.subdivisions?.[0]?.name, r.city?.name].map((x) => x?.replace(/[省市]$/, '')).filter(Boolean);
    return [...new Set(names)].join(' ') || r.country.name;
  } catch {
    return '';
  }
}

export class OnlinePlayers {
  private readonly here = new LRUCache<string, Here>({ max: MAX_PLAYERS, ttl: TTL_MS, ttlResolution: 0, perf: Date });
  private readonly limiter = new RateLimiter(600, 60_000); // 每个网络每分钟最多 600 次
  private readonly store: Store;
  private readonly rooms: RoomManager;
  private readonly account: AccountService;

  constructor(store: Store, rooms: RoomManager, account: AccountService) {
    this.store = store;
    this.rooms = rooms;
    this.account = account;
  }

  beat(b: Beat, ip: string, device: string): void {
    const now = Date.now();
    const old = this.here.get(b.userId);
    const samePage = !!old && old.path === b.path && old.doing === b.doing;
    this.here.set(b.userId, { ...b, at: now, ip, device, cameAt: old?.cameAt ?? now, hereAt: samePage ? old.hereAt : now });
  }

  list(): OnlinePlayer[] {
    const now = Date.now();
    const sec = (t: number) => Math.round((now - t) / 1000);
    const personas = new Set(this.store.personas.list().map((p) => p.id));
    const inRoom = new Map(this.rooms.people().filter((p) => !personas.has(p.userId)).map((p) => [p.userId, p]));
    const out: OnlinePlayer[] = [];
    for (const [userId, h] of this.here.entries()) {
      const r = inRoom.get(userId);
      if (h.away) continue;
      inRoom.delete(userId);
      out.push({
        no: userId.slice(0, 8),
        name: this.store.getAccount(userId)?.nickname || r?.nickname || '',
        path: h.path,
        doing: h.doing,
        room: r && h.path.startsWith(`/r/${r.room.id}`) ? r.room : null,
        hereSec: sec(h.hereAt),
        cameSec: sec(h.cameAt),
        idleSec: sec(h.at) + h.idleSec,
        region: regionOf(h.ip),
        device: h.device,
      });
    }
    // 房间还连着、页面没在看
    for (const [userId, { nickname, room }] of inRoom) {
      const h = this.here.get(userId);
      out.push({ no: userId.slice(0, 8), name: nickname, path: '', doing: '', room, hereSec: null, cameSec: h ? sec(h.cameAt) : null, idleSec: null, region: h ? regionOf(h.ip) : '', device: h?.device ?? '' });
    }
    return out.sort((a, b) => (a.cameSec ?? Infinity) - (b.cameSec ?? Infinity));
  }

  routes() {
    const r = router();
    // 放在 /api/rooms/ 下，线上 nginx 只把几个固定前缀转给本服务
    r.post('/api/rooms/here', async (c) => {
      const ip = clientIp(c);
      if (!this.limiter.hit(ip)) return send(c, 429, { error: 'rate-limit' });
      const body = Beat.safeParse(await readJson(c));
      if (!body.success) return send(c, 400, { error: 'bad-request' });
      if (!this.isSelf(body.data.userId, c.env.incoming)) return send(c, 401, { error: 'bad-key' });
      this.beat(body.data, ip, deviceName(userAgent(c) ?? ''));
      return send(c, 200, { ok: true });
    });
    return r;
  }

  /** 后台读名单，登录由 Admin 检查 */
  manageRoutes() {
    const r = router();
    r.get('/api/manage/online', (c) => send(c, 200, { players: this.list() }));
    return r;
  }

  /** 注册过的账号要带对钥匙，别人不能替他报 */
  private isSelf(userId: string, req: IncomingMessage): boolean {
    const key = req.headers['x-device-key'];
    return this.account.verifyWsHello(userId, typeof key === 'string' ? key : undefined);
  }
}
